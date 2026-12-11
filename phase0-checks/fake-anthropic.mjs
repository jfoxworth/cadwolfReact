// A stand-in for the Anthropic API with scripted replies, and a stand-in for LangSmith that only
// counts what it is sent. The scenario is named in the user's message as [[s:name]].
import http from "node:http";

export const requests = []; // {scenario, round, body, aborted}
export const traces = []; // {path, body}

export const current = { scenario: /** @type {string | null} */ (null) }; // set when the request carries no [[s:name]]
export const text = (t) => ({ type: "text", text: t });
const think = (t) => ({ type: "thinking", thinking: t, signature: "sig-" + t.length });
let toolNo = 0;
export const tool = (name, input, partial) => ({ type: "tool_use", id: `toolu_${++toolNo}`, name, input, partial });

export const SCRIPTS = {
  plain: () => ({ content: [text("Hello there. This is the answer.")], stop: "end_turn" }),
  tools: () => ({ content: [think("plan the edit"), text("Adding two blocks."), tool("equation_block", { raw: "a = 1m" }), tool("header_block", { text: "Title", level: 2 })], stop: "tool_use" }),
  server: (round) => round === 0
    ? { content: [think("look it up"), text("Let me read it."), tool("read_part_tree", { fileId: "999999" }), tool("create_file", { name: "x", type: "Folder", parentId: "1" })], stop: "tool_use" }
    : { content: [text("I could not read it.")], stop: "end_turn" },
  limit: () => ({ content: [tool("read_document", { fileId: "999999" })], stop: "tool_use" }),
  cutoff: (round) => round === 0
    ? { content: [text("Starting. "), tool("equation_block", { raw: "a = 1" }), tool("equation_block", { raw: "bbbbbbbb = 2" }, '{"raw": "bbbb')], stop: "max_tokens" }
    : { content: [text("Finished.")], stop: "end_turn" },
  cutforever: () => ({ content: [text("More. ")], stop: "max_tokens" }),
  refusal: () => ({ content: [text("I will not.")], stop: "refusal" }),
  slow: () => ({ content: [text("one two three four five six seven eight nine ten")], stop: "end_turn", delay: 400 }),
};

// ── Document Build: replies depend on which step is asking (its first tool) and the round. ──
const classify = (scenario = "You are checking a rod.", problem = "Find the stress.") => ({ content: [tool("classify_request", { scenario, problem_statement: problem })], stop: "tool_use" });
const step = (raw, extra = {}) => ({ raw, why: "because", ...extra });
const GOOD = [step("F = 30 kN", { role: "given" }), step("A = 3 m^2", { role: "given", positive: true }), step("s = F / A", { role: "output" })];
const BAD = [step("F = 30 kN"), step("s = F / nothing_here")];
const solveWith = (steps) => ({ content: [think("solving"), tool("solve_problem", { steps })], stop: "tool_use" });
const batch = (steps, extra = {}) => ({ content: [tool("add_steps", { steps, ...extra })], stop: "tool_use" });
const writeWith = (blocks) => ({ content: [text("Here it is."), tool("write_document", { blocks })], stop: "tool_use" });
const GOOD_DOC = [{ type: "header", text: "Stress" }, { type: "text", text: "We find it." }, { type: "equation", step: 1 }, { type: "equation", step: 2 }, { type: "symbolic", latex: "s = F/A" }, { type: "equation", step: 3 }];
const words = (t) => ({ content: [text(t)], stop: "end_turn" });
const cut = () => ({ content: [text("I was saying "), tool("solve_problem", { steps: GOOD }, '{"steps": [{"raw": "F =')], stop: "max_tokens" });
const build = (over = {}) => (round, step_) => {
  const base = { classify_request: () => classify(), solve_problem: () => solveWith(GOOD), add_steps: () => batch(GOOD, { done: true }), write_document: () => writeWith(GOOD_DOC) };
  return (over[step_] ?? base[step_])(round);
};
Object.assign(SCRIPTS, {
  b_happy: build(),
  b_nocalc: build({ solve_problem: () => solveWith([]), write_document: () => words("No calculation needed.") }),
  b_fixed: build({ solve_problem: (r) => solveWith(r === 0 ? BAD : GOOD) }),
  b_unfixed: build({ solve_problem: () => solveWith(BAD), write_document: () => writeWith([{ type: "text", text: "Unresolved." }, { type: "equation", step: 1 }, { type: "equation", step: 2 }]) }),
  b_classifyretry: build({ classify_request: (r) => (r === 0 ? classify("", "x") : classify()) }),
  b_classifysilent: build({ classify_request: () => words("Sure.") }),
  b_classifycut: build({ classify_request: () => ({ content: [text("Hmm ")], stop: "max_tokens" }) }),
  b_solvesilent: build({ solve_problem: () => words("I cannot calculate that."), write_document: () => words("Explained in words.") }),
  b_solvecut: build({ solve_problem: (r) => (r === 0 ? cut() : solveWith(GOOD)) }),
  b_solvecutalways: build({ solve_problem: () => cut() }),
  b_search: build({ solve_problem: (r) => (r === 0 ? { content: [tool("search_documents", { query: "rod" }), tool("mystery_tool", {})], stop: "tool_use" } : solveWith(GOOD)) }),
  b_writeretry: build({ write_document: (r) => writeWith(r === 0 ? [{ type: "text", text: "partial" }, { type: "equation", step: 1 }] : GOOD_DOC) }),
  b_writefallback: build({ write_document: () => writeWith([{ type: "equation", step: 9 }]) }),
  b_writesilent: build({ write_document: () => words("I would rather talk.") }),
  b_writecut: build({ write_document: () => ({ content: [text("Long ")], stop: "max_tokens" }) }),
  b_batches: build({ add_steps: (r) => [batch([GOOD[0], GOOD[1]]), batch([step("s = F / nope")]), batch([GOOD[2]], { done: true })][r] }),
  b_batchreplace: build({ add_steps: (r) => [batch([GOOD[0], step("A = 9 m^2")]), batch([GOOD[1], GOOD[2]], { replace_from: 2, done: true })][r] }),
  b_batchreject: build({ add_steps: (r) => (r === 0 ? batch([GOOD[0]]) : batch([step("q = nope")])), write_document: () => writeWith([{ type: "text", text: "t" }, { type: "equation", step: 1 }, { type: "equation", step: 2 }]) }),
  b_batchsilent: build({ add_steps: () => words("No tool."), write_document: () => words("Words only.") }),
  b_batchcut: build({ add_steps: (r) => (r === 0 ? { content: [text("x ")], stop: "max_tokens" } : batch(GOOD, { done: true })) }),
  b_slow: build({ solve_problem: () => ({ content: [text("one two three four five six seven eight")], stop: "end_turn", delay: 400 }) }),
});

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const textOf = (m) => (typeof m.content === "string" ? m.content : m.content.map((b) => b.text ?? "").join(""));

export function startFake(port) {
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const raw = Buffer.concat(chunks);
    if (!req.url.startsWith("/v1/messages")) {
      traces.push({ path: req.url, body: raw.toString("utf8") });
      res.writeHead(202, { "content-type": "application/json" });
      return res.end(req.url.endsWith("/info") ? JSON.stringify({ version: "fake", batch_ingest_config: {} }) : "{}");
    }
    const body = JSON.parse(raw);
    const at = body.messages.findLastIndex((m) => m.role === "user" && /\[\[s:\w+\]\]/.test(textOf(m)));
    const scenario = at < 0 ? current.scenario : /\[\[s:(\w+)\]\]/.exec(textOf(body.messages[at]))[1];
    const round = body.messages.slice(at + 1).filter((m) => m.role === "assistant").length;
    const record = { scenario, round, body, aborted: false };
    requests.push(record);
    if (scenario === "error" || (scenario === "b_error" && body.tools[0].name === "solve_problem")) {
      res.writeHead(400, { "content-type": "application/json" });
      return res.end(JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: "scripted failure" } }));
    }
    const script = SCRIPTS[scenario === "b_error" ? "b_happy" : scenario](round, body.tools?.[0]?.name, body);
    res.on("close", () => { if (!res.writableEnded) record.aborted = true; });
    res.writeHead(200, { "content-type": "text/event-stream" });
    const send = (e) => res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`);
    send({ type: "message_start", message: { id: `msg_${requests.length}`, type: "message", role: "assistant", model: body.model, content: [], stop_reason: null, stop_sequence: null,
      usage: { input_tokens: 100, cache_creation_input_tokens: 50, cache_read_input_tokens: 1000, output_tokens: 1 } } });
    for (const [index, block] of script.content.entries()) {
      const empty = block.type === "text" ? { type: "text", text: "" } : block.type === "thinking" ? { type: "thinking", thinking: "", signature: "" } : { type: "tool_use", id: block.id, name: block.name, input: {} };
      send({ type: "content_block_start", index, content_block: empty });
      const whole = block.type === "text" ? block.text : block.type === "thinking" ? block.thinking : block.partial ?? JSON.stringify(block.input);
      for (const piece of whole.match(/\S*\s*/g).filter(Boolean)) {
        if (script.delay) await wait(script.delay);
        if (res.destroyed) return;
        const delta = block.type === "text" ? { type: "text_delta", text: piece } : block.type === "thinking" ? { type: "thinking_delta", thinking: piece } : { type: "input_json_delta", partial_json: piece };
        send({ type: "content_block_delta", index, delta });
      }
      if (block.type === "thinking") send({ type: "content_block_delta", index, delta: { type: "signature_delta", signature: block.signature } });
      send({ type: "content_block_stop", index });
    }
    send({ type: "message_delta", delta: { stop_reason: script.stop, stop_sequence: null }, usage: { output_tokens: 40, output_tokens_details: { thinking_tokens: 5 } } });
    send({ type: "message_stop" });
    res.end();
  });
  return new Promise((resolve) => server.listen(port, () => resolve(server)));
}
