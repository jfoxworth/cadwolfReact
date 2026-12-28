import { describe, expect, it } from "vitest";
import { findModel } from "../catalog";
import { callCost, hasRates, ratesFor } from "../rates";
import { addCall, BudgetUsedError, checkBudget, fromLangChain, newUsageTally } from "../usage";
import { replyEnd } from "../reply";
import baseline from "./baseline.json";

// The baseline holds the Anthropic API's own counts, whose input leaves cached tokens out.
function fromAnthropic(usage: (typeof baseline)[number]["calls"][number]["usage"]) {
  const u = usage as { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number };
  return {
    input: u.input_tokens ?? 0,
    cacheRead: u.cache_read_input_tokens ?? 0,
    cacheWrite: u.cache_creation_input_tokens ?? 0,
    output: u.output_tokens ?? 0,
    reasoning: 0,
  };
}

// Document builds run on the code from before the move, with the token counts each API call
// reported and the cost worked out then. Charging must come out the same to the unit.
describe("charging matches the baseline", () => {
  it.each(baseline)("$name", (run) => {
    const tally = newUsageTally();
    for (const call of run.calls) {
      addCall(tally, { provider: "anthropic", model: run.model, modelId: call.model }, fromAnthropic(call.usage));
    }
    expect({ input: tally.input, cacheRead: tally.cacheRead, cacheWrite: tally.cacheWrite, output: tally.output })
      .toEqual({ input: run.expected.input, cacheRead: run.expected.cacheRead, cacheWrite: run.expected.cacheWrite, output: run.expected.output });
    expect(Math.round(tally.cost * 1e6)).toBe(Math.round(run.expected.cost * 1e6));
    expect(tally.byModel).toHaveLength(1);
    expect(Math.round(tally.byModel[0].cost * 1e6)).toBe(Math.round(run.expected.cost * 1e6));
  });
});

describe("rates", () => {
  const tokens = { input: 1000, cacheRead: 0, cacheWrite: 0, output: 0 };

  it("has a price for every model that can be picked", () => {
    for (const key of ["haiku", "sonnet", "opus"]) {
      expect(findModel("anthropic", key)).not.toBeNull();
      expect(hasRates("anthropic", key)).toBe(true);
    }
  });

  it("raises Haiku's price over 100K prompt tokens, counting cached ones", () => {
    expect(ratesFor("anthropic", "haiku", tokens).input).toBe(0.1);
    expect(ratesFor("anthropic", "haiku", { ...tokens, cacheRead: 100_000 }).input).toBe(0.5);
  });

  it("refuses a model with no price", () => {
    expect(() => callCost("openai", "anything", tokens)).toThrow("No price");
  });

  it("keeps a row per model and every price card used", () => {
    const tally = newUsageTally();
    const call = { ...tokens, reasoning: 0 };
    addCall(tally, { provider: "anthropic", model: "haiku", modelId: "h" }, call);
    addCall(tally, { provider: "anthropic", model: "haiku", modelId: "h" }, { ...call, input: 200_000 });
    addCall(tally, { provider: "anthropic", model: "sonnet", modelId: "s" }, call);
    expect(tally.byModel.map((r) => [r.model, r.rates.length])).toEqual([["haiku", 2], ["sonnet", 1]]);
    expect(tally.byModel.reduce((sum, r) => sum + r.cost, 0)).toBeCloseTo(tally.cost, 12);
  });
});

// Token counts as LangChain reported them in real calls (December 2026).
describe("token counts from each company", () => {
  it("takes cached input out of the input count (Claude)", () => {
    expect(fromLangChain({
      usage_metadata: { input_tokens: 23237, output_tokens: 184, total_tokens: 23421, input_token_details: { cache_read: 22017, cache_creation: 1218 }, output_token_details: {} },
      response_metadata: { usage: { output_tokens_details: { thinking_tokens: 27 } } },
    })).toEqual({ input: 2, cacheRead: 22017, cacheWrite: 1218, output: 184, reasoning: 27 });
  });

  it.each([
    ["OpenAI", { input_tokens: 205, output_tokens: 208, total_tokens: 413, input_token_details: { cache_read: 0 }, output_token_details: { reasoning: 186 } }, 208],
    ["DeepSeek", { input_tokens: 476, output_tokens: 465, total_tokens: 941, input_token_details: { cache_read: 346 }, output_token_details: { reasoning: 171 } }, 465],
    ["Google", { input_tokens: 27, output_tokens: 3440, total_tokens: 3467, input_token_details: { cache_read: 0 }, output_token_details: { reasoning: 2422 } }, 3440],
    // xAI reports thinking on top of the output, and bills it.
    ["xAI", { input_tokens: 1895, output_tokens: 147, total_tokens: 2382, input_token_details: { cache_read: 1152 }, output_token_details: { reasoning: 340 } }, 487],
  ])("%s bills thinking as output exactly once", (_name, usage_metadata, output) => {
    expect(fromLangChain({ usage_metadata }).output).toBe(output);
  });
});

describe("why a reply stopped", () => {
  const call = [{ name: "x" }];
  it.each([
    ["finished", { response_metadata: { stop_reason: "end_turn" } }],
    ["tool_call", { tool_calls: call, response_metadata: { stop_reason: "tool_use" } }],
    ["tool_call", { tool_calls: call, response_metadata: { stop_reason: "end_turn" } }],
    ["cut_off", { tool_calls: call, response_metadata: { stop_reason: "max_tokens" } }],
    ["cut_off", { response_metadata: { finish_reason: "length" } }],
    ["cut_off", { response_metadata: { finish_reason: "MAX_TOKENS" } }],
    ["cut_off", { response_metadata: { incomplete_details: { reason: "max_output_tokens" } } }],
    ["refused", { response_metadata: { stop_reason: "refusal" } }],
    ["refused", { response_metadata: { finish_reason: "SAFETY" } }],
  ])("%s", (end, message) => {
    expect(replyEnd(message)).toBe(end);
  });
});

describe("run budget", () => {
  const who = { provider: "anthropic" as const, model: "haiku", modelId: "claude-haiku-5-5" };
  const call = { input: 1000, cacheRead: 0, cacheWrite: 0, output: 1000, reasoning: 0 };

  it("a tally with no budget never stops a run", () => {
    const t = newUsageTally();
    addCall(t, who, call);
    expect(() => checkBudget(t)).not.toThrow();
    expect(() => checkBudget(undefined)).not.toThrow();
  });

  it("allows a call while the spend is under the budget and stops once it reaches it", () => {
    const t = newUsageTally(1);
    expect(() => checkBudget(t)).not.toThrow();
    addCall(t, who, call);
    expect(t.cost).toBeGreaterThan(0);
    expect(() => checkBudget(t)).not.toThrow();
    t.cost = 1;
    expect(() => checkBudget(t)).toThrow(BudgetUsedError);
  });

  it("a budget of zero stops the run before its first call", () => {
    expect(() => checkBudget(newUsageTally(0))).toThrow(BudgetUsedError);
  });
});
