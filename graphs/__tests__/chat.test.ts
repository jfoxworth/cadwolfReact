// The chat graph's routing, with a stand-in model. Nothing here calls an API or the database.
import { describe, expect, it, vi } from "vitest";
import { AIMessageChunk, type BaseMessage } from "@langchain/core/messages";

vi.mock("@/utils/searchEmbeddings", () => ({ searchDocuments: async () => [{ fileName: "Beam", chunkText: "span = 5 m" }] }));
vi.mock("@/utils/readDocument", () => ({ readDocumentForChat: async (id: number) => `document ${id}` }));
vi.mock("@/utils/readPartTree", () => ({ readPartTreeForChat: async () => "tree" }));
vi.mock("@/utils/db", () => ({ db: {} }));

import { chatGraph, MAX_CONTINUATIONS, MAX_EDIT_ROUNDS } from "../chat";
import { newUsageTally } from "@/lib/ai/usage";

type Reply = { text?: string; call?: { name: string; args: Record<string, unknown> }; stop?: string };

/** Answers each model call with the next scripted reply (the last one repeats). */
function fakeModel(replies: Reply[]) {
  const seen: BaseMessage[][] = [];
  let n = 0;
  const model = {
    bindTools: () => ({
      stream: async (messages: BaseMessage[]) => {
        seen.push(messages);
        const reply = replies[Math.min(n, replies.length - 1)];
        n++;
        return (async function* () {
          yield new AIMessageChunk({
            id: `reply-${n}`,
            content: reply.text ?? "",
            tool_call_chunks: reply.call ? [{ id: `call-${n}`, name: reply.call.name, args: JSON.stringify(reply.call.args), index: 0 }] : [],
            usage_metadata: { input_tokens: 10, output_tokens: 5, total_tokens: 15 },
            response_metadata: { stop_reason: reply.stop ?? (reply.call ? "tool_use" : "end_turn") },
          });
        })();
      },
    }),
  };
  return { seen, makeModel: () => model as never };
}

async function run(replies: Reply[], input: Record<string, unknown> = {}, choice: { provider: "anthropic" | "openai"; model: string } = { provider: "anthropic", model: "haiku" }, budget?: number) {
  const fake = fakeModel(replies);
  const usage = newUsageTally(budget);
  const events: { type: string; text?: string; name?: string }[] = [];
  const stream = await chatGraph.stream(
    { messages: [{ role: "user", content: "hello" }], pagePath: "/document/x", mode: "inspect", ...input },
    { streamMode: "custom", context: { userId: 1, ...choice, effort: "low", usage, makeModel: fake.makeModel } },
  );
  for await (const event of stream) events.push(event as (typeof events)[number]);
  return { events, usage, calls: fake.seen };
}

describe("chat graph", () => {
  const edit = { call: { name: "equation_block", args: { raw: "a=1" } } };
  const openai = { provider: "openai" as const, model: "terra" };

  it("asks an OpenAI model again after an edit, until it stops", async () => {
    const { calls, events } = await run([edit, edit, { text: "done" }], {}, openai);
    expect(calls).toHaveLength(3);
    expect(calls[1].at(-1)?.text).toBe("Proposed to the user for review.");
    expect(events.map((e) => e.type)).toEqual(["tool_use", "tool_use", "text"]);
  });

  it("limits the rounds of edits", async () => {
    expect((await run([edit], {}, openai)).calls).toHaveLength(MAX_EDIT_ROUNDS);
  });

  it("ends after Claude's edits", async () => {
    expect((await run([edit, { text: "done" }])).calls).toHaveLength(1);
  });

  it("answers in one call and puts the page context on the user's message", async () => {
    const { events, calls, usage } = await run([{ text: "hi" }], { pageContext: "a = 1" });
    expect(events).toEqual([{ type: "text", text: "hi" }]);
    expect(calls).toHaveLength(1);
    expect(calls[0][1].text).toContain("[Current page contents:\na = 1\n]");
    expect(calls[0][1].text).toContain("User prompt:\nhello");
    expect(usage.input).toBe(10);
  });

  it("runs a lookup and gives the model the result", async () => {
    const { calls, usage, events } = await run([{ call: { name: "read_document", args: { fileId: "7" } } }, { text: "done" }]);
    expect(calls).toHaveLength(2);
    expect(calls[1][calls[1].length - 1].text).toBe("document 7");
    expect(events.map((e) => e.type)).toEqual(["tool_use", "text"]);
    expect(usage.input).toBe(20);
  });

  it("stops looking things up after the limit", async () => {
    const { calls, events } = await run([{ call: { name: "read_document", args: { fileId: "7" } } }]);
    expect(calls).toHaveLength(MAX_CONTINUATIONS + 1);
    expect(events.at(-1)?.text).toContain("lookup limit");
  });

  it("continues a cut-off reply, replacing it with its text", async () => {
    const { calls } = await run([{ text: "part one", call: { name: "equation_block", args: { raw: "a=1" } }, stop: "max_tokens" }, { text: "rest" }]);
    expect(calls).toHaveLength(2);
    const [reply, nudge] = calls[1].slice(-2);
    expect(reply.text).toBe("part one");
    expect((reply as AIMessageChunk).tool_calls ?? []).toHaveLength(0);
    expect(nudge.text).toContain("you already proposed: equation_block");
  });

  it("gives up on a reply that is cut off every time", async () => {
    const { calls, events } = await run([{ text: "more", stop: "max_tokens" }]);
    expect(calls).toHaveLength(MAX_CONTINUATIONS + 1);
    expect(events.at(-1)?.text).toContain("Ran out of room");
  });

  it("stops before the next model call once the run has spent its budget", async () => {
    // One call costs a few thousandths of a cent; a budget of one millionth of a dollar is spent by the first.
    await expect(run([{ call: { name: "read_document", args: { fileId: "7" } } }, { text: "done" }], {}, undefined, 0.000001)).rejects.toThrow(/used up your AI balance/);
  });

  it("makes only the one call that fits when the budget runs out during a lookup loop", async () => {
    const fake = fakeModel([{ call: { name: "read_document", args: { fileId: "7" } } }]);
    const usage = newUsageTally(0.000001);
    const stream = await chatGraph.stream(
      { messages: [{ role: "user", content: "hello" }], pagePath: "/document/x", mode: "inspect" },
      { streamMode: "custom", context: { userId: 1, provider: "anthropic", model: "haiku", effort: "low", usage, makeModel: fake.makeModel } },
    );
    await expect((async () => { for await (const _ of stream) { /* drain */ } })()).rejects.toThrow();
    expect(fake.seen).toHaveLength(1);
  });

  it("a run with room in its budget is not stopped", async () => {
    const { calls } = await run([{ call: { name: "read_document", args: { fileId: "7" } } }, { text: "done" }], {}, undefined, 5);
    expect(calls).toHaveLength(2);
  });

  it("ends after proposing edits, without calling the model again", async () => {
    const { calls, events } = await run([{ call: { name: "equation_block", args: { raw: "a=1" } } }]);
    expect(calls).toHaveLength(1);
    expect(events).toEqual([{ type: "tool_use", id: "call-1", name: "equation_block", input: { raw: "a=1" } }]);
  });
});
