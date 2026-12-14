// The Document Build graph's order of steps, with a stand-in model and the real solver.
// Nothing here calls an API or the database.
import { describe, expect, it, vi } from "vitest";
import { AIMessageChunk } from "@langchain/core/messages";

vi.mock("@/utils/searchEmbeddings", () => ({ searchDocuments: async () => [] }));
vi.mock("@/utils/db", () => ({ db: {} }));

import { documentBuildGraph } from "../documentBuild";
import { newUsageTally } from "@/lib/ai/usage";

type Reply = { call?: [string, Record<string, unknown>]; text?: string; stop?: string };

const step = (raw: string) => ({ raw, why: "because" });
const GOOD = [step("F = 30 kN"), step("A = 3 m^2"), step("s = F / A")];
const classified: Reply = { call: ["classify_request", { scenario: "You are checking.", problem_statement: "Find s.", required_results: ["stress"] }] };
const solved: Reply = { call: ["solve_problem", { steps: GOOD }] };
const batched: Reply = { call: ["add_steps", { steps: GOOD, done: true }] };
const written: Reply = { call: ["write_document", { blocks: [{ type: "text", text: "t" }, ...[1, 2, 3].map((n) => ({ type: "equation", step: n }))] }] };
const cut: Reply = { text: "so", stop: "max_tokens" };

async function run(replies: Reply[], solveMode: "one_call" | "batches" | "auto" = "one_call") {
  const asked: string[] = [];
  let n = 0;
  const makeModel = () => ({
    bindTools: (tools: { name: string }[]) => ({
      stream: async () => {
        asked.push(tools[0].name);
        const reply = replies[Math.min(n++, replies.length - 1)];
        return (async function* () {
          yield new AIMessageChunk({
            content: reply.text ?? "",
            tool_call_chunks: reply.call ? [{ id: `call-${n}`, name: reply.call[0], args: JSON.stringify(reply.call[1]), index: 0 }] : [],
            usage_metadata: { input_tokens: 10, output_tokens: 5, total_tokens: 15 },
            response_metadata: { stop_reason: reply.stop ?? "tool_use" },
          });
        })();
      },
    }),
  }) as never;
  const usage = newUsageTally();
  const events: { type: string; name?: string; text?: string }[] = [];
  const stream = await documentBuildGraph.stream(
    { messages: [{ role: "user", content: "check a rod" }], pagePath: "/document/x", existingEquations: [], solveMode },
    { streamMode: "custom", context: { userId: 1, provider: "anthropic", model: "haiku", effort: "low", trace: false, usage, makeModel } },
  );
  for await (const event of stream) events.push(event as unknown as (typeof events)[number]);
  const added = events.filter((e) => e.type === "tool_use").map((e) => e.name);
  return { asked, events, added, usage };
}

describe("document build graph", () => {
  it("stops when step 1 never lists the required results", async () => {
    const noList: Reply = { call: ["classify_request", { scenario: "You are checking.", problem_statement: "Find s." }] };
    await expect(run([noList, noList])).rejects.toThrow("try again in Build mode");
  });

  it("classifies, solves, writes", async () => {
    const { asked, added, usage } = await run([classified, solved, written]);
    expect(asked).toEqual(["classify_request", "solve_problem", "write_document"]);
    expect(added).toEqual(["text_block", "equation_block", "equation_block", "equation_block"]);
    expect(usage.input).toBe(30);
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
    const { asked, added, events } = await run([classified, solved, bad]);
    expect(asked.filter((a) => a === "write_document")).toHaveLength(2);
    expect(added).toEqual(["text_block", "equation_block", "text_block", "equation_block", "text_block", "equation_block"]);
    expect(events.some((e) => e.text?.includes("couldn't write the full explanation"))).toBe(true);
  });

  it("goes past LangGraph's default step limit in a long batched solve", async () => {
    const one: Reply = { call: ["add_steps", { steps: [step("x = 1 m")] }] };
    const { asked } = await run([classified, ...Array(20).fill(one), batched, written], "batches");
    expect(asked.filter((a) => a === "add_steps")).toHaveLength(21);
  });
});
