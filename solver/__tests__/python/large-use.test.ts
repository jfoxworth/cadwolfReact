import { describe, it, expect } from "vitest";
import { largeResultMessage } from "../../python/large-use";
import type { SolveResult } from "../../types";

const res = (name: string, large: boolean) =>
  ({ blockId: name, variableName: name, solution: { large: large ? {} : undefined } }) as unknown as SolveResult;

describe("loop, while and if/else blocks and large Python results", () => {
  const results = new Map([["a", res("big", true)], ["b", res("small", false)]]);
  it("gives a plain message when a block uses a large result", () => {
    expect(largeResultMessage(results, ["x = big[1] + 2"])).toMatch(/big.*too many values/);
  });
  it("lets blocks that do not use it run", () => {
    expect(largeResultMessage(results, ["x = small + 2", "y = bigger + 1"])).toBeNull();
    expect(largeResultMessage(undefined, ["big"])).toBeNull();
  });
});
