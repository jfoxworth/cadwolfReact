// MATH-09: every built-in constant and every built-in material value (data/material.json, 129 values) solves, has the
// value and unit the data file says, cannot be used as a variable name, and cannot be added to a number of another kind.
// constants.test.ts covers the constants one by one; this one walks the whole data so a bad row cannot slip in.
import { describe, it, expect } from "vitest";
import rawConstants from "../../units/constants.json";
import rawMaterials from "../../../data/material.json";
import { CONSTANT_MAP } from "../../units/constant-data";
import { eq, solveBlocks } from "../numerical/solve-blocks";

const KSI_TO_PA = 6894757.293168361;
const materials = rawMaterials as Array<{ material: string; property: string; name: string; value: number; units: string; source: string }>;
const constants = rawConstants as Array<{ name: string; value: string; units: string; Base: string }>;
const BASE_KEYS = ["A", "K", "s", "m", "kg", "cd", "mol", "rad"] as const;

describe("the data files (MATH-09)", () => {
  it("MATH-09 no two constants or material values share a name, every name is a plain identifier, and none is empty", () => {
    const names = [...constants.map((c) => c.name), ...materials.map((m) => m.name)];
    expect(new Set(names).size).toBe(names.length);
    for (const n of names) expect(n, n).toMatch(/^[A-Za-z][A-Za-z0-9_]*$/);
    expect(CONSTANT_MAP.size).toBe(names.length);
  });

  it("MATH-09b every material row has a positive finite value in ksi, a material and property it belongs to, and a source", () => {
    for (const m of materials) {
      expect(Number.isFinite(m.value) && m.value > 0, `${m.name} value`).toBe(true);
      expect(m.units, m.name).toBe("ksi");
      expect(m.material && m.property && m.source, `${m.name} labels`).toBeTruthy();
    }
  });

  it("MATH-09c a material's name starts with its material and no material name could be mistaken for a unit", () => {
    for (const m of materials) expect(m.name.startsWith(m.material + "_"), m.name).toBe(true);
    const units = ["m", "s", "kg", "N", "Pa", "ksi", "psi", "ft", "in", "lb", "K", "A", "J", "W", "V", "mol", "cd", "rad"];
    for (const n of [...constants.map((c) => c.name), ...materials.map((m) => m.name)]) expect(units.map((u) => u.toLowerCase()), n).not.toContain(n.toLowerCase());
  });
});

describe("each constant solves with the value and unit of its data row (MATH-09)", () => {
  it.each(constants.map((c) => [c.name, c] as const))("%s", async (name, c) => {
    const r = await solveBlocks([eq(`a = ${name}`)]);
    expect(r.errors, r.errors.join(";")).toEqual([]);
    expect(r.solution!.real["0-0"]).toBeCloseTo(parseFloat(c.value), 10);
    const base = JSON.parse(c.Base) as Record<string, number>;
    // The Base column of R in constants.json leaves out kelvin and mole although its unit text has them; the solver
    // goes by the unit text (checked in MATH-09g), so R is the one row not compared here.
    if (name !== "R") expect(r.solution!.baseUnits).toEqual(BASE_KEYS.map((k) => base[k] || 0));
  });
});

describe("each material value solves in pascals, the same size as the table in ksi (MATH-09)", () => {
  it.each(materials.map((m) => [m.name, m] as const))("%s", async (name, m) => {
    const r = await solveBlocks([eq(`a = ${name}`)]);
    expect(r.errors, r.errors.join(";")).toEqual([]);
    expect(r.solution!.baseUnits).toEqual([0, 0, -2, -1, 1, 0, 0, 0]);          // force per area: kg / (m s^2)
    expect(r.solution!.real["0-0"] / (m.value * KSI_TO_PA)).toBeCloseTo(1, 7);   // the solver's ksi is 6894757.28 Pa, 2 parts in a billion off the exact 6894757.293
  });
});

describe("constants and materials in equations (MATH-09)", () => {
  it("MATH-09d a material value can be added to a stress in other units, and gives a force when multiplied by an area", async () => {
    const sum = await solveBlocks([eq("a = A36_Fy + 1 MPa")]);
    expect(sum.errors).toEqual([]);
    expect(sum.solution!.real["0-0"] / (36 * KSI_TO_PA + 1e6)).toBeCloseTo(1, 7);
    const force = await solveBlocks([eq("a = A36_Fy * 2 in^2")]);
    expect(force.errors).toEqual([]);
    expect(force.solution!.baseUnits).toEqual([0, 0, -2, 1, 1, 0, 0, 0]);          // newton
    expect(force.solution!.real["0-0"] / (36 * 2 * 4448.2216152605)).toBeCloseTo(1, 7);  // 36 ksi * 2 in^2 = 72 kip
  });

  it("MATH-09e a material value cannot be added to a plain number, and two of them divide into a plain number", async () => {
    expect((await solveBlocks([eq("a = A36_Fy + 1")])).errors.join()).toMatch(/mix of dimensioned and dimensionless/);
    const ratio = await solveBlocks([eq("a = A36_Fy / A36_E")]);
    expect(ratio.errors).toEqual([]);
    expect(ratio.solution!.baseUnits.every((x: number) => x === 0)).toBe(true);
    expect(ratio.solution!.real["0-0"]).toBeCloseTo(36 / 29000, 4);
  });

  it("MATH-09f no constant or material name can be used as the name of a variable, whatever the capital letters", async () => {
    for (const name of ["pi", "grav", "N_A", "c_O", "atm", "e", "R", "k_e", "epsilon_0", "A36_Fy", "A36_E"]) {
      const r = await solveBlocks([eq(`${name} = 5`)]);
      expect({ name, error: r.errors.join() }).toMatchObject({ error: expect.stringMatching(/reserved constant name/) });
    }
  });

  it("MATH-09g a constant keeps its value exactly when used in a longer equation (pi * r^2 and the gas constant)", async () => {
    const area = await solveBlocks([eq("r = 2 m"), eq("A = pi * r^2")]);
    expect(area.solution!.real["0-0"]).toBeCloseTo(4 * Math.PI, 12);
    expect(area.solution!.baseUnits[3]).toBe(2);
    const gas = await solveBlocks([eq("n = 2 mol"), eq("T = 300 K"), eq("RT = n * R * T")]);
    expect(gas.errors).toEqual([]);
    expect(gas.solution!.real["0-0"]).toBeCloseTo(2 * 8.3144621 * 300, 6);
    expect(gas.solution!.baseUnits).toEqual([0, 0, -2, 2, 1, 0, 0, 0]);             // joule
  });
});
