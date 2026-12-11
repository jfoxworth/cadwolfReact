// Calls the generate-document route (which nothing in the app calls) against the scripted API.
import { spawn } from "node:child_process";
import { startFake, requests, current, SCRIPTS, tool } from "./fake-anthropic.mjs";

const LOCAL_DB = "postgres://postgres:postgres@localhost:51214/template1?sslmode=disable";
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
(SCRIPTS as Record<string, unknown>).g = () => ({ content: [tool("propose_document_content", { blocks: [{ type: "header", text: "Arm" }], imports: [] }, undefined)], stop: "tool_use" });

async function main() {
  const fake = await startFake(4010);
  // The route does not stream, so answer this one with a whole message.
  const server = fake as import("node:http").Server;
  const streaming = server.listeners("request")[0] as (...a: unknown[]) => void;
  server.removeAllListeners("request");
  server.on("request", async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const body = JSON.parse(Buffer.concat(chunks).toString());
    requests.push({ body });
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ id: "msg_g", type: "message", role: "assistant", model: body.model, stop_reason: "tool_use", stop_sequence: null,
      content: [{ type: "tool_use", id: "toolu_g", name: "propose_document_content", input: { blocks: [{ type: "header", text: "Arm" }], imports: [] } }],
      usage: { input_tokens: 100, output_tokens: 20 } }));
  });
  void streaming; void current;
  const app = spawn("./node_modules/.bin/next", ["start", "-p", "3111"], { stdio: "ignore",
    env: { ...process.env, DATABASE_URL: LOCAL_DB, ALLOWED_CHAT_USER_ID: "1", ANTHROPIC_BASE_URL: "http://localhost:4010", ANTHROPIC_API_KEY: "fake" } });
  const { Client } = (await import("pg")).default;
  const pg = new Client({ connectionString: LOCAL_DB });
  try {
    for (let i = 0; i < 60; i++) { if (await fetch("http://localhost:3111/login").then(() => true, () => false)) break; await wait(1000); }
    const login = await fetch("http://localhost:3111/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "local@example.test", password: "local-test-only" }) });
    const cookie = login.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
    await pg.connect();
    const tree = (await pg.query("select id from files where file_type_id = 'PartTree' limit 1")).rows[0].id;
    const res = await fetch("http://localhost:3111/api/part-tree/generate-document", { method: "POST", headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ fileId: tree, name: "Arm", description: "an arm", isRequirementsDocument: false, teamId: null }) });
    console.log("HTTP", res.status, await res.text());
    const b = requests.at(-1)!.body;
    console.log("sent:", JSON.stringify({ model: b.model, max_tokens: b.max_tokens, tool_choice: b.tool_choice, output_config: b.output_config, thinking: b.thinking, stream: b.stream, system: typeof b.system, keys: Object.keys(b).sort() }));
    console.log("charged:", JSON.stringify((await pg.query("select source, input_tokens, output_tokens, cost_units from ai_usage_log order by id desc limit 1")).rows[0]));
  } finally {
    await pg.end().catch(() => {});
    app.kill();
    fake.close();
  }
}
main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
