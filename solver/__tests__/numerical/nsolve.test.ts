import { describe, it, expect } from "vitest";
import { solveDocument } from "../../worker/document-solver";
import type { OrderedBlock, ResolvedEquation } from "../../types";

// nsolve(eq1, ..., eqn, x1, guess1, ..., xn, guess_n): coupled nonlinear equations, like Given/Find in Mathcad.

async function doc(lines: string[]) {
  const blocks: OrderedBlock[] = lines.map((raw, i) => ({ id: `b${i}`, order: i, type: "EQUATION", definition: { raw } })) as OrderedBlock[];
  let map: ResolvedEquation[] = [];
  const errors: string[] = [];
  for (const b of blocks) {
    const out = await solveDocument(blocks, b.id, map);
    map = out.resolvedMap;
    for (const r of out.results) if (r.blockId === b.id) errors.push(...r.errors);
  }
  const get = (name: string) => map.find((r) => r.variableName.toLowerCase() === name.toLowerCase())?.solution ?? null;
  const re = (name: string) => get(name)?.real["0-0"] as number;
  const im = (name: string) => (get(name)?.imag?.["0-0"] ?? 0) as number;
  return { get, re, im, errors };
}

describe("nsolve", () => {
  it("solves x^2 + y^2 = 5, x*y = 2 and reaches the root nearest the guess", async () => {
    const d = await doc(["[x, y] = nsolve(x^2 + y^2 == 5, x*y == 2, x, 0.9, y, 2.1)"]);
    expect(d.errors, d.errors.join(";")).toHaveLength(0);
    expect(d.re("x")).toBeCloseTo(1, 8); expect(d.re("y")).toBeCloseTo(2, 8);
    const e = await doc(["[x, y] = nsolve(x^2 + y^2 == 5, x*y == 2, x, 2.2, y, 0.8)"]);
    expect(e.re("x")).toBeCloseTo(2, 8); expect(e.re("y")).toBeCloseTo(1, 8);
  });

  it("accepts equations written as expressions that equal zero", async () => {
    const d = await doc(["[x, y] = nsolve(x + y - 3, x - y - 1, x, 0, y, 0)"]);
    expect(d.errors, d.errors.join(";")).toHaveLength(0);
    expect(d.re("x")).toBeCloseTo(2, 9); expect(d.re("y")).toBeCloseTo(1, 9);
  });

  it("works with one equation and one unknown", async () => {
    const d = await doc(["x = nsolve(x^3 == 27, x, 2)"]);
    expect(d.errors, d.errors.join(";")).toHaveLength(0);
    expect(d.re("x")).toBeCloseTo(3, 8);
  });

  it("works with three unknowns", async () => {
    const d = await doc(["[a, b, c] = nsolve(a + b + c == 6, a*b == 2, c^2 == 9, a, 0.5, b, 2, c, 2)"]);
    expect(d.errors, d.errors.join(";")).toHaveLength(0);
    expect(d.re("c")).toBeCloseTo(3, 8);
    expect(d.re("a") + d.re("b")).toBeCloseTo(3, 8); expect(d.re("a") * d.re("b")).toBeCloseTo(2, 8);
  });

  it("uses values and variables defined earlier in the document", async () => {
    const d = await doc(["k = 4", "[x, y] = nsolve(x + y == k, x*y == 3, x, 0.5, y, 3)"]);
    expect(d.errors, d.errors.join(";")).toHaveLength(0);
    expect(d.re("x") + d.re("y")).toBeCloseTo(4, 8); expect(d.re("x") * d.re("y")).toBeCloseTo(3, 8);
  });

  describe("units", () => {
    it("gives each unknown its own unit: x = 3 m/s * t and x + 2 m/s * t = 9 m", async () => {
      const d = await doc(["[x, t] = nsolve(x == 3 m/s * t, x + 2 m/s * t == 9 m, x, 1 m, t, 1 s)"]);
      expect(d.errors, d.errors.join(";")).toHaveLength(0);
      expect(d.re("x")).toBeCloseTo(5.4, 8); expect(d.get("x")!.baseUnits).toEqual([0, 0, 0, 1, 0, 0, 0, 0]);
      expect(d.re("t")).toBeCloseTo(1.8, 8); expect(d.get("t")!.baseUnits).toEqual([0, 0, 1, 0, 0, 0, 0, 0]);
    });

    it("converts a guess given in another unit of the same quantity", async () => {
      const d = await doc(["[x, t] = nsolve(x == 3 m/s * t, x + 2 m/s * t == 9 m, x, 10 ft, t, 1 s)"]);
      expect(d.errors, d.errors.join(";")).toHaveLength(0);
      expect(d.re("x")).toBeCloseTo(5.4, 8);
    });

    it("an equation whose terms have different quantities is an error", async () => {
      const d = await doc(["[x, t] = nsolve(x == 3 m/s * t + 1 s, x + t == 9 m, x, 1 m, t, 1 s)"]);
      expect(d.errors.length).toBeGreaterThan(0);
    });
  });

  describe("pipe flow with units (the coupled example from the Mathcad community)", () => {
    // Unknowns D, V, Re, f. Energy: dP = f (L/D) rho V^2 / 2. Flow: Q = V pi D^2 / 4. Re = rho V D / mu.
    // Colebrook for a smooth pipe: 1/sqrt(f) = -2 log10(2.51/(Re sqrt(f))). (With roughness, eps/(3.7 D) is a ratio of
    // lengths added to a plain number, which the solver currently rejects: `1 + 5 m/(2 m)` is an error.)
    it("solves all four at once and every equation holds at the answer", async () => {
      const d = await doc([
        "rho = 1000 kg/m^3", "mu = 0.001 Pa*s", "L = 100 m", "dP = 100 kPa", "Q = 0.01 m^3/s",
        "[D, V, Re, f] = nsolve(dP == f*(L/D)*rho*V^2/2, Q == V*pi*D^2/4, Re*mu == rho*V*D, 1/sqrt(f) == -2*log10(2.51/(Re*sqrt(f))), D, 0.1 m, V, 1 m/s, Re, 100000, f, 0.02)",
      ]);
      expect(d.errors, d.errors.join(";")).toHaveLength(0);
      const D = d.re("D"), V = d.re("V"), Re = d.re("Re"), f = d.re("f");
      expect(d.get("D")!.baseUnits).toEqual([0, 0, 0, 1, 0, 0, 0, 0]);
      expect(d.get("V")!.baseUnits).toEqual([0, 0, -1, 1, 0, 0, 0, 0]);
      expect(d.get("Re")!.baseUnits).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
      expect(V * Math.PI * D * D / 4).toBeCloseTo(0.01, 9);
      expect(Re).toBeCloseTo(1000 * V * D / 0.001, 4);
      expect(f * (100 / D) * 1000 * V * V / 2).toBeCloseTo(100000, 3);
      expect(1 / Math.sqrt(f)).toBeCloseTo(-2 * Math.log10(2.51 / (Re * Math.sqrt(f))), 8);
    }, 30000); // about 0.1 s alone; the default 5 s is too short when the whole suite runs in parallel
  });

  describe("pipe flow with a rough pipe", () => {
    // The full Colebrook equation with the roughness term eps/(3.7 D). Plain Newton steps overshoot from these guesses;
    // the Levenberg-Marquardt fallback finds the way.
    it("solves D, V, Re and f and every equation holds at the answer", async () => {
      const d = await doc([
        "rho = 998 kg/m^3", "mu = 0.001 Pa*s", "L = 150 m", "dP = 250 kPa", "Q = 0.02 m^3/s", "eps = 0.046 mm",
        "[D, V, Re, f] = nsolve(dP == f*(L/D)*rho*V^2/2, Q == V*pi*D^2/4, Re == rho*V*D/mu, 1/sqrt(f) == -2*log10(eps/(3.7*D) + 2.51/(Re*sqrt(f))), D, 0.1 m, V, 1 m/s, Re, 100000, f, 0.02)",
      ]);
      expect(d.errors, d.errors.join(";")).toHaveLength(0);
      const D = d.re("D"), V = d.re("V"), Re = d.re("Re"), f = d.re("f");
      expect(D).toBeCloseTo(0.0815, 4); expect(V).toBeCloseTo(3.834, 3); expect(Re).toBeCloseTo(311835, -1); expect(f).toBeCloseTo(0.018518, 5);
      expect(V * Math.PI * D * D / 4).toBeCloseTo(0.02, 10);
      expect(f * (150 / D) * 998 * V * V / 2).toBeCloseTo(250000, 4);
      expect(1 / Math.sqrt(f)).toBeCloseTo(-2 * Math.log10(0.000046 / (3.7 * D) + 2.51 / (Re * Math.sqrt(f))), 8);
    }, 30000);
  });

  describe("complex values", () => {
    it("solves a complex linear system: a + b = 4i, a - b = 2", async () => {
      const d = await doc(["[a, b] = nsolve(a + b == 4i, a - b == 2, a, 0, b, 0)"]);
      expect(d.errors, d.errors.join(";")).toHaveLength(0);
      expect(d.re("a")).toBeCloseTo(1, 8); expect(d.im("a")).toBeCloseTo(2, 8);
      expect(d.re("b")).toBeCloseTo(-1, 8); expect(d.im("b")).toBeCloseTo(2, 8);
    });
    it("finds the complex root of x^2 = -4 from a complex guess", async () => {
      const d = await doc(["x = nsolve(x^2 == -4, x, 1+1i)"]);
      expect(d.errors, d.errors.join(";")).toHaveLength(0);
      expect(d.re("x")).toBeCloseTo(0, 8); expect(Math.abs(d.im("x"))).toBeCloseTo(2, 8);
    });
    it("a real problem gives a real answer", async () => {
      const d = await doc(["[x, y] = nsolve(x + y == 3, x*y == 2, x, 0.5, y, 2.5)"]);
      expect(d.im("x")).toBe(0); expect(d.im("y")).toBe(0);
    });
  });

  describe("errors", () => {
    it("has no real solution: x^2 = -1 from a real guess", async () => {
      const d = await doc(["x = nsolve(x^2 == -1, x, 1)"]);
      expect(d.errors.join(";")).toMatch(/nsolve/);
    });
    it("equations that do not determine the unknowns (singular)", async () => {
      const d = await doc(["[x, y] = nsolve(x + y == 1, 2*x + 2*y == 2, x, 0, y, 0)"]);
      expect(d.errors.join(";")).toMatch(/nsolve/);
    });
    it("the wrong number of arguments explains the form", async () => {
      const d = await doc(["[x, y] = nsolve(x + y == 1, x, 0, y, 0)"]);
      expect(d.errors.join(";")).toMatch(/n equations, then each/);
    });
    it("an unknown listed twice", async () => {
      const d = await doc(["[x, y] = nsolve(x + y == 1, x - y == 0, x, 0, x, 0)"]);
      expect(d.errors.join(";")).toMatch(/listed twice/);
    });
    it("an unknown that is not a name", async () => {
      const d = await doc(["x = nsolve(x == 1, 2, 0)"]);
      expect(d.errors.join(";")).toMatch(/not a variable name/);
    });
  });
});
