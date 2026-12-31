import { describe, it, expect } from "vitest";
import { solveDocument } from "../../worker/document-solver";
import { finishDocument, solutionOf, type PyBlockResult, type PySolution } from "../../python/display";
import type { OrderedBlock, SolveResult } from "../../types";

// The Python solver sends numbers, size and unit exponents; the page makes the unit text and the displayed equation,
// result and models from them. These tests make sure that gives exactly what the browser solver shows for the same
// equations: each document is solved by the browser solver, its numbers are handed over the way Python would send
// them, and the display made from that must be identical.

function doc(lines: string[], extra: Partial<OrderedBlock["definition"]>[] = []): OrderedBlock[] {
  return lines.map((raw, i) => ({ id: `b${i}`, order: i + 1, type: "EQUATION", definition: { raw, ...(extra[i] ?? {}) } }));
}

/** What Python would send for a block the browser solved: SI values, size, unit exponents. */
function siSolution(s: NonNullable<SolveResult["solution"]>): PySolution {
  const real: Record<string, number> = {};
  const imag: Record<string, number> = {};
  for (const [k, v] of Object.entries(s.real)) real[k] = v * s.multiplier;
  for (const [k, v] of Object.entries(s.imag ?? {})) if (v !== 0) imag[k] = v * s.multiplier;
  return { real, imag, size: s.size, base: [...s.baseUnits] };
}

function asPython(r: SolveResult): PyBlockResult {
  if (!r.solution) return { blockId: r.blockId, order: r.order, variableName: r.variableName, errors: r.errors, solution: null };
  return {
    blockId: r.blockId, order: r.order, variableName: r.variableName, errors: r.errors, solution: siSolution(r.solution),
    ...(r.outputs ? { outputs: r.outputs.map((o) => ({ blockId: o.blockId, order: o.order, variableName: o.variableName, error: o.error, solution: o.solution ? siSolution(o.solution as NonNullable<SolveResult["solution"]>) : null })) } : {}),
  };
}

const CASES: Record<string, string[]> = {
  "plain numbers": ["a = 2 + 3", "b = a * 4", "c = b / 3"],
  "length and speed": ["L = 5 m", "t = 2 s", "v = L / t", "a = v / t"],
  "force, pressure, energy, power": ["m = 5 kg", "g = 9.81 m / s^2", "F = m * g", "A = 2 m^2", "P = F / A", "d = 3 m", "E = F * d", "T = 2 s", "W = E / T"],
  "inches and feet": ["x = 0.002 in", "y = 3 ft", "z = x + y"],
  "small matrix": ["M = [1, 2; 3, 4]", "N = M * M", "v = [1, 2, 3] m"],
  "larger matrix shows only the size": ["M = ones(4, 4) * 2 m", "s = sum(M)"],
  "complex": ["z = 3 + 4i", "w = z * z", "q = sqrt(-4)"],
  "a result with a long fraction of units": ["h = 6.62607015e-34 J * s", "k = h / (2 m)", "r = k * 3 s"],
  "constants": ["x = pi * 2", "y = 3 * c"],
  "errors": ["a = 1 m + 2 s", "b = a + 1", "c = d + 1", "d = 3"],
  "not a number and infinity": ["a = 1 / 0.0", "b = ln(-1)"],
  "dimensionless angle": ["a = 90 deg", "b = sin(a)"],
  "a fit with its R squared": ["x = [0, 1, 2, 3]", "y = [1, 2.9, 5.1, 7] m", "[C, R] = polyfit(1, x, y)", "s = R * 2", "t = sum(C)"],
  "a fit with a name it gives no value for": ["x = [0, 1, 2, 3]", "y = [1, 2.9, 5.1, 7]", "[C, R, Z] = polyfit(1, x, y)"],
  "a histogram split into its rows": ["d = [1, 2, 2, 3, 3, 3, 4, 4, 5]", "[X, Y] = histogram(d, 4)", "s = sum(Y)"],
  "part of a matrix set": ["M = [1, 2; 3, 4]", "M[0][1] = 9", "N = M * 2"],
};

describe("the display made from Python's numbers", () => {
  for (const [name, lines] of Object.entries(CASES)) {
    it(`${name}: same as the browser solver`, async () => {
      const blocks = doc(lines);
      const { results } = await solveDocument(blocks, blocks[0].id, [], {}, [], new Map());
      const finished = await finishDocument(blocks, results.map(asPython), []);
      expect(finished.map((r) => r.blockId)).toEqual(results.map((r) => r.blockId));
      for (let i = 0; i < results.length; i++) {
        const want = results[i];
        const got = finished[i];
        expect(got.display, lines[i]).toEqual(want.display);
        expect(got.errors, lines[i]).toEqual(want.errors);
        expect(got.variableName).toBe(want.variableName);
        expect((got.outputs ?? []).map((o) => [o.blockId, o.variableName, o.solution?.size ?? null, o.solution?.units ?? null, o.error]), lines[i])
          .toEqual((want.outputs ?? []).map((o) => [o.blockId, o.variableName, o.solution?.size ?? null, o.solution?.units ?? null, o.error]));
        if (want.solution) {
          expect(got.solution?.units, lines[i]).toBe(want.solution.units);
          expect(got.solution?.size).toBe(want.solution.size);
        }
      }
    });
  }

  it("applies the block's display unit like the browser solver", async () => {
    const blocks = doc(["F = 5 kg * 9.81 m / s^2"], [{ displayOptions: { displayUnit: "lbf" } }]);
    const { results } = await solveDocument(blocks, blocks[0].id, [], {}, [], new Map());
    const finished = await finishDocument(blocks, results.map(asPython), []);
    expect(finished[0].display).toEqual(results[0].display);
    expect(finished[0].display.solution).toContain("lbf");
  });

  it("honours the document's energy unit", async () => {
    const blocks = doc(["E = 3 N * 2 m"]);
    for (const unit of ["auto", "J", "N*m"] as const) {
      const { results } = await solveDocument(blocks, blocks[0].id, [], {}, [], new Map(), unit);
      const finished = await finishDocument(blocks, results.map(asPython), [], unit);
      // the browser also knows the input was written as a force times a length, which Python's numbers do not say
      if (unit !== "auto") expect(finished[0].display).toEqual(results[0].display);
    }
  });

  it("turns the words for NaN and Infinity back into numbers", () => {
    const s = solutionOf({ real: { "0-0": "Infinity", "0-1": "-Infinity", "1-0": "NaN", "1-1": null }, size: "2x2", base: [0, 0, 0, 0, 0, 0, 0, 0] });
    expect(s.real["0-0"]).toBe(Infinity);
    expect(s.real["0-1"]).toBe(-Infinity);
    expect(Number.isNaN(s.real["1-0"])).toBe(true);
    expect(Number.isNaN(s.real["1-1"])).toBe(true);
  });

  it("keeps a large result as its first values and a summary, and shows its size", async () => {
    const py: PyBlockResult = {
      blockId: "b0", order: 1, variableName: "v", errors: [],
      solution: {
        real: null, size: "1x200000", base: [0, 0, 0, 1, 0, 0, 0, 0], large: true, cells: 200000,
        summary: { min: 0, max: 1, head: [0, 1, 2], sampleStep: 400, sample: [0, 0.5, 1], complex: false },
      },
    };
    const [r] = await finishDocument(doc(["v = linspace(0, 1, 200000) m"]), [py], []);
    expect(r.solution?.large).toMatchObject({ cells: 200000, min: 0, max: 1, sampleStep: 400 });
    expect(r.solution?.real).toEqual({ "0-0": 0, "0-1": 1, "0-2": 2 });
    expect(r.display.matrixSize).toBe("1x200000");
    expect(r.display.solution).toContain("[1x200000]");
    expect(r.display.solution).toContain("m");
  });

  it("gives an error block the same empty display as the browser solver", async () => {
    const blocks = doc(["a = 1 m + 2 s"]);
    const { results } = await solveDocument(blocks, blocks[0].id, [], {}, [], new Map());
    const [r] = await finishDocument(blocks, results.map(asPython), []);
    expect(r.solution).toBeNull();
    expect(r.display).toEqual(results[0].display);
  });
});
