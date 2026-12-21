import { describe, it, expect } from "vitest";
import { solveDocument } from "../../worker/document-solver";
import type { OrderedBlock, ResolvedEquation } from "../../types";

// Solve a list of equations in order, like a document, and return the resolved variables by name.
async function solveAll(lines: string[]) {
  const blocks: OrderedBlock[] = lines.map((raw, i) => ({
    id: `b${i}`, order: i, type: "EQUATION", definition: { raw },
  })) as OrderedBlock[];
  let map: ResolvedEquation[] = [];
  const errors: string[] = [];
  for (const b of blocks) {
    const out = await solveDocument(blocks, b.id, map);
    map = out.resolvedMap;
    for (const r of out.results) if (r.blockId === b.id) errors.push(...r.errors);
  }
  const get = (name: string) => map.find((r) => r.variableName.toLowerCase() === name.toLowerCase())?.solution ?? null;
  return { get, errors, map };
}

describe("power is element-wise in both arguments", () => {
  it("vector base: power(2, x) squares every element", async () => {
    const { get, errors } = await solveAll(["x=[1,2,3]", "y=power(2, x)"]);
    expect(errors).toHaveLength(0);
    expect([0, 1, 2].map((i) => get("y")!.real[`0-${i}`])).toEqual([1, 4, 9]);
  });
  it("vector exponent: power(x, 2) raises 2 to every element", async () => {
    const { get, errors } = await solveAll(["x=[1,2,3]", "y=power(x, 2)"]);
    expect(errors).toHaveLength(0);
    expect(get("y")!.size).toBe("1x3");
    expect([0, 1, 2].map((i) => get("y")!.real[`0-${i}`])).toEqual([2, 4, 8]);
  });
  it("e raised to a computed vector: power(3*x, e)", async () => {
    const { get, errors } = await solveAll(["x=[0,1]", "y=5*power(3*x, e)"]);
    expect(errors).toHaveLength(0);
    expect(get("y")!.real["0-0"]).toBeCloseTo(5, 6);
    expect(get("y")!.real["0-1"]).toBeCloseTo(5 * Math.exp(3), 2);
  });
  it("two vectors of the same size are paired", async () => {
    const { get, errors } = await solveAll(["a=[1,2,3]", "b=[2,3,4]", "y=power(a, b)"]);
    expect(errors).toHaveLength(0);
    expect([0, 1, 2].map((i) => get("y")!.real[`0-${i}`])).toEqual([2, 9, 64]);
  });
  it("two vectors of different sizes are an error", async () => {
    const { errors } = await solveAll(["a=[1,2,3]", "b=[2,3]", "y=power(a, b)"]);
    expect(errors.join(" ")).toMatch(/same size/);
  });
});

describe("[C, R] = fit(...) returns the coefficients and R²", () => {
  it("polyfit of exact line gives R² = 1", async () => {
    const { get, errors } = await solveAll(["x=[0:1:10]", "y=3*x+5", "[C, R]=polyfit(1, x, y)"]);
    expect(errors).toHaveLength(0);
    expect(get("C")!.real["0-0"]).toBeCloseTo(5, 6);
    expect(get("C")!.real["1-0"]).toBeCloseTo(3, 6);
    expect(get("R")!.real["0-0"]).toBeCloseTo(1, 9);
  });
  it("polyfit of noisy data gives R² between 0 and 1, matching the formula", async () => {
    const { get, errors } = await solveAll(["x=[0,1,2,3,4]", "y=[1,3,2,5,4]", "[C, R]=polyfit(1, x, y)"]);
    expect(errors).toHaveLength(0);
    // Sxy = 8, Sxx = 10, Syy = 10: slope 0.8, intercept 3 − 0.8·2 = 1.4, r² = 8²/(10·10) = 0.64
    expect(get("C")!.real["0-0"]).toBeCloseTo(1.4, 6);
    expect(get("C")!.real["1-0"]).toBeCloseTo(0.8, 6);
    expect(get("R")!.real["0-0"]).toBeCloseTo(0.64, 6);
  });
  it("a single name still gets the coefficients only", async () => {
    const { get, errors } = await solveAll(["x=[0:1:10]", "y=3*x+5", "C=polyfit(1, x, y)"]);
    expect(errors).toHaveLength(0);
    expect(get("C")!.size).toBe("2x1");
  });
  it("logfit, expfit and powerfit give R² = 1 on data that follows their model", async () => {
    const r = await solveAll([
      "x=[1,2,3,4,5,6]",
      "yl=2+3*ln(x)", "[Cl, Rl]=logfit(x, yl)",
      "ye=2*exp(0.5*x)", "[Ce, Re]=expfit(x, ye)",
      "yp=2*power(1.5, x)", "[Cp, Rp]=powerfit(x, yp)",
    ]);
    expect(r.errors).toHaveLength(0);
    expect(r.get("Rl")!.real["0-0"]).toBeCloseTo(1, 6);
    expect(r.get("Re")!.real["0-0"]).toBeCloseTo(1, 6);
    expect(r.get("Rp")!.real["0-0"]).toBeCloseTo(1, 6);
  });
  it("asking for two values from a function that returns one is an error", async () => {
    const { errors } = await solveAll(["x=[1,2,3]", "[A, B]=sum(x)"]);
    expect(errors.join(" ")).toMatch(/does not return 2 values|A: |B: /);
  });
});

describe("[a, b] = fn(...) splits a result that has one row per name", () => {
  it("[xdata, ydata] = histogram(...) gives bin centers and densities as two vectors", async () => {
    const { get, errors } = await solveAll(["d=[1,1,2,2,2,3]", "bins=[0.5,1.5,2.5,3.5]", "[xdata, ydata]=histogram(d, bins)"]);
    expect(errors, errors.join("; ")).toHaveLength(0);
    expect(get("xdata")!.size).toBe("1x3");
    expect([0, 1, 2].map((i) => get("xdata")!.real[`0-${i}`])).toEqual([1, 2, 3]);
    expect(get("ydata")!.size).toBe("1x3");
    expect(get("ydata")!.real["0-1"]).toBeGreaterThan(get("ydata")!.real["0-0"]);
  });
});
