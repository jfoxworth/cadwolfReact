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
