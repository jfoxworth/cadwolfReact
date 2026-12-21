import { describe, it, expect } from "vitest";
import { eq, solveBlocks } from "./solve-blocks";

// secant, ode4, derivative, derivativeun, integrate, newtoncotes and ifelse with complex values.
// bisect, falsepos and incsearch need the sign of f on a real interval, so they refuse a complex one with an explanation.

const re = (r: any, k = "0-0") => r.solution?.real[k] as number;
const im = (r: any, k = "0-0") => (r.solution?.imag?.[k] ?? 0) as number;

describe("secant with complex values", () => {
  it("finds the complex root i of x^2 + 1 from complex starting points", async () => {
    const r = await solveBlocks([eq("r = secant(x^2 + 1, 1+1i, 2+1i)")]);
    expect(r.errors, r.errors.join(";")).toHaveLength(0);
    expect(re(r)).toBeCloseTo(0, 3); expect(Math.abs(im(r))).toBeCloseTo(1, 3);
  });
  it("finds a complex root of a function with a complex coefficient: x - (3+4i) = 0", async () => {
    const r = await solveBlocks([eq("r = secant(x - (3+4i), 0, 1)")]);
    expect(r.errors, r.errors.join(";")).toHaveLength(0);
    expect(re(r)).toBeCloseTo(3, 6); expect(im(r)).toBeCloseTo(4, 6);
  });
  it("a real problem still gives the same real answer", async () => {
    const r = await solveBlocks([eq("r = secant(x^2 - 2, 1, 3)")]);
    expect(re(r)).toBeCloseTo(1.41421, 3); expect(im(r)).toBe(0);
  });
});

describe("ode4 with complex values", () => {
  it("y' = i·y, y(0) = 1 follows e^(ix)", async () => {
    const r = await solveBlocks([eq("t = linspace(0, 1, 11)"), eq("y0 = [1]"), eq("y = ode4(t, y0, [1i*y0])")]);
    expect(r.errors, r.errors.join(";")).toHaveLength(0);
    expect(re(r, "0-10")).toBeCloseTo(Math.cos(1), 5); expect(im(r, "0-10")).toBeCloseTo(Math.sin(1), 5);
  });
  it("a complex starting value: y' = -y, y(0) = 2i gives 2i·e^(-x)", async () => {
    const r = await solveBlocks([eq("t = linspace(0, 1, 11)"), eq("y0 = [2i]"), eq("y = ode4(t, y0, [-y0])")]);
    expect(r.errors, r.errors.join(";")).toHaveLength(0);
    expect(re(r, "0-10")).toBeCloseTo(0, 8); expect(im(r, "0-10")).toBeCloseTo(2 * Math.exp(-1), 5);
  });
  it("a real problem still gives the real answer", async () => {
    const r = await solveBlocks([eq("t = [0, 1, 2]"), eq("y0 = [0]"), eq("y = ode4(t, y0, [3])")]);
    expect(r.errors).toHaveLength(0); expect(re(r, "0-2")).toBeCloseTo(6, 9); expect(im(r, "0-2")).toBe(0);
  });
});

describe("derivative, derivativeun, integrate and newtoncotes with complex values", () => {
  it("derivative of y = (1+i)·x², spacing 1, is 2(1+i)·x", async () => {
    const r = await solveBlocks([eq("x = [0, 1, 2, 3, 4, 5]"), eq("y = (1+1i)*x^2"), eq("d = derivative(y, 1, 1, 1)")]);
    expect(r.errors, r.errors.join(";")).toHaveLength(0);
    // central differences at x = 1..4 are exact for a parabola: 2(1+i)x
    [1, 2, 3, 4].forEach((x, k) => { expect(re(r, `0-${k}`)).toBeCloseTo(2 * x, 9); expect(im(r, `0-${k}`)).toBeCloseTo(2 * x, 9); });
  });
  it("derivative with a complex spacing h = i divides by i: derivative of [0,1,4,9,16,25] with h = i", async () => {
    const r = await solveBlocks([eq("y = [0, 1, 4, 9, 16, 25]"), eq("d = derivative(y, 1i, 1, 1)")]);
    expect(r.errors, r.errors.join(";")).toHaveLength(0);
    // central difference at index 1 is (4 - 0)/(2) = 2 for h = 1; for h = i it is 2 / i = -2i
    expect(re(r, "0-0")).toBeCloseTo(0, 9); expect(im(r, "0-0")).toBeCloseTo(-2, 9);
  });
  it("integrate(x, i·x) over 0..1 = i/2", async () => {
    const r = await solveBlocks([eq("x = [0, 0.25, 0.5, 0.75, 1]"), eq("y = 1i*x"), eq("q = integrate(x, y)")]);
    expect(r.errors, r.errors.join(";")).toHaveLength(0);
    expect(re(r)).toBeCloseTo(0, 9); expect(im(r)).toBeCloseTo(0.5, 9);
  });
  it("integrate along a complex path: x = i·t, y = 1 gives the length i", async () => {
    const r = await solveBlocks([eq("x = [0, 0.25i, 0.5i, 0.75i, 1i]"), eq("y = [1, 1, 1, 1, 1]"), eq("q = integrate(x, y)")]);
    expect(r.errors, r.errors.join(";")).toHaveLength(0);
    expect(re(r)).toBeCloseTo(0, 9); expect(im(r)).toBeCloseTo(1, 9);
  });
  it("newtoncotes (Simpson, order 2) of i·x² over 0..1 = i/3", async () => {
    const r = await solveBlocks([eq("x = [0, 0.25, 0.5, 0.75, 1]"), eq("y = 1i*x^2"), eq("q = newtoncotes(x, y, 2)")]);
    expect(r.errors, r.errors.join(";")).toHaveLength(0);
    expect(re(r)).toBeCloseTo(0, 9); expect(im(r)).toBeCloseTo(1 / 3, 9);
  });
  it("derivativeun of complex data is the real derivative on each part", async () => {
    const r = await solveBlocks([eq("x = [0, 1, 2, 3, 4, 5]"), eq("y = (1+2i)*x^2"), eq("q = derivativeun(x, y, [2, 3])")]);
    expect(r.errors, r.errors.join(";")).toHaveLength(0);
    expect(re(r, "0-0")).toBeCloseTo(4, 9); expect(im(r, "0-0")).toBeCloseTo(8, 9);
    expect(re(r, "0-1")).toBeCloseTo(6, 9); expect(im(r, "0-1")).toBeCloseTo(12, 9);
  });
});

describe("ifelse with complex values", () => {
  it("a complex branch is returned with its imaginary part", async () => {
    const r = await solveBlocks([eq("y = ifelse(5, ==, 5, 3+4i, 1)")]);
    expect(r.errors, r.errors.join(";")).toHaveLength(0);
    expect(re(r)).toBe(3); expect(im(r)).toBe(4);
  });
  it("the false branch can be complex", async () => {
    const r = await solveBlocks([eq("y = ifelse(5, ==, 6, 1, 2-1i)")]);
    expect(r.errors).toHaveLength(0); expect(re(r)).toBe(2); expect(im(r)).toBe(-1);
  });
  it("== and != compare both parts", async () => {
    const a = await solveBlocks([eq("y = ifelse(1+2i, ==, 1+2i, 10, 20)")]);
    const b = await solveBlocks([eq("y = ifelse(1+2i, ==, 1+3i, 10, 20)")]);
    const c = await solveBlocks([eq("y = ifelse(1+2i, !=, 1+3i, 10, 20)")]);
    expect([re(a), re(b), re(c)]).toEqual([10, 20, 10]);
  });
  it("ordering a complex number is an error that says what to do", async () => {
    const r = await solveBlocks([eq("y = ifelse(1+2i, <, 3, 10, 20)")]);
    expect(r.errors.join(" ")).toMatch(/cannot be ordered/);
  });
  it("a real comparison with a real test still works when the branch is complex: abs(z) can be ordered", async () => {
    const r = await solveBlocks([eq("y = ifelse(abs(3+4i), >, 4, 1i, 2)")]);
    expect(r.errors, r.errors.join(";")).toHaveLength(0); expect(re(r)).toBe(0); expect(im(r)).toBe(1);
  });
});

describe("bisect, falsepos and incsearch with complex bounds", () => {
  for (const call of ["bisect(x^2 + 1, 0, 1i)", "falsepos(x^2 + 1, 0, 1i)", "incsearch(x^2 + 1, 0, 1i)"]) {
    it(`${call} explains that a real interval is needed`, async () => {
      const r = await solveBlocks([eq(`r = ${call}`)]);
      expect(r.errors.join(" ")).toMatch(/real interval/);
      expect(r.errors.join(" ")).toMatch(/secant/);
    });
  }
  it("bisect on a real interval where f is complex says so instead of dropping the imaginary part", async () => {
    const r = await solveBlocks([eq("r = bisect(x + 1i, -1, 1)")]);
    expect(r.errors.join(" ")).toMatch(/complex value/);
  });
});
