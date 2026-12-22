import { describe, it, expect } from "vitest";
import { solveDocument } from "../../worker/document-solver";
import { displayUnitOptions, displayUnitFactor, unitToSiFactor } from "../../units/display-units";
import { resolveBaseArray } from "../../units/resolve-base-array";
import type { OrderedBlock } from "../../types";

// A display unit changes only the number and label shown for one equation. The stored value stays in SI.

const base = (u: string) => resolveBaseArray(u)!;
const blocks = (rows: { raw: string; displayUnit?: string }[]): OrderedBlock[] =>
  rows.map((r, i) => ({
    id: `b${i}`, order: i, type: "EQUATION",
    definition: { raw: r.raw, ...(r.displayUnit ? { displayOptions: { displayUnit: r.displayUnit } } : {}) },
  })) as OrderedBlock[];

describe("displayUnitOptions", () => {
  it("offers only units of the same quantity", () => {
    const force = displayUnitOptions(base("N"));
    expect(force).toEqual(expect.arrayContaining(["N", "kN", "lbf", "kip"]));
    expect(force).not.toContain("m");
    expect(force).not.toContain("Pa");
    const time = displayUnitOptions(base("s"));
    expect(time).toEqual(expect.arrayContaining(["s", "minute", "hour", "days"]));
    expect(time).not.toContain("N");
    expect(displayUnitOptions(base("Pa"))).toEqual(expect.arrayContaining(["Pa", "kPa", "MPa", "psi", "ksi"]));
    expect(displayUnitOptions(base("m/s"))).toEqual(expect.arrayContaining(["m/s", "ft/s", "mph"]));
    expect(displayUnitOptions(base("m^3/s"))).toEqual(expect.arrayContaining(["m^3/s", "ft^3/s"]));
  });
  it("offers nothing for a plain number, and nothing for temperature", () => {
    expect(displayUnitOptions([0, 0, 0, 0, 0, 0, 0, 0])).toEqual([]);
    expect(displayUnitOptions(undefined)).toEqual([]);
    expect(displayUnitOptions(base("K"))).toEqual([]);
  });
  it("every option converts by a plain factor", () => {
    for (const u of ["lbf", "kip", "minute", "hour", "psi", "ft^3/minute", "ft*lbf", "mph", "deg", "slug/ft^3"]) {
      expect(unitToSiFactor(u), u).toBeGreaterThan(0);
    }
    expect(unitToSiFactor("ft")).toBeCloseTo(0.3048, 10);
    expect(unitToSiFactor("hour")).toBe(3600);
    expect(unitToSiFactor("C")).toBeNull();
  });
  it("a unit of other dimensions is refused", () => {
    expect(displayUnitFactor(base("N"), "lbf")).toBeCloseTo(4.44822, 5);
    expect(displayUnitFactor(base("N"), "m")).toBeNull();
    expect(displayUnitFactor(base("N"), undefined)).toBeNull();
  });
});

describe("a display unit in an equation", () => {
  it("shows the force in lbf and keeps the value in SI", async () => {
    const out = await solveDocument(blocks([{ raw: "F = 10000 N", displayUnit: "lbf" }, { raw: "G = F*2" }]), "b0", []);
    const r = out.results[0];
    expect(r.errors).toHaveLength(0);
    expect(r.display.solution).toContain("lbf");
    expect(r.display.solution).toMatch(/^2248\.0/);       // 10000 N = 2248.09 lbf
    expect(r.solution!.real["0-0"]).toBeCloseTo(10000, 6); // unchanged
    expect(r.solution!.units).toBe("N");
    expect(out.results[1].solution!.real["0-0"]).toBeCloseTo(20000, 6); // later blocks see SI
    expect(out.results[1].display.solution).toContain("N");
  });
  it("shows a time in minutes and hours", async () => {
    const m = await solveDocument(blocks([{ raw: "t = 7200 s", displayUnit: "minute" }]), "b0", []);
    expect(m.results[0].display.solution).toMatch(/^120/);
    expect(m.results[0].display.solution).toContain("minute");
    const h = await solveDocument(blocks([{ raw: "t = 7200 s", displayUnit: "hour" }]), "b0", []);
    expect(h.results[0].display.solution).toMatch(/^2/);
  });
  it("works for a result worked out from other quantities", async () => {
    const out = await solveDocument(blocks([{ raw: "mass = 2 kg" }, { raw: "acc = 3 m/s^2" }, { raw: "F = mass*acc", displayUnit: "lbf" }]), "b0", []);
    expect(out.results[2].display.solution).toMatch(/^1\.3488/); // 6 N = 1.3488 lbf
  });
  it("converts every number of a vector", async () => {
    const out = await solveDocument(blocks([{ raw: "L = [1, 2, 3] m", displayUnit: "ft" }]), "b0", []);
    const s = out.results[0].display.solution;
    expect(s).toContain("3.28084");
    expect(s).toContain("9.84252");
    expect(s).toContain("ft");
    expect(out.results[0].solution!.real["0-1"]).toBeCloseTo(2, 10);
  });
  it("ignores a display unit of other dimensions instead of showing a wrong number", async () => {
    const out = await solveDocument(blocks([{ raw: "F = 10 N", displayUnit: "m" }]), "b0", []);
    expect(out.results[0].errors).toHaveLength(0);
    expect(out.results[0].display.solution).toMatch(/^10\b/);
    expect(out.results[0].display.solution).toContain("N");
    expect(out.results[0].display.solution).not.toContain("m\\");
  });
  it("leaves a plain number alone", async () => {
    const out = await solveDocument(blocks([{ raw: "x = 5", displayUnit: "m" }]), "b0", []);
    expect(out.results[0].display.solution).toBe("5");
  });
});
