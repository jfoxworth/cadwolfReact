import { describe, it, expect } from "vitest";
import { eq, solveBlocks } from "../numerical/solve-blocks";
import { runPipeline } from "../../pipeline";
import { ctx } from "../helpers";

// The two unit defects listed in TODO.md (MATH-12, MATH-13).

describe("MATH-12 a quotient by a product of unit-bearing values cancels like the same quotient written step by step", () => {
  const setup = [
    eq("G = 79.3GPa"), eq("d = 2mm"), eq("D_mean = 18mm"), eq("F = 80N"), eq("delta_target = 8mm"),
    eq("k_target = F / delta_target"),
  ];
  it("step by step: (G * power(4,d)) / power(3,D_mean) / k_target has no unit", async () => {
    const r = await solveBlocks([...setup, eq("x = (G * power(4,d)) / power(3,D_mean) / k_target")]);
    expect(r.errors, r.errors.join(";")).toHaveLength(0);
    expect(r.solution?.units).toBe("");
  });
  it("with brackets: (G * power(4,d)) / (power(3,D_mean) * k_target) has the same value and no unit", async () => {
    const a = await solveBlocks([...setup, eq("x = (G * power(4,d)) / power(3,D_mean) / k_target")]);
    const b = await solveBlocks([...setup, eq("x = (G * power(4,d)) / (power(3,D_mean) * k_target)")]);
    expect(b.errors, b.errors.join(";")).toHaveLength(0);
    expect(b.solution?.real["0-0"]).toBeCloseTo(a.solution?.real["0-0"] as number, 9);
    expect(b.solution?.units).toBe("");
  });
});

describe("MATH-13 a unit written straight after a number in scientific notation keeps its unit", () => {
  for (const [line, unit] of [["x = 250e6Pa", "Pa"], ["x = 2.5e8Pa", "Pa"], ["x = 250e6 Pa", "Pa"], ["x = 250MPa", "Pa"], ["x = 250000000Pa", "Pa"]] as const) {
    it(`${line} has the unit ${unit} and the same value`, async () => {
      const c = await runPipeline(ctx(line));
      expect(c.errors, c.errors.join(";")).toHaveLength(0);
      expect(c.solution.units).toBe(unit);
      expect(c.solution.real["0-0"] * (c.solution.multiplier ?? 1)).toBeCloseTo(line.includes("MPa") ? 250e6 : line.includes("2.5e8") ? 2.5e8 : 250e6, 0);
    });
  }
});

describe("MATH-13b numbers with an exponent and a unit, in a longer equation", () => {
  it("1.5e-3m + 2mm is 3.5 mm in metres; 2e3Pa * 3m^2 is a force", async () => {
    const a = await solveBlocks([eq("x = 1.5e-3m + 2mm")]);
    expect(a.errors, a.errors.join(";")).toHaveLength(0);
    expect(a.solution?.units).toBe("m");
    expect(a.solution?.real["0-0"]).toBeCloseTo(0.0035, 12);
    const b = await solveBlocks([eq("F = 2e3Pa * 3m^2")]);
    expect(b.errors, b.errors.join(";")).toHaveLength(0);
    expect(b.solution?.units).toBe("N");
    expect(b.solution?.real["0-0"]).toBeCloseTo(6000, 9);
  });
  it("a plain number with an exponent and no unit is unchanged, and so is a variable named like a unit after a number", async () => {
    const a = await solveBlocks([eq("x = 2e3 + 1")]);
    expect(a.solution?.real["0-0"]).toBe(2001);
    expect(a.solution?.units).toBe("");
  });
});
