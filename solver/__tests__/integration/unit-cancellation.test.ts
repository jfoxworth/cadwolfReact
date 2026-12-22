import { describe, it, expect } from "vitest";
import { eq, solveBlocks } from "../numerical/solve-blocks";

// Dividing by a like unit leaves a plain number, so it can be added to or subtracted from one.
// `1 + 5 m/(2 m)` used to fail with "mix of dimensioned and dimensionless": the static check in step 16 summed the unit
// exponents of the term, got all zeros, and counted it as a dimensioned term.

const value = (r: any) => r.solution?.real["0-0"] as number;

describe("a quotient of like units is dimensionless", () => {
  it("1 + 5 m/(2 m) = 3.5", async () => {
    const r = await solveBlocks([eq("a = 1 + 5 m/(2 m)")]);
    expect(r.errors, r.errors.join(";")).toHaveLength(0);
    expect(value(r)).toBeCloseTo(3.5, 12);
  });
  it("works with variables: 1 + eps/(3.7*D) with eps in mm and D in m (the Colebrook roughness term)", async () => {
    const r = await solveBlocks([eq("eps = 0.045 mm"), eq("D = 0.1 m"), eq("a = 1 + eps/(3.7*D)")]);
    expect(r.errors, r.errors.join(";")).toHaveLength(0);
    expect(value(r)).toBeCloseTo(1 + 0.000045 / 0.37, 12);
  });
  it("subtracts a Reynolds number built from units: Re - rho*V*D/mu", async () => {
    const r = await solveBlocks([
      eq("rho = 1000 kg/m^3"), eq("V = 1 m/s"), eq("D = 0.1 m"), eq("mu = 0.001 Pa*s"), eq("Re = 100000"),
      eq("d = Re - rho*V*D/mu"),
    ]);
    expect(r.errors, r.errors.join(";")).toHaveLength(0);
    expect(Math.abs(value(r))).toBeLessThan(1e-6);
  });
  it("a ratio of different units that is not dimensionless still cannot be added to a number", async () => {
    for (const line of ["a = 1 + 5 m/(2 s)", "a = 1 + 2 m"]) {
      const r = await solveBlocks([eq(line)]);
      expect(r.errors.join(";"), line).toMatch(/different units/);
    }
  });
  it("incompatible units are still an error", async () => {
    const r = await solveBlocks([eq("x = 1 m"), eq("a = x + 3 s")]);
    expect(r.errors.join(";")).toMatch(/incompatible units/);
  });
});

// A sum inside brackets, such as (x + v*t), used to fail with "incompatible units" when it was a term of a larger sum.
// The static check in step 16 multiplied the pieces of the inner sum together (a length times a time) instead of
// treating them as alternatives. Terms that hold a sum in brackets are now left to step 26, which evaluates them.
describe("a sum in brackets inside a larger sum", () => {
  it("(x + 2 m/s*t) - (9 m)", async () => {
    const r = await solveBlocks([eq("x = 5 m"), eq("t = 2 s"), eq("y = (x+2 m/s*t)-(9 m)")]);
    expect(r.errors, r.errors.join(";")).toHaveLength(0);
    expect(value(r)).toBeCloseTo(0, 12);
    expect(r.solution?.units).toBe("m");
  });
  it("(a + v*t) - a, with a variable speed", async () => {
    const r = await solveBlocks([eq("a = 3 m"), eq("t = 2 s"), eq("v = 4 m/s"), eq("G = (a + v*t) - a")]);
    expect(r.errors, r.errors.join(";")).toHaveLength(0);
    expect(value(r)).toBeCloseTo(8, 12);
  });
  it("rho*(-Q*V + Q*V) - F: a momentum balance written on one line", async () => {
    const r = await solveBlocks([
      eq("rho = 2 kg/m^3"), eq("Q = 3 m^3/s"), eq("V = 4 m/s"), eq("F = 5 N"),
      eq("G = rho*(Q*V - Q*V/2) - F"),
    ]);
    expect(r.errors, r.errors.join(";")).toHaveLength(0);
    expect(value(r)).toBeCloseTo(2 * (12 - 6) - 5, 10);
  });
  it("real mismatches are still errors", async () => {
    for (const line of ["G = (a + v*t) - 3 s", "G = (a + t) - a", "G = (a + 1 s)*2", "G = (a + v*t) + 3"]) {
      const r = await solveBlocks([eq("a = 3 m"), eq("t = 2 s"), eq("v = 4 m/s"), eq(line)]);
      expect(r.errors.join(";"), line).toMatch(/units/);
    }
  });
});
