// The Document Build graph's order of steps, with a stand-in model and the real solver.
// Nothing here calls an API or the database.
import { describe, expect, it, vi } from "vitest";
import { AIMessageChunk } from "@langchain/core/messages";

vi.mock("@/utils/searchEmbeddings", () => ({ searchDocuments: async () => [] }));
vi.mock("@/utils/db", () => ({ db: {} }));

import { documentBuildGraph } from "../documentBuild";
import { newUsageTally } from "@/lib/ai/usage";
import { evaluateSolution } from "@/app/api/chat/documentBuild";

type Reply = { call?: [string, Record<string, unknown>]; text?: string; stop?: string; thinking?: string };

const step = (raw: string) => ({ raw, why: "because" });
const GOOD = [step("F = 30 kN"), step("A = 3 m^2"), step("s = F / A")];
const classified: Reply = { call: ["classify_request", { scenario: "You are checking.", problem_statement: "Find s.", required_results: ["stress"] }] };
const solved: Reply = { call: ["solve_problem", { steps: GOOD }] };
const batched: Reply = { call: ["add_steps", { steps: GOOD, done: true }] };
const written: Reply = { call: ["write_document", { blocks: [{ type: "text", text: "t" }, ...[1, 2, 3].map((n) => ({ type: "equation", step: n }))] }] };
const cut: Reply = { text: "so", stop: "max_tokens" };
const passed: Reply = { call: ["report_verdict", { numbers: "pass", intended: "pass", problems: [] }] };
const failed: Reply = { call: ["report_verdict", { numbers: "fail", intended: "pass", problems: ["Step 3: the check s*A - F is not zero."] }] };

async function run(replies: Reply[], solveMode: "one_call" | "batches" | "auto" = "one_call", options: { showThinking?: boolean } = {}) {
  const asked: string[] = [];
  const efforts: string[] = [];
  const sent: string[] = [];
  let n = 0;
  const makeModel = (choice: { effort: string }) => ({
    bindTools: (tools: { name: string }[]) => ({
      stream: async (messages: { content: unknown }[]) => {
        asked.push(tools[0].name);
        efforts.push(choice.effort);
        sent.push(JSON.stringify(messages.map((m) => m.content)));
        const reply = replies[Math.min(n++, replies.length - 1)];
        return (async function* () {
          yield new AIMessageChunk({
            content: reply.text ?? "",
            tool_call_chunks: reply.call ? [{ id: `call-${n}`, name: reply.call[0], args: JSON.stringify(reply.call[1]), index: 0 }] : [],
            // The way xAI and DeepSeek send thinking, beside the content.
            additional_kwargs: reply.thinking ? { reasoning_content: reply.thinking } : {},
            usage_metadata: { input_tokens: 10, output_tokens: 5, total_tokens: 15 },
            response_metadata: { stop_reason: reply.stop ?? "tool_use" },
          });
        })();
      },
    }),
  }) as never;
  const usage = newUsageTally();
  const events: { type: string; id?: string; name?: string; text?: string; step?: string; stage?: string; again?: boolean; input?: Record<string, unknown> }[] = [];
  const stream = await documentBuildGraph.stream(
    { messages: [{ role: "user", content: "check a rod" }], pagePath: "/document/x", existingEquations: [], solveMode },
    { streamMode: "custom", context: { userId: 1, provider: "anthropic", model: "haiku", effort: "low", trace: false, showThinking: options.showThinking, usage, makeModel } },
  );
  for await (const event of stream) events.push(event as unknown as (typeof events)[number]);
  const added = events.filter((e) => e.type === "tool_use").map((e) => e.name);
  return { asked, efforts, sent, events, added, usage };
}

describe("document build graph", () => {
  it("stops when step 1 never lists the required results", async () => {
    const noList: Reply = { call: ["classify_request", { scenario: "You are checking.", problem_statement: "Find s." }] };
    await expect(run([noList, noList])).rejects.toThrow("try again in Build mode");
  });

  it("classifies, solves, writes", async () => {
    const { asked, added, usage } = await run([classified, solved, passed, written]);
    expect(asked).toEqual(["classify_request", "solve_problem", "run_checks", "write_document"]);
    expect(added).toEqual(["equation_block", "equation_block", "equation_block", "text_block"]);
    expect(usage.input).toBe(40);
  });

  it("streams each step's thinking to the chat when asked, labelled by step", async () => {
    const { events } = await run(
      [{ ...classified, thinking: "Reading the problem." }, { ...solved, thinking: "Setting up F and A." }, passed, written],
      "one_call",
      { showThinking: true },
    );
    const thoughts = events.filter((e) => e.type === "thinking").map((e) => [e.step, e.text]);
    expect(thoughts).toEqual([["Step 1: Classify", "Reading the problem."], ["Step 2: Solve", "Setting up F and A."]]);
  });

  it("sends no thinking when it was not asked for", async () => {
    const { events } = await run([{ ...classified, thinking: "x" }, { ...solved, thinking: "y" }, passed, written]);
    expect(events.some((e) => e.type === "thinking")).toBe(false);
  });

  it("puts the equations in first, then the text and headers beside them", async () => {
    const longer: Reply = { call: ["write_document", { blocks: [
      { type: "header", text: "Stress", level: 2 },
      { type: "text", text: "intro" },
      { type: "equation", step: 1 },
      { type: "text", text: "area" },
      { type: "equation", step: 2 },
      { type: "equation", step: 3 },
      { type: "symbolic", latex: "s = F / A" },
      { type: "text", text: "done" },
    ] }] };
    const { events } = await run([classified, solved, passed, longer]);
    const sent = events.filter((e) => e.type === "tool_use" || e.type === "apply");
    // The three equations, then the signal to put them in the document, then the rest.
    expect(sent.map((e) => e.type === "apply" ? "apply" : e.name)).toEqual([
      "equation_block", "equation_block", "equation_block", "apply",
      "header_block", "text_block", "text_block", "symbolic_equation_block", "text_block",
    ]);
    const [e1, e2, e3] = sent.slice(0, 3).map((e) => e.id);
    expect(new Set([e1, e2, e3]).size).toBe(3);
    const anchors = sent.slice(4).map((e) => [e.input?.anchorBlockId, e.input?.position]);
    expect(anchors).toEqual([[e1, "before"], [e1, "before"], [e2, "before"], [e3, "after"], [e3, "after"]]);
    // The equations carry only the equation, nothing to anchor to.
    expect(sent[0].input).toEqual({ raw: "F = 30 kN" });
  });

  const stages = (events: { type: string; stage?: string; again?: boolean }[]) =>
    events.filter((e) => e.type === "progress").map((e) => (e.again ? `${e.stage} again` : e.stage));

  it("reports each stage as it starts, for the bar in the chat", async () => {
    const { events } = await run([classified, solved, passed, written]);
    expect(stages(events)).toEqual(["understand", "solve", "check", "write"]);
  });

  it("goes back to the solve when a failed check sends it back", async () => {
    const { events } = await run([classified, solved, failed, solved, passed, written]);
    expect(stages(events)).toEqual(["understand", "solve", "check", "solve again", "check", "write"]);
  });

  it("has no check stage in batches mode", async () => {
    const { events } = await run([classified, batched, written], "batches");
    expect(stages(events)).toEqual(["understand", "solve", "write"]);
  });

  it("solves in batches when asked", async () => {
    const { asked } = await run([classified, batched, written], "batches");
    expect(asked).toEqual(["classify_request", "add_steps", "write_document"]);
  });

  it("auto switches to batches when the one call is cut off", async () => {
    const { asked, events } = await run([classified, cut, cut, batched, written], "auto");
    expect(asked).toEqual(["classify_request", "solve_problem", "solve_problem", "add_steps", "write_document"]);
    expect(events.some((e) => e.text?.includes("solving it in batches"))).toBe(true);
  });

  it("falls back to a plain document when the write step never gets it right", async () => {
    const bad: Reply = { call: ["write_document", { blocks: [] }] };
    const { asked, added, events } = await run([classified, solved, passed, bad]);
    expect(asked.filter((a) => a === "write_document")).toHaveLength(2);
    expect(added).toEqual(["equation_block", "equation_block", "equation_block", "text_block", "text_block", "text_block"]);
    expect(events.some((e) => e.text?.includes("couldn't write the full explanation"))).toBe(true);
  });

  it("a failed check sends the findings back to the solve once, one effort level up", async () => {
    const { asked, efforts, sent } = await run([classified, solved, failed, solved, passed, written]);
    expect(asked).toEqual(["classify_request", "solve_problem", "run_checks", "solve_problem", "run_checks", "write_document"]);
    // The context asks for "low"; only the solve that follows a failed check is raised.
    expect(efforts).toEqual(["low", "low", "low", "medium", "low", "low"]);
    expect(sent[3]).toContain("A separate check of your solution found problems");
    expect(sent[3]).toContain("the check s*A - F is not zero");
  });

  it("a check that fails again does not loop: the document is told the results are unconfirmed", async () => {
    const { asked, sent, events } = await run([classified, solved, failed, solved, failed, written]);
    expect(asked).toEqual(["classify_request", "solve_problem", "run_checks", "solve_problem", "run_checks", "write_document"]);
    expect(sent[5]).toContain("could not be confirmed");
    expect(events.some((e) => e.text?.includes("still found problems"))).toBe(true);
  });

  it("runs the check equations through the solver and keeps them out of the document", async () => {
    const checks: Reply = { call: ["run_checks", { checks: [{ raw: "residual_check = s * A - F", why: "zero" }] }] };
    const { asked, sent, added } = await run([classified, solved, checks, passed, written]);
    expect(asked).toEqual(["classify_request", "solve_problem", "run_checks", "run_checks", "write_document"]);
    expect(sent[3]).toContain("residual_check = s * A - F");
    expect(sent[3]).toMatch(/residual_check = s \* A - F → 0/);
    expect(added).toEqual(["equation_block", "equation_block", "equation_block", "text_block"]);
    expect(sent[4]).not.toContain("residual_check");
  });

  it("goes on to the write step when the check never gives a verdict", async () => {
    const { asked, added } = await run([classified, solved, { text: "hm" }, { text: "hm" }, written]);
    expect(asked).toEqual(["classify_request", "solve_problem", "run_checks", "run_checks", "write_document"]);
    expect(added).toHaveLength(4);
  });

  it("does not run the check when the solver still reports errors", async () => {
    const broken: Reply = { call: ["solve_problem", { steps: [step("x = y + 1")] }] };
    const { asked } = await run([classified, broken, broken, written]);
    expect(asked).not.toContain("run_checks");
  });

  it("goes past LangGraph's default step limit in a long batched solve", async () => {
    const one: Reply = { call: ["add_steps", { steps: [step("x = 1 m")] }] };
    const { asked } = await run([classified, ...Array(20).fill(one), batched, written], "batches");
    expect(asked.filter((a) => a === "add_steps")).toHaveLength(21);
  });
});

describe("step 2: inputs must come before the equations that use them", () => {
  const step = (raw: string) => ({ raw, role: "calculation", why: "A reason." });

  it("reports an equation placed above its input, and names the step to move", async () => {
    const out = await evaluateSolution(
      { steps: [step("a = 1"), step("disc = power(2, b) - 4 * a * c"), step("b = -5"), step("c = 6")] },
      [],
    );
    expect(out.problems.some((p) => p.includes("Step 2 uses b, which step 3 defines below it"))).toBe(true);
    expect(out.problems.some((p) => p.includes("Step 2 uses c, which step 4 defines below it"))).toBe(true);
    // The solver's own error for the step is reported too.
    expect(out.problems.some((p) => p.startsWith("Step 2:"))).toBe(true);
  });

  it("accepts the same equations with the inputs first", async () => {
    const out = await evaluateSolution(
      { steps: [step("a = 1"), step("b = -5"), step("c = 6"), step("disc = power(2, b) - 4 * a * c")] },
      [],
    );
    expect(out.problems).toEqual([]);
  });

  it("does not flag an equation that reuses its own name", async () => {
    const out = await evaluateSolution({ steps: [step("n = 1"), step("n = n + 1")] }, []);
    expect(out.problems).toEqual([]);
  });
});
