import { describe, expect, it } from "vitest";
import { thinkingText } from "../reply";

describe("thinkingText", () => {
  it("reads reasoning blocks (Claude, OpenAI, Google)", () => {
    expect(thinkingText({ content: [], contentBlocks: [{ type: "reasoning", reasoning: "Add the masses." }, { type: "text", text: "hi" }] })).toBe("Add the masses.");
  });

  it("reads thinking blocks from the raw content when there are no standard blocks", () => {
    expect(thinkingText({ content: [{ type: "thinking", thinking: "Check units." }] })).toBe("Check units.");
  });

  it("reads reasoning_content beside the content (xAI, DeepSeek)", () => {
    expect(thinkingText({ content: "", contentBlocks: [], additional_kwargs: { reasoning_content: "Try the moment balance." } })).toBe("Try the moment balance.");
  });

  it("does not repeat OpenAI's reasoning when it is in the blocks and in additional_kwargs", () => {
    expect(thinkingText({ content: [], contentBlocks: [{ type: "reasoning", reasoning: "once" }], additional_kwargs: { reasoning_content: "once" } })).toBe("once");
  });

  it("is empty for an ordinary text piece", () => {
    expect(thinkingText({ content: "hello", contentBlocks: [{ type: "text", text: "hello" }] })).toBe("");
  });
});
