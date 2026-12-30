// Block size limits (utils/blockLimits.ts): no database, only the rules.
import { describe, it, expect } from "vitest";
import { MAX_STORED_RESULT_CELLS, MAX_TEXT_BLOCK_CHARS, textBlockTooLong, textLength, trimLargeResults } from "@/utils/blockLimits";

const cells = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`${i}-0`, i]));
const block = (n: number, extra: object = {}) => JSON.stringify({ _v2: true, raw: "v = big", solution: { real: cells(n), size: `${n}x1`, units: "m", display: "d", errors: [], ...extra } });

describe("text block limit", () => {
  it("counts the text, not the tags", () => {
    expect(textLength(JSON.stringify({ text: "<p><b>abc</b> <i>de</i></p>" }))).toBe(6);
    expect(textLength("<p>not json</p>")).toBe(8);
  });
  it("50,000 characters is allowed, 50,001 is not, and only text blocks (type 1) are limited", () => {
    const text = (n: number) => JSON.stringify({ text: `<p>${"a".repeat(n)}</p>` });
    expect(MAX_TEXT_BLOCK_CHARS).toBe(50_000);
    expect(textBlockTooLong(1, text(50_000))).toBeNull();
    expect(textBlockTooLong(1, text(50_001))).toMatch(/50,001 characters; the limit is 50,000/);
    expect(textBlockTooLong(3, text(60_000))).toBeNull();
    expect(textBlockTooLong(1, undefined)).toBeNull();
  });
});

describe("large results are not saved", () => {
  it("10,000 cells is saved whole; 10,001 loses its values and keeps size, units, display and the cell count", () => {
    expect(MAX_STORED_RESULT_CELLS).toBe(10_000);
    const whole = block(10_000);
    expect(trimLargeResults(whole)).toBe(whole);
    const cut = JSON.parse(trimLargeResults(block(10_001)));
    expect(cut.raw).toBe("v = big");
    expect(cut.solution).toEqual({ size: "10001x1", units: "m", display: "d", errors: [], notStored: true, cells: 10_001 });
  });
  it("imaginary parts go with the real ones, and each unknown of a solve block is judged on its own", () => {
    const c = JSON.stringify({ solution: { solved: [{ name: "a", solution: { real: cells(10_001), imag: cells(5), size: "x" } }, { name: "b", solution: { real: { "0-0": 1 } } }] } });
    const out = JSON.parse(trimLargeResults(c)).solution.solved;
    expect(out[0].solution).toEqual({ size: "x", notStored: true, cells: 10_001 });
    expect(out[1].solution.real).toEqual({ "0-0": 1 });
  });
  it("content that is not JSON, or has no result, is returned as it was", () => {
    expect(trimLargeResults("hello")).toBe("hello");
    const long = JSON.stringify({ text: "a".repeat(200_000) });
    expect(trimLargeResults(long)).toBe(long);
  });
});
