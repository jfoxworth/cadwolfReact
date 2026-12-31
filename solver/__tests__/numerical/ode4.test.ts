import { describe, it, expect } from "vitest";
import { eq, solveBlocks } from "./solve-blocks";

describe("ode4 with units", () => {
  it("integrates a plain-number derivative", async () => {
    const r = await solveBlocks([eq("t = [0, 1, 2]"), eq("y0 = [0]"), eq("y = ode4(t, y0, [3])")]);
    expect(r.errors).toHaveLength(0);
    expect(r.solution?.real["0-2"]).toBeCloseTo(6, 6);
  });

  it("gives y the unit of y0 and uses the unit of x", async () => {
    const r = await solveBlocks([
      eq("t = [0, 1, 2]", "s"),
      eq("y0 = [0]", "m"),
      eq("v = 2", "m/s"),
      eq("y = ode4(t, y0, [v])"),
    ]);
    expect(r.errors).toHaveLength(0);
    expect(r.solution?.real["0-2"]).toBeCloseTo(4, 6);
    expect(r.solution?.units).toBe("m");
  });

  it("reports a unit error in the derivative instead of returning a wrong answer", async () => {
    const r = await solveBlocks([
      eq("t = [0, 1, 2]", "s"),
      eq("y0 = [0]", "m"),
      eq("v = 2", "m/s"),
      eq("y = ode4(t, y0, [v + x])"),
    ]);
    expect(r.errors.length).toBeGreaterThan(0);
  });
});

describe("ode4 with starting values that have different units", () => {
  // A matrix holds one unit, so [0m, 0m/s] is read one entry at a time: y0 is a length and y1 a speed.
  it("checks each state against its own unit and returns plain SI numbers", async () => {
    const withUnits = await solveBlocks([
      eq("mass = 68.1 kg"), eq("Cd = 0.25 kg/m"),
      eq("J = ode4([0:0.5:2], [0m, 0m/s], [y1, grav - Cd/mass*power(2, y1)])"),
    ]);
    expect(withUnits.errors).toHaveLength(0);
    expect(withUnits.solution?.size).toBe("2x5");
    expect(withUnits.solution?.units).toBe("");
    const plain = await solveBlocks([
      eq("J = ode4([0:0.5:2], [0, 0], [y1, 9.81 - 0.25/68.1*power(2, y1)])"),
    ]);
    for (const key of ["0-4", "1-4"]) {
      expect(withUnits.solution?.real[key]).toBeCloseTo(plain.solution!.real[key], 6);
    }
  });

  it("reads each starting value in its own unit", async () => {
    const r = await solveBlocks([eq("J = ode4([0, 1], [1 km, 0 m/s], [y1, 0 m/s^2])")]);
    expect(r.errors).toHaveLength(0);
    expect(r.solution?.real["0-0"]).toBeCloseTo(1000, 6);
  });

  it("reports a derivative that mixes the units of two states", async () => {
    const r = await solveBlocks([eq("J = ode4([0:0.5:2], [0m, 0m/s], [y1, y1 + y0])")]);
    expect(r.errors.length).toBeGreaterThan(0);
  });
});
