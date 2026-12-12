import { describe, it, expect } from "vitest";
import { solveDocument } from "../../worker/document-solver";
import type { OrderedBlock, ResolvedEquation } from "../../types";
import type { EnergyUnit } from "../../units/energy-form";

/** Solves the equations in order and returns the units of the last one. */
async function lastUnits(raws: string[], energyUnit?: EnergyUnit): Promise<string> {
  const blocks: OrderedBlock[] = raws.map((raw, i) => ({
    id: `b${i}`, order: i + 1, type: "EQUATION", definition: { raw },
  }));
  let map: ResolvedEquation[] = [];
  let units = "";
  for (const block of blocks) {
    const out = await solveDocument(blocks, block.id, map, {}, [], new Map(), energyUnit);
    map = out.resolvedMap;
    const result = out.results.find((r) => r.blockId === block.id)!;
    expect(result.errors).toEqual([]);
    units = result.solution!.units;
  }
  return units;
}

describe("N*m or J for energy-dimension results", () => {
  it.each([
    ["typed force and length", ["M = 5 N * 2 m"], "N*m"],
    ["force and length variables", ["F = 5 kN", "d = 2 m", "M = F * d"], "N*m"],
    ["a distributed load", ["load = 5 N / 1 m", "span = 4 m", "Mmax = load * span^2 / 8"], "N*m"],
    ["stress times section modulus", ["S = 2 m^3", "M = 3 MPa * S"], "N*m"],
    ["force from mass and acceleration", ["mass = 2 kg", "F = mass * 9.81 m/s^2", "M = F * 3 m"], "N*m"],
    ["a typed moment used again", ["M1 = 5 N*m", "M = 2 * M1"], "N*m"],
    ["a matrix of forces", ["F = [5 N, 6 N]", "M = F * 2 m"], "N*m"],
    ["kinetic energy", ["mass = 2 kg", "v = 3 m/s", "E = 0.5 * mass * v^2"], "J"],
    ["a velocity found from a force", ["v = sqrt(5 N * 2 m / 1 kg)", "E = 0.5 * 2 kg * v^2"], "J"],
    ["an energy plus force times distance", ["E = 4 J", "U = E + 5 N * 2 m"], "J"],
  ])("%s", async (_name, raws, expected) => {
    expect(await lastUnits(raws)).toBe(expected);
  });

  it("follows the document setting over the inputs", async () => {
    expect(await lastUnits(["W = 5 N * 2 m"], "J")).toBe("J");
    expect(await lastUnits(["E = 5 J"], "N*m")).toBe("N*m");
  });
});
