import { describe, expect, it } from "vitest";
import { HumanMessage, ToolMessage } from "@langchain/core/messages";
import { MODELS, PROVIDERS, findModel, fitEffort, modelName, nextEffort, resolveChoice } from "../catalog";
import { prepareCall, providerTools } from "../models";
import { callCost, hasRates } from "../rates";

describe("the catalog", () => {
  it("has a price for every model that can be picked", () => {
    for (const provider of PROVIDERS) {
      for (const model of MODELS[provider]) expect(hasRates(provider, model.key), `${provider}:${model.key}`).toBe(true);
    }
  });

  it("uses the nearest lower effort a model has", () => {
    expect(fitEffort(findModel("google", "flash")!, "max")).toBe("high");
    expect(fitEffort(findModel("xai", "grok")!, "max")).toBe("xhigh");
    expect(fitEffort(findModel("anthropic", "opus")!, "max")).toBe("max");
  });

  it("goes one effort up, or stays at the top the model has", () => {
    expect(nextEffort(findModel("anthropic", "haiku")!, "medium")).toBe("high");
    expect(nextEffort(findModel("google", "flash")!, "medium")).toBe("high");
    expect(nextEffort(findModel("google", "flash")!, "high")).toBe("high");
    expect(nextEffort(findModel("anthropic", "opus")!, "max")).toBe("max");
  });

  it("falls back when the company and model do not go together, or there is no key", () => {
    expect(resolveChoice([{ provider: "openai", model: "haiku" }])).toEqual({ provider: "anthropic", model: "haiku", effort: "high" });
    expect(resolveChoice([{ provider: "openai", model: "sol" }], ["anthropic"]).provider).toBe("anthropic");
    expect(resolveChoice([{ provider: "openai", model: "gone" }, { provider: "google", model: "flash", effort: "xhigh" }]))
      .toEqual({ provider: "google", model: "flash", effort: "high" });
  });

  it("names a model for display", () => {
    expect(modelName("anthropic", "haiku")).toBe("Claude Haiku");
    expect(modelName("deepseek", "flash")).toBe("DeepSeek V4.1 Flash");
  });
});

describe("prices", () => {
  const prompt = (input: number) => ({ input, cacheRead: 0, cacheWrite: 0, output: 0 });

  it("charges Gemini 3.8 Flash its new price from January 2027", () => {
    expect(callCost("google", "flash", prompt(1_000_000), new Date("2026-12-31T23:00:00Z")).total).toBeCloseTo(0.75);
    expect(callCost("google", "flash", prompt(1_000_000), new Date("2027-01-01T01:00:00Z")).total).toBeCloseTo(1.5);
  });

  it("charges more for long prompts where the company does", () => {
    expect(callCost("openai", "sol", prompt(272_000)).total).toBeCloseTo(0.544);
    expect(callCost("openai", "sol", prompt(272_001)).total).toBeCloseTo(1.088004);
    // xAI's higher price starts AT 200,000 tokens.
    expect(callCost("xai", "grok", prompt(200_000)).total).toBeCloseTo(0.8);
  });
});

describe("what is sent to each company", () => {
  const tool = { name: "t", description: "d", input_schema: { type: "object" } };
  const image = new HumanMessage({ content: [{ type: "image", source: { type: "url", url: "https://example.test/a.png" } }] });

  it("leaves Claude's tools and images as written, with cache markers", () => {
    expect(providerTools("anthropic", [tool])).toEqual([tool]);
    const call = prepareCall("anthropic", "s", [image]);
    expect(call.options).toEqual({ cache_control: { type: "ephemeral" } });
    expect(call.messages[1].content).toEqual(image.content);
  });

  it("converts tools and images for the others, with no cache markers", () => {
    expect(providerTools("openai", [tool])).toEqual([{ type: "function", function: { name: "t", description: "d", parameters: tool.input_schema } }]);
    const call = prepareCall("openai", "s", [image, new ToolMessage({ tool_call_id: "1", content: "no", status: "error" })]);
    expect(call.options).toEqual({});
    expect(call.messages[0].content).toBe("s");
    expect(call.messages[1].content).toEqual([{ type: "image_url", image_url: { url: "https://example.test/a.png" } }]);
    expect(call.messages[2].getType()).toBe("tool");
  });
});
