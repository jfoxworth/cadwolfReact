// Runs the built app against the fake API and the local database, sends every kind of chat
// request, and saves what was sent to the API, what the browser received and what was charged.
// Usage: tsx drive-chat.mts <name for the output file>
import { spawn } from "node:child_process";
import { writeFileSync, openSync } from "node:fs";
import { startFake, requests, traces } from "./fake-anthropic.mjs";

const LOCAL_DB = "postgres://postgres:postgres@localhost:51214/template1?sslmode=disable";
const APP = "http://localhost:3111";
const SCRATCH = "/private/tmp/claude-501/-Users-joshuafoxworth-cadwolf/e7caae72-6bdf-43ac-bea1-85ab62c663c9/scratchpad";
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

const user = (s: string, extra = "") => ({ role: "user", content: `[[s:${s}]] please help ${extra}` });
const doc = { pagePath: "/document/some-doc", pageContext: "a = 1m", teamId: null };
const CASES: [string, Record<string, unknown>][] = [
  ["overview", { ...doc, mode: "overview", messages: [user("plain")] }],
  ["inspect-with-image", { ...doc, mode: "inspect", selectedBlockContext: "[User has this block selected: id 4]", pageImages: ["https://example.com/a.png"], messages: [user("tools")], modelKey: "sonnet", effortKey: "high" }],
  ["empty-document", { ...doc, pageContext: "", mode: "inspect", messages: [user("plain")] }],
  ["history", { ...doc, mode: "overview", messages: [{ role: "user", content: "first question" }, { role: "assistant", content: "first answer" }, user("plain")] }],
  ["part-tree-server-tool", { pagePath: "/part-tree/some-tree", pageContext: "tree", mode: "build", messages: [user("server")], teamId: null }],
  ["part-tree-overview", { pagePath: "/part-tree/some-tree", mode: "overview", messages: [user("plain")], teamId: null }],
  ["workspace", { pagePath: "/workspace/someone", mode: "inspect", messages: [user("plain")], teamId: null }],
  ["dataset", { pagePath: "/dataset/some-data", messages: [user("tools")], teamId: null }],
  ["no-page", { messages: [user("plain")], teamId: null }],
  ["lookup-limit", { ...doc, mode: "inspect", messages: [user("limit")] }],
  ["cut-off", { ...doc, mode: "inspect", messages: [user("cutoff")] }],
  ["cut-off-forever", { ...doc, mode: "inspect", messages: [user("cutforever")] }],
  ["refusal", { ...doc, mode: "inspect", messages: [user("refusal")] }],
  ["api-error", { ...doc, mode: "inspect", messages: [user("error")] }],
];

const build = (s: string, extra: Record<string, unknown> = {}) => ({ ...doc, mode: "build", pageEquations: ["g = 9.8 m/s^2"], messages: [user(s)], ...extra });
const BUILD_CASES: [string, Record<string, unknown>][] = [
  ...["happy", "nocalc", "fixed", "unfixed", "classifyretry", "classifysilent", "classifycut", "solvesilent", "solvecut", "solvecutalways", "search", "writeretry", "writefallback", "writesilent", "writecut", "error"]
    .map((s) => [s, build(`b_${s}`)] as [string, Record<string, unknown>]),
  ...["batches", "batchreplace", "batchreject", "batchsilent", "batchcut"].map((s) => [s, build(`b_${s}`, { solveMode: "batches" })] as [string, Record<string, unknown>]),
  ["auto-switches", build("b_solvecutalways", { solveMode: "auto" })],
  ["auto-stays", build("b_happy", { solveMode: "auto" })],
  ["playground-trace", build("b_fixed", { trace: true, modelKey: "sonnet", effortKey: "high", pageImages: ["https://example.com/a.png"] })],
  ["playground-trace-batches", build("b_batches", { trace: true, solveMode: "batches" })],
];
const SUITE = process.env.SUITE === "build" ? BUILD_CASES : CASES;

async function main() {
  const fakePort = 4010;
  const fake = await startFake(fakePort);
  const log = openSync(`${SCRATCH}/next-${process.argv[2]}.log`, "w");
  const app = spawn("./node_modules/.bin/next", ["start", "-p", "3111"], {
    stdio: ["ignore", log, log],
    env: { ...process.env, DATABASE_URL: LOCAL_DB, ANTHROPIC_BASE_URL: `http://localhost:${fakePort}`, ANTHROPIC_API_KEY: "fake", ALLOWED_CHAT_USER_ID: "1",
      VOYAGE_API_KEY: "fake", LANGSMITH_ENDPOINT: `http://localhost:${fakePort}/langsmith`, LANGSMITH_API_KEY: "fake", LANGSMITH_TRACING: process.env.TRACING ?? "false" },
  });
  const { Client } = (await import("pg")).default;
  const pg = new Client({ connectionString: LOCAL_DB });
  try {
    for (let i = 0; i < 60; i++) { if (await fetch(`${APP}/login`).then(() => true, () => false)) break; await wait(1000); }
    const login = await fetch(`${APP}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "local@example.test", password: "local-test-only" }) });
    const cookie = login.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
    await pg.connect();
    const lastId = async () => (await pg.query("select coalesce(max(id),0) as id from ai_usage_log")).rows[0].id;
    const usageAfter = async (id: number) => (await pg.query("select page_type, source, provider, model, model_id, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, reasoning_tokens, cost_units, trace_id from ai_usage_log where id > $1 order by id", [id])).rows;
    const post = (body: unknown, signal?: AbortSignal) => fetch(`${APP}/api/chat`, { method: "POST", headers: { "content-type": "application/json", cookie }, body: JSON.stringify(body), signal });

    const out: Record<string, unknown> = {};
    for (const [name, body] of SUITE) {
      const before = await lastId();
      const from = requests.length;
      const res = await post({ modelKey: "haiku", effortKey: "medium", ...body });
      const events = (await res.text()).split("\n").filter(Boolean).map((l) => JSON.parse(l));
      out[name] = { status: res.status, events, requests: requests.slice(from).map((r) => r.body), usage: await usageAfter(before) };
    }

    // The user closes the chat partway through a reply.
    {
      const before = await lastId();
      const from = requests.length;
      const abort = new AbortController();
      const res = await post({ modelKey: "haiku", effortKey: "medium", ...doc, mode: "inspect", messages: [user(process.env.SUITE === "build" ? "b_slow" : "slow")], ...(process.env.SUITE === "build" ? { mode: "build" } : {}) }, abort.signal);
      const reader = res.body!.getReader();
      await reader.read();
      abort.abort();
      await wait(6000);
      out["cancelled"] = { apiRequestsAborted: requests.slice(from).map((r) => r.aborted), usage: await usageAfter(before) };
    }

    await wait(4000);
    out["_traces"] = { posts: traces.filter((t) => t.path.includes("runs")).length, paths: [...new Set(traces.map((t) => t.path.split("?")[0]))] };
    writeFileSync(`phase0-checks/chat-${process.argv[2]}.json`, JSON.stringify(out, null, 1));
    writeFileSync(`phase0-checks/chat-${process.argv[2]}-traces.txt`, traces.map((t) => `${t.path}\n${t.body}`).join("\n"));
    for (const [name, r] of Object.entries(out) as [string, any][]) {
      console.log(name.padEnd(24), r.status ?? "", r.events ? `${r.events.length} events, ${r.requests.length} calls, ${r.usage.length} usage rows` : JSON.stringify(r).slice(0, 200));
    }
  } finally {
    await pg.end().catch(() => {});
    app.kill();
    fake.close();
  }
}
main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
