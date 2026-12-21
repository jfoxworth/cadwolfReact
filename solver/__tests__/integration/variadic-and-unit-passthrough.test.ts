/**
 * Standard rules for built-in functions, checked through the real pipeline:
 *
 * 1. Variadic aggregators (min, max, minu, maxu, mean, median, mode, range, sum) use ALL arguments.
 *    A vector or matrix argument is spread into its elements, so sum([1,2,3], 4, 5) is sum(1,2,3,4,5).
 * 2. ln, log and log10 work on every element and return a result of the same size.
 * 3. Functions carry the unit of their input through to the result (trace, csnorm, rsnorm and the
 *    aggregators included). Aggregator arguments must share one dimension.
 */

import { describe, it, expect } from "vitest";
import { runPipeline } from "../../pipeline";
import { ctx } from "../helpers";
import { solveDocument } from "../../worker/document-solver";
import type { OrderedBlock } from "../../types";

async function value(expr: string): Promise<number> {
  const r = await runPipeline(ctx(`x = ${expr}`));
  expect(r.errors, `${expr}: ${r.errors.join("; ")}`).toHaveLength(0);
  return r.solution.real["0-0"];
}

// ── 1. All arguments are used, and arrays are spread ──────────────────────────

// [function, expression with only scalars, same values as scalars + vector, same values with a matrix, expected]
const SPREAD: [string, string, string, string, number][] = [
  ["sum",    "sum(1, 2, 3, 4, 5)",       "sum([1,2,3], 4, 5)",       "sum([1,2;3,4], 5)",       15],
  ["min",    "min(7, 3, 9, 1, 5)",       "min([7,3,9], 1, 5)",       "min([7,3;9,1], 5)",       1],
  ["max",    "max(7, 3, 9, 1, 5)",       "max([7,3,9], 1, 5)",       "max([7,3;9,1], 5)",       9],
  ["minu",   "minu(7, 3, 9, 1, 5)",      "minu([7,3,9], 1, 5)",      "minu([7,3;9,1], 5)",      1],
  ["maxu",   "maxu(7, 3, 9, 1, 5)",      "maxu([7,3,9], 1, 5)",      "maxu([7,3;9,1], 5)",      9],
  ["mean",   "mean(1, 2, 3, 4, 10)",     "mean([1,2,3], 4, 10)",     "mean([1,2;3,4], 10)",     4],
  ["median", "median(5, 1, 3, 9, 7)",    "median([5,1,3], 9, 7)",    "median([5,1;3,9], 7)",    5],
  ["mode",   "mode(2, 4, 4, 6, 4)",      "mode([2,4,4], 6, 4)",      "mode([2,4;4,6], 4)",      4],
  ["range",  "range(7, 3, 9, 1, 5)",     "range([7,3,9], 1, 5)",     "range([7,3;9,1], 5)",     8],
];

describe.each(SPREAD)("%s — uses every argument and spreads arrays", (_name, scalars, withVector, withMatrix, expected) => {
  it("all scalars", async () => { expect(await value(scalars)).toBeCloseTo(expected, 9); });
  it("a vector argument is spread, like the same values as scalars", async () => { expect(await value(withVector)).toBeCloseTo(expected, 9); });
  it("a matrix argument is spread, like the same values as scalars", async () => { expect(await value(withMatrix)).toBeCloseTo(expected, 9); });
});

describe("aggregators — arguments in a different order, many arguments", () => {
  it("min and max do not just return the first argument", async () => {
    expect(await value("min(3, 1, 2)")).toBe(1);
    expect(await value("max(1, 3, 2)")).toBe(3);
    expect(await value("min(1, 65, 2, 75, 8, -1)")).toBe(-1);
    expect(await value("max(1, 65, 2, 75, 8, -1)")).toBe(75);
  });
  it("mean, sum, median, range use every argument", async () => {
    expect(await value("mean(1, 2, 6)")).toBeCloseTo(3, 9);
    expect(await value("sum(1, 2, 3)")).toBe(6);
    expect(await value("median(5, 1, 3)")).toBe(3);
    expect(await value("range(1, 9, 4)")).toBe(8);
  });
  it("a single vector argument still works", async () => {
    expect(await value("sum([1,2,3,4])")).toBe(10);
    expect(await value("max([1,9,3])")).toBe(9);
  });
});

// ── 2. ln, log, log10 return a result of the same size ────────────────────────

describe("ln, log, log10 — element-wise", () => {
  it("ln of a row vector", async () => {
    const r = await runPipeline(ctx("y = ln([1, 2.718281828459045, 7.38905609893065])"));
    expect(r.errors).toHaveLength(0);
    expect(r.solution.size).toBe("1x3");
    expect(r.solution.real["0-0"]).toBeCloseTo(0, 9);
    expect(r.solution.real["0-1"]).toBeCloseTo(1, 9);
    expect(r.solution.real["0-2"]).toBeCloseTo(2, 9);
  });
  it("log10 of a matrix keeps its shape", async () => {
    const r = await runPipeline(ctx("y = log10([1,10;100,1000])"));
    expect(r.errors).toHaveLength(0);
    expect(r.solution.size).toBe("2x2");
    expect([r.solution.real["0-0"], r.solution.real["0-1"], r.solution.real["1-0"], r.solution.real["1-1"]]).toEqual([0, 1, 2, 3]);
  });
  it("log(x, base) of a vector", async () => {
    const r = await runPipeline(ctx("y = log([1,2,4,8], 2)"));
    expect(r.errors).toHaveLength(0);
    expect(r.solution.size).toBe("1x4");
    expect([0, 1, 2, 3].map((i) => r.solution.real[`0-${i}`])).toEqual([0, 1, 2, 3]);
  });
  it("log(x) with no base is base 10", async () => {
    expect(await value("log(1000)")).toBeCloseTo(3, 9);
  });
  it("scalars still work", async () => {
    expect(await value("ln(1)")).toBe(0);
    expect(await value("log10(100)")).toBe(2);
    expect(await value("log(8, 2)")).toBeCloseTo(3, 9);
  });
});

// ── 3. Units pass through ─────────────────────────────────────────────────────

async function solveWithUnit(varVal: string, varUnit: string, expr: string) {
  const blocks: OrderedBlock[] = [
    { id: "vb", order: 1, type: "EQUATION", definition: { raw: `v = ${varVal}`, variableName: "v", unit: varUnit } },
    { id: "xb", order: 2, type: "EQUATION", definition: { raw: `x = ${expr}`, variableName: "x", unit: "" } },
  ];
  const r1 = await solveDocument(blocks, "vb", []);
  const r2 = await solveDocument(blocks, "xb", r1.resolvedMap);
  return r2.results.find((r) => r.blockId === "xb")!;
}

async function solveExpr(expr: string) {
  const blocks: OrderedBlock[] = [{ id: "xb", order: 1, type: "EQUATION", definition: { raw: `x = ${expr}`, variableName: "x", unit: "" } }];
  const r = await solveDocument(blocks, "xb", []);
  return r.results.find((x) => x.blockId === "xb")!;
}

// Every function that keeps the unit of its input, called on a vector (or square matrix) in metres.
const KEEPS_UNIT: [string, string, string, number][] = [
  // name, value of v, call, first element of the result (in metres)
  ["abs",     "[-3,1,-2]",  "abs(v)",     3],
  ["min",     "[3,1,2]",    "min(v)",     1],
  ["max",     "[3,1,2]",    "max(v)",     3],
  ["minu",    "[3,1,2]",    "minu(v)",    1],
  ["maxu",    "[3,1,2]",    "maxu(v)",    3],
  ["mean",    "[3,1,2]",    "mean(v)",    2],
  ["median",  "[3,1,2]",    "median(v)",  2],
  ["mode",    "[3,1,1]",    "mode(v)",    1],
  ["sum",     "[3,1,2]",    "sum(v)",     6],
  ["range",   "[3,1,2]",    "range(v)",   2],
  ["stdev",   "[2,4,4,4,5,5,7,9]", "stdev(v)", 2],
  ["cumsum",  "[3,1,2]",    "cumsum(v)",  3],
  ["cummax",  "[3,1,2]",    "cummax(v)",  3],
  ["cummin",  "[3,1,2]",    "cummin(v)",  3],
  ["sort",    "[3,1,2]",    "sort(v)",    1],
  ["diff",    "[1,4,9]",    "diff(v)",    3],
  ["trace",   "[1,2;3,4]",  "trace(v)",   5],
  ["csnorm",  "[1,2;3,4]",  "csnorm(v)",  6],
  ["rsnorm",  "[1,2;3,4]",  "rsnorm(v)",  7],
];

describe.each(KEEPS_UNIT)("%s — carries the unit of its input", (_name, vVal, call, first) => {
  it("result is in the same unit", async () => {
    const r = await solveWithUnit(vVal, "m", call);
    expect(r.errors).toHaveLength(0);
    expect(r.solution?.real["0-0"]).toBeCloseTo(first, 6);
    expect(r.solution?.units).toBe("m");
  });
  it("and converts other length units", async () => {
    const r = await solveWithUnit(`${vVal} ft`, "", call);
    expect(r.errors).toHaveLength(0);
    expect(r.solution?.real["0-0"]).toBeCloseTo(first * 0.3048, 6);
    expect(r.solution?.units).toBe("m");
  });
});

describe("trunc — carries the unit of its input", () => {
  it("trunc of a vector in metres stays in metres", async () => {
    const r = await solveWithUnit("[3.7,1.2,2]", "m", "trunc(v)");
    expect(r.errors).toHaveLength(0);
    expect(r.solution?.real["0-0"]).toBe(3);
    expect(r.solution?.units).toBe("m");
  });
});

describe("aggregators — several arguments with units", () => {
  it("sum(1 m, 4 ft, 24 in) adds them in one unit", async () => {
    const r = await solveExpr("sum(1 m, 4 ft, 24 in)");
    expect(r.errors).toHaveLength(0);
    expect(r.solution?.real["0-0"]).toBeCloseTo(1 + 4 * 0.3048 + 24 * 0.0254, 6);
    expect(r.solution?.units).toBe("m");
  });
  it("min and max compare after conversion", async () => {
    const lo = await solveExpr("min(10 ft, 5 m, 50 in)");
    expect(lo.errors).toHaveLength(0);
    expect(lo.solution?.real["0-0"]).toBeCloseTo(1.27, 6);
    expect(lo.solution?.units).toBe("m");
    const hi = await solveExpr("max(10 ft, 5 m, 50 in)");
    expect(hi.solution?.real["0-0"]).toBeCloseTo(5, 6);
  });
  it("mean of mixed length units", async () => {
    const r = await solveExpr("mean(1 in, 3 ft, 2 m)");
    expect(r.errors).toHaveLength(0);
    expect(r.solution?.real["0-0"]).toBeCloseTo((0.0254 + 0.9144 + 2) / 3, 6);
    expect(r.solution?.units).toBe("m");
  });
  it("a unitless argument takes the unit of the others", async () => {
    const r = await solveExpr("max(2 m, 0)");
    expect(r.errors).toHaveLength(0);
    expect(r.solution?.real["0-0"]).toBe(2);
    expect(r.solution?.units).toBe("m");
  });
  it("arguments of different dimensions are an error", async () => {
    const r = await solveExpr("sum(1 m, 2 s)");
    expect(r.errors.length).toBeGreaterThan(0);
    expect(r.errors.join(" ")).toMatch(/different units/);
  });
});

// ── 4. Complex values ─────────────────────────────────────────────────────────
// Functions that are linear (sum, mean, cumsum, diff, trace) add up the imaginary parts as
// well as the real parts. Matrix literals keep the imaginary part of their cells.

async function complexResult(expr: string) {
  const r = await runPipeline(ctx(`x = ${expr}`));
  expect(r.errors, `${expr}: ${r.errors.join("; ")}`).toHaveLength(0);
  return r.solution;
}

describe("matrix literals keep imaginary parts", () => {
  it("[1+2i, 3+4i] has real [1,3] and imaginary [2,4]", async () => {
    const s = await complexResult("[1+2i, 3+4i]");
    expect(s.size).toBe("1x2");
    expect([s.real["0-0"], s.real["0-1"]]).toEqual([1, 3]);
    expect([s.imag["0-0"], s.imag["0-1"]]).toEqual([2, 4]);
  });
  it("imag() of a complex vector is the vector of imaginary parts", async () => {
    const s = await complexResult("imag([1+2i, 3+4i])");
    expect(s.size).toBe("1x2");
    expect([s.real["0-0"], s.real["0-1"]]).toEqual([2, 4]);
  });
  it("a real matrix has no imaginary part", async () => {
    const s = await complexResult("[1, 2; 3, 4]");
    expect(Object.values(s.imag ?? {}).some((v) => v !== 0)).toBe(false);
  });
});

describe("sum and mean — imaginary parts", () => {
  it("sum(1+2i, 3+4i) = 4+6i", async () => {
    const s = await complexResult("sum(1+2i, 3+4i)");
    expect(s.real["0-0"]).toBe(4);
    expect(s.imag["0-0"]).toBe(6);
  });
  it("sum of a complex vector = 4+6i", async () => {
    const s = await complexResult("sum([1+2i, 3+4i])");
    expect(s.real["0-0"]).toBe(4);
    expect(s.imag["0-0"]).toBe(6);
  });
  it("a complex vector and a real scalar spread together: sum([1+2i, 3+4i], 5) = 9+6i", async () => {
    const s = await complexResult("sum([1+2i, 3+4i], 5)");
    expect(s.real["0-0"]).toBe(9);
    expect(s.imag["0-0"]).toBe(6);
  });
  it("mean([1+2i, 3+4i]) = 2+3i", async () => {
    const s = await complexResult("mean([1+2i, 3+4i])");
    expect(s.real["0-0"]).toBe(2);
    expect(s.imag["0-0"]).toBe(3);
  });
  it("mean divides by the number of elements, real ones included: mean(1+2i, 3+4i, 5) = 3+2i", async () => {
    const s = await complexResult("mean(1+2i, 3+4i, 5)");
    expect(s.real["0-0"]).toBe(3);
    expect(s.imag["0-0"]).toBe(2);
  });
  it("a purely real sum has no imaginary part", async () => {
    const s = await complexResult("sum([1,2,3], 4)");
    expect(s.real["0-0"]).toBe(10);
    expect(s.imag["0-0"] ?? 0).toBe(0);
  });
});

describe("cumsum, diff, trace — imaginary parts", () => {
  it("cumsum([1+2i, 3+4i, 5])", async () => {
    const s = await complexResult("cumsum([1+2i, 3+4i, 5])");
    expect([0, 1, 2].map((i) => s.real[`0-${i}`])).toEqual([1, 4, 9]);
    expect([0, 1, 2].map((i) => s.imag[`0-${i}`])).toEqual([2, 6, 6]);
  });
  it("diff([1+2i, 4+6i, 5])", async () => {
    const s = await complexResult("diff([1+2i, 4+6i, 5])");
    expect([0, 1].map((i) => s.real[`0-${i}`])).toEqual([3, 1]);
    expect([0, 1].map((i) => s.imag[`0-${i}`])).toEqual([4, -6]);
  });
  it("trace([1+2i, 0; 0, 3+4i]) = 4+6i", async () => {
    const s = await complexResult("trace([1+2i, 0; 0, 3+4i])");
    expect(s.real["0-0"]).toBe(4);
    expect(s.imag["0-0"]).toBe(6);
  });
});

describe("functions that need an order refuse complex numbers", () => {
  const CALLS = [
    "min([1+2i, 3])", "max(1+2i, 3)", "minu([1+2i, 3])", "maxu([1+2i, 3])",
    "median([1+2i, 3, 5])", "range([1+2i, 3])", "sort([3, 1+2i])",
    "cummax([1+2i, 3])", "cummin([1+2i, 3])", "minind([1+2i, 3])", "maxind([1+2i, 3])",
    "percentile([1+2i, 3, 5], 50)", "quantile([1+2i, 3, 5], 0.5)",
  ];
  for (const call of CALLS) {
    it(`${call} is an error`, async () => {
      const r = await runPipeline(ctx(`x = ${call}`));
      expect(r.errors.join(" ")).toMatch(/complex numbers cannot be ordered/);
    });
  }
  it("a real-valued vector still works", async () => {
    const s = await complexResult("max([1, 3, 2])");
    expect(s.real["0-0"]).toBe(3);
  });
  it("max(abs(z)) is the way to compare magnitudes", async () => {
    const s = await complexResult("max(abs([3+4i, 1]))");
    expect(s.real["0-0"]).toBeGreaterThan(0);
  });
});
