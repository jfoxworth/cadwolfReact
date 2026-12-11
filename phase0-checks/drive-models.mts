// Real calls on every model through the built app and the LOCAL database: chat, document build,
// part tree build, generate-document and the saved choice.
// Usage: tsx drive-models.mts [provider:model ...]
import { spawn } from "node:child_process";
import { writeFileSync, openSync } from "node:fs";

const LOCAL_DB = "postgres://postgres:postgres@localhost:51214/template1?sslmode=disable";
const APP = "http://localhost:3111";
const SCRATCH = "/private/tmp/claude-501/-Users-joshuafoxworth-cadwolf/e7caae72-6bdf-43ac-bea1-85ab62c663c9/scratchpad";
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const ALL = ["openai:luna", "openai:terra", "openai:sol", "openai:astra", "google:flash", "google:carbon", "xai:grok", "deepseek:flash"];

async function main() {
  const models = process.argv.slice(2).length ? process.argv.slice(2) : ALL;
  const log = openSync(`${SCRATCH}/next-models.log`, "w");
  const app = spawn("./node_modules/.bin/next", ["start", "-p", "3111"], {
    stdio: ["ignore", log, log],
    env: { ...process.env, DATABASE_URL: LOCAL_DB, ALLOWED_CHAT_USER_ID: "1", LANGSMITH_TRACING: "false" },
  });
  const { Client } = (await import("pg")).default;
  const pg = new Client({ connectionString: LOCAL_DB });
  const q = async (sql: string, args: unknown[] = []) => (await pg.query(sql, args)).rows;
  const out: Record<string, any> = {};

  const topUp = () => q("update ai_credit_balances set remaining = 100000000 where user_id = 1");

  async function seed(tag: string) {
    const file = (name: string, type: string, parent: number | null, itemData = "{}") =>
      q("insert into files (user_id, file_type_id, name, item_data, parent_id, _lft, _rgt, slug, created_at, updated_at) values (1,$1,$2,$3,$4,0,0,$5,now(),now()) returning id",
        [type, name, itemData, parent, `${tag}-${name}`]).then((r) => r[0].id as number);
    const workspace = await file("Home", "Workspace", null);
    const tree = await file("Shelf unit", "PartTree", workspace);
    const doc = await file("Requirements", "Document", tree, '{"isAnalysis":true}');
    const block = (order: number, type: number, content: object, requirement: boolean) =>
      q('insert into components (file_id, component_type_id, content, "order", is_requirement, itemid, created_at, updated_at) values ($1,$2,$3,$4,$5,$6,now(),now())',
        [doc, type, JSON.stringify({ _v2: true, width: "full", ...content }), order, requirement, `${tag}-${order}`]);
    await block(0, 2, { text: "Wall shelf", level: 1 }, false);
    await block(1, 1, { text: "<p>A wall shelf. A frame, made of an arm bolted to the wall, carries one shelf board.</p>" }, false);
    await block(2, 1, { text: "<p>The unit must be made of A36 steel.</p>", isRequirement: true }, true);
    await block(3, 3, { raw: "F_load = 500 N", isRequirement: true, solution: { real: { "0-0": 500 }, size: "1x1", units: "N", errors: [] } }, true);
    return tree;
  }

  try {
    for (let i = 0; i < 60; i++) { if (await fetch(`${APP}/login`).then(() => true, () => false)) break; await wait(1000); }
    const login = await fetch(`${APP}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "local@example.test", password: "local-test-only" }) });
    const cookie = login.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
    await pg.connect();
    await q("truncate files, components, file_imports, ai_usage_log restart identity cascade");
    const api = (path: string, method: string, body?: unknown) =>
      fetch(`${APP}${path}`, { method, headers: { "content-type": "application/json", cookie }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const stream = async (path: string, body: unknown) => {
      const res = await api(path, "POST", body);
      const text = await res.text();
      return { status: res.status, events: text.split("\n").filter(Boolean).map((l) => JSON.parse(l)) };
    };

    const profile = await (await api("/api/profile", "GET")).json();
    console.log("offered:", profile.aiProviders.join(" "), "| saved:", profile.aiProvider, profile.aiModel);
    const bad = await api("/api/profile", "PUT", { aiProvider: "openai", aiModel: "haiku" });
    console.log("mismatched pair refused:", bad.status);

    const check = async (name: string) => {
      const [provider, modelKey] = name.split(":");
      const choice = { provider, modelKey, effortKey: "low" };
      const line = (what: string, r: { status: number; events: any[] }, extra: string) => {
        const errors = r.events.filter((e) => e.type === "error").map((e) => e.message.slice(0, 200));
        const usage = r.events.find((e) => e.type === "usage");
        console.log(name.padEnd(15), what.padEnd(9), r.status, usage ? `$${usage.cost.toFixed(4)} ${usage.provider}:${usage.model}` : "NO USAGE", extra, errors.length ? `ERRORS: ${errors.join(" / ")}` : "");
      };
      const text = (events: any[]) => events.filter((e) => e.type === "text").map((e) => e.text).join("");
      const tools = (events: any[]) => events.filter((e) => e.type === "tool_use");
      const r: Record<string, any> = {};

      r.edit = await stream("/api/chat", { ...choice, pagePath: "/document", pageContext: "", mode: "inspect",
        messages: [{ role: "user", content: "Add a header called Loads and then an equation setting F to 500 N." }] });
      line("edit", r.edit, `edits=${tools(r.edit.events).map((t) => t.name).join(",")}`);

      r.history = await stream("/api/chat", { ...choice, pagePath: "/workspace", mode: "overview",
        messages: [{ role: "user", content: "Remember the number 41." }, { role: "assistant", content: "" }, { role: "user", content: "What number plus one did I give you? Answer with the sum only." }] });
      line("history", r.history, JSON.stringify(text(r.history.events).slice(0, 60)));

      r.build = await stream("/api/chat", { ...choice, pagePath: "/document", pageContext: "", mode: "build", trace: true,
        messages: [{ role: "user", content: "A simply supported beam of 4 m span carries a 10 kN point load at mid span. The section is a rectangle 50 mm wide and 100 mm deep. Find the maximum bending moment and the maximum bending stress." }] });
      const blocks = tools(r.build.events);
      line("build", r.build, `calls=${r.build.events.filter((e: any) => e.type === "step").length} blocks=${blocks.length} equations=${blocks.filter((b) => /equation/i.test(b.name)).length} plain=${/couldn't write/.test(text(r.build.events))} | ${(text(r.build.events).match(/\*[^*]+\*/g) ?? []).join(" ").slice(0, 100)}`);

      const tree = await seed(name.replace(":", "-"));
      r.tree = await stream("/api/part-tree/build", { ...choice, partTreeId: tree, prompt: "Read the requirements documents and build the system.", designOnly: false, teamId: null });
      const notices = r.tree.events.filter((e: any) => e.type === "notice").map((e: any) => e.message);
      line("parttree", r.tree, `items=${r.tree.events.filter((e: any) => e.type === "item").length} written=${notices.filter((n: string) => /document written/.test(n)).length} solved=${notices.filter((n: string) => /calculation solved/.test(n)).length} unresolved=${notices.filter((n: string) => /unresolved/.test(n)).length} plain=${notices.filter((n: string) => /plain one/.test(n)).length}`);
      r.tree.notices = notices;

      const charged = await q("select source, provider, model, model_id, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, reasoning_tokens, cost_units from ai_usage_log where provider = $1 and model = $2 order by id", [provider, modelKey]);
      const shown = Object.values(r).reduce((n: number, run: any) => n + (run.events.find((e: any) => e.type === "usage")?.cost ?? 0), 0) as number;
      const units = charged.reduce((n, c) => n + Number(c.cost_units), 0);
      console.log(name.padEnd(15), "charges  ", `${charged.length} rows, $${(units / 1e6).toFixed(4)} recorded vs $${shown.toFixed(4)} shown, ids: ${[...new Set(charged.map((c) => c.model_id))].join(",")}`);
      out[name] = { ...r, charged };
    };
    for (const m of models) {
      await topUp();
      await check(m).catch((e) => console.log(m, "FAILED", e.message));
    }
    await topUp();

    // generate-document follows the saved choice, and forces a tool.
    const tree = await seed("gen");
    for (const name of models) {
      const [provider, model] = name.split(":");
      await api("/api/profile", "PUT", { aiProvider: provider, aiModel: model });
      const res = await api("/api/part-tree/generate-document", "POST", { fileId: tree, name: "Arm", description: "a short steel arm", isRequirementsDocument: false, teamId: null });
      const body = await res.json().catch(() => ({}));
      console.log(name.padEnd(15), "generate ", res.status, body.error ?? `blocks=${body.blocks?.length ?? "?"}`);
    }
    await api("/api/profile", "PUT", { aiProvider: "anthropic", aiModel: "haiku" });
    const total = (await q("select coalesce(sum(cost_units),0) as units from ai_usage_log"))[0].units;
    console.log("TOTAL spent $" + (Number(total) / 1e6).toFixed(4));
  } finally {
    writeFileSync(`${SCRATCH}/models.json`, JSON.stringify(out, null, 1));
    await pg.end().catch(() => {});
    app.kill();
  }
}
main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
