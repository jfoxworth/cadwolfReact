import { describe, it, expect } from "vitest";
import { eq, solveBlocks } from "../numerical/solve-blocks";

// MATH-14: fourier gives the whole complex DFT (real and imaginary parts), not just the real part.
describe("fourier", () => {
  it("fourier([1,2,3,4]) is [10, -2+2i, -2, -2-2i]", async () => {
    const r = await solveBlocks([eq("x = fourier([1,2,3,4])")]);
    expect(r.errors, r.errors.join(";")).toHaveLength(0);
    const re = r.solution!.real, im = r.solution!.imag;
    const want = [[10, 0], [-2, 2], [-2, 0], [-2, -2]];
    want.forEach(([a, b], k) => {
      expect(re[`0-${k}`]).toBeCloseTo(a, 9);
      expect(im?.[`0-${k}`] ?? 0).toBeCloseTo(b, 9);
    });
  });
  it("a single sample is returned as it is", async () => {
    const r = await solveBlocks([eq("x = fourier([5])")]);
    expect(r.solution!.real["0-0"]).toBeCloseTo(5, 12);
  });
});
