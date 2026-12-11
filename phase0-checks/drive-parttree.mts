// Runs part tree builds through the built app against a scripted API and the LOCAL database, and
// saves what was sent, what was streamed, what was charged and every file the build wrote.
// Usage: tsx drive-parttree.mts <name>      REAL=1 uses the real API instead (design + full build).
import { spawn } from "node:child_process";
import { writeFileSync, openSync } from "node:fs";
import { startFake, requests, traces, current, SCRIPTS } from "./fake-anthropic.mjs";
import "./parttree-scripts.mjs";

const LOCAL_DB = "postgres://postgres:postgres@localhost:51214/template1?sslmode=disable";
const APP = "http://localhost:3111";
const SCRATCH = "/private/tmp/claude-501/-Users-joshuafoxworth-cadwolf/e7caae72-6bdf-43ac-bea1-85ab62c663c9/scratchpad";
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const REAL = process.env.REAL === "1";

async function main() {
  const fake = await startFake(4010);
  const log = openSync(`${SCRATCH}/next-pt-${process.argv[2]}.log`, "w");
  const app = spawn("./node_modules/.bin/next", ["start", "-p", "3111"], {
    stdio: ["ignore", log, log],
    env: { ...process.env, DATABASE_URL: LOCAL_DB, ALLOWED_CHAT_USER_ID: "1", LANGSMITH_TRACING: process.env.TRACING ?? "false",
      ...(REAL ? {} : { ANTHROPIC_BASE_URL: "http://localhost:4010", ANTHROPIC_API_KEY: "fake", VOYAGE_API_KEY: "fake",
        LANGSMITH_ENDPOINT: "http://localhost:4010/langsmith", LANGSMITH_API_KEY: "fake" }) },
  });
  const { Client } = (await import("pg")).default;
  const pg = new Client({ connectionString: LOCAL_DB });
  const q = async (sql: string, args: unknown[] = []) => (await pg.query(sql, args)).rows;

  /** A fresh tree with one requirements document, so every case starts with the same ids. */
  async function seed() {
    await q("truncate files, components, file_imports, ai_usage_log restart identity cascade");
    const file = (name: string, type: string, parent: number | null, itemData = "{}") =>
      q("insert into files (user_id, file_type_id, name, item_data, parent_id, _lft, _rgt, slug, created_at, updated_at) values (1,$1,$2,$3,$4,0,0,$5,now(),now()) returning id",
        [type, name, itemData, parent, `seed-${name}`]).then((r) => r[0].id as number);
    const workspace = await file("Home", "Workspace", null);
    const tree = await file("Shelf unit", "PartTree", workspace);
    const doc = await file("Requirements", "Document", tree, '{"isAnalysis":true}');
    const block = (order: number, type: number, content: object, requirement: boolean) =>
      q('insert into components (file_id, component_type_id, content, "order", is_requirement, itemid, created_at, updated_at) values ($1,$2,$3,$4,$5,$6,now(),now())',
        [doc, type, JSON.stringify({ _v2: true, width: "full", ...content }), order, requirement, `seed-${order}`]);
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
    await q("delete from users where id <> 1");

    const build = async (partTreeId: number, scenario: string, designOnly: boolean, signal?: AbortSignal) =>
      fetch(`${APP}/api/part-tree/build`, { method: "POST", headers: { "content-type": "application/json", cookie }, signal,
        body: JSON.stringify({ partTreeId, prompt: "Read the requirements documents and build the system.", modelKey: "haiku", effortKey: "low", designOnly, teamId: null }) });
    const run = async (partTreeId: number, scenario: string, designOnly: boolean) => {
      current.scenario = scenario;
      const from = requests.length;
      const res = await build(partTreeId, scenario, designOnly);
      const events = (await res.text()).split("\n").filter(Boolean).map((l) => JSON.parse(l));
      return { status: res.status, events, requests: requests.slice(from).map((r) => r.body) };
    };
    const snapshot = async () => ({
      files: await q("select id, file_type_id, name, parent_id, item_data, deleted_at is not null as deleted from files order by id"),
      components: await q('select file_id, component_type_id, "order", content, deleted_at is not null as deleted from components order by id'),
      imports: await q('select file_id, source_file_id, source_variable_name, local_alias, value, units from file_imports order by file_id, "order"'),
      usage: await q("select page_type, file_id, source, provider, model, model_id, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_units, trace_id from ai_usage_log order by id"),
    });

    const out: Record<string, unknown> = {};
    const cases: [string, string, boolean][] = REAL
      ? [["real-design-only", "", true], ["real-full", "", false]]
      : [["design-only", "p_happy", true], ["full", "p_happy", false], ["prose-then-tool", "p_prose", true], ["root-never-calls", "p_silent", true],
         ["root-cut-off", "p_rootcut", true], ["system-fails", "p_systemcut", false], ["nothing-beneath", "p_empty", false],
         ["calculation-unsolved", "p_unsolved", false], ["document-fallback", "p_fallback", false], ["no-calculation", "p_nocalc", false],
         ["part-cut-off", "p_partcut", false], ["api-error", "error", false]];
    for (const [name, scenario, designOnly] of cases) {
      const tree = await seed();
      out[name] = { ...(await run(tree, scenario, designOnly)), db: await snapshot() };
    }

    if (!REAL) {
      // A second build over the first, with one part edited by the user in between.
      const tree = await seed();
      await run(tree, "p_happy", false);
      await q("update files set item_data = '{}' where name = 'Shelf' and file_type_id = 'Document'");
      out["rebuild"] = { ...(await run(tree, "p_happy", false)), db: await snapshot() };

      const cancelTree = await seed();
      current.scenario = "p_slow";
      const from = requests.length;
      const abort = new AbortController();
      const res = await build(cancelTree, "p_slow", false, abort.signal);
      await res.body!.getReader().read();
      await wait(1500);
      abort.abort();
      await wait(5000);
      out["cancelled"] = { apiRequestsAborted: requests.slice(from).map((r) => r.aborted), calls: requests.length - from, db: await snapshot() };
    }

    await wait(3000);
    out["_traces"] = { posts: traces.filter((t) => t.path.includes("runs")).length };
    writeFileSync(`phase0-checks/chat-pt-${process.argv[2]}.json`, JSON.stringify(out, null, 1));
    if (process.env.TRACING) writeFileSync(`${SCRATCH}/pt-traces.txt`, traces.map((t) => t.body).join("\n"));
    for (const [name, r] of Object.entries(out) as [string, any][]) {
      if (name.startsWith("_")) continue;
      const errors = (r.events ?? []).filter((e: any) => e.type === "error").map((e: any) => e.message.slice(0, 90));
      console.log(name.padEnd(22), r.status ?? "", r.events ? `${r.events.length} events` : "", r.requests ? `${r.requests.length} calls` : `${r.calls} calls`,
        `${r.db.files.length} files`, `${r.db.imports.length} imports`, errors.length ? `errors: ${errors.join(" / ")}` : "");
      if (REAL) r.events.filter((e: any) => ["notice", "usage"].includes(e.type)).forEach((e: any) => console.log("    ", e.message ?? `cost $${e.cost.toFixed(4)}`));
    }
  } finally {
    await pg.end().catch(() => {});
    app.kill();
    fake.close();
  }
}
main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
