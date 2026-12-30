// MATH-11: speed. Generous budgets that only catch a real slowdown (many times slower), not machine noise.
import { describe, it, expect } from "vitest";
import { solveDocument } from "../../worker/document-solver";
import type { OrderedBlock, ResolvedEquation, SolveResult } from "../../types";

const blocksOf = (lines: string[]): OrderedBlock[] => lines.map((raw, i) => ({ id: `b${i}`, order: i + 1, type: "EQUATION", definition: { raw, variableName: raw.split("=")[0].trim() } }) as OrderedBlock);
async function timed<T>(fn: () => Promise<T>): Promise<{ ms: number; value: T }> {
  const t = performance.now(); const value = await fn();
  return { ms: performance.now() - t, value };
}
/** The whole document in one call, as the worker does when the first block changes. */
async function solveWhole(lines: string[]) {
  const blocks = blocksOf(lines);
  const r = await solveDocument(blocks, blocks[0].id, []);
  return { results: [...r.results].sort((a, b) => a.order - b.order), map: r.resolvedMap, blocks };
}
/** Solves each block in turn, carrying the saved results forward, the way the AI's solver does. */
async function solveAll(lines: string[]) {
  const blocks = blocksOf(lines);
  let map: ResolvedEquation[] = []; const results: SolveResult[] = [];
  for (const b of blocks) { const r = await solveDocument(blocks, b.id, map); map = r.resolvedMap; results.push(r.results.find((x) => x.blockId === b.id)!); }
  return results;
}

describe("speed (MATH-11)", () => {
  it("MATH-11 a document of 500 equations that each use the one before solves in one call in under 15 seconds, with every value right", async () => {
    const lines = ["x0 = 1 m"];
    for (let i = 1; i < 500; i++) lines.push(`x${i} = x${i - 1} + ${i} m`);
    const { ms, value } = await timed(() => solveWhole(lines));
    console.log(`500 chained equations, one call: ${Math.round(ms)} ms`);
    expect(value.results).toHaveLength(500);
    expect(value.results.every((r) => r.errors.length === 0)).toBe(true);
    expect(value.results[499].solution!.real["0-0"]).toBe(1 + (499 * 500) / 2);
    expect(ms).toBeLessThan(15_000);
  }, 60_000);

  it("MATH-11b 500 equations that do not depend on each other solve in one call in under 15 seconds", async () => {
    const lines = Array.from({ length: 500 }, (_, i) => `y${i} = ${i} * 2 kg + 1 kg`);
    const { ms, value } = await timed(() => solveWhole(lines));
    console.log(`500 independent equations, one call: ${Math.round(ms)} ms`);
    expect(value.results.every((r) => r.errors.length === 0)).toBe(true);
    expect(ms).toBeLessThan(15_000);
  }, 60_000);

  it("MATH-11f changing the first equation of a solved 500-equation document re-solves everything below it in under 15 seconds", async () => {
    const lines = ["x0 = 1 m"];
    for (let i = 1; i < 500; i++) lines.push(`x${i} = x${i - 1} + ${i} m`);
    const { map, blocks } = await solveWhole(lines);
    blocks[0].definition = { ...blocks[0].definition, raw: "x0 = 2 m" };
    const { ms, value } = await timed(() => solveDocument(blocks, blocks[0].id, map));
    console.log(`edit first of 500: ${Math.round(ms)} ms`);
    expect(value.results.find((r) => r.blockId === "b499")!.solution!.real["0-0"]).toBe(2 + (499 * 500) / 2);
    expect(ms).toBeLessThan(15_000);
  }, 60_000);

  it("MATH-11c a vector of 100,000 numbers is made, summed, scaled and measured in one call, in under 60 seconds", async () => {
    const { ms, value } = await timed(() => solveWhole(["v = linspace(0, 1, 100000)", "s = sum(v)", "m = max(v)", "w = v * 2 + 1", "n = length(v)"]));
    console.log(`1e5-element vector, 5 lines: ${Math.round(ms)} ms`);
    expect(value.results.map((r) => r.errors)).toEqual([[], [], [], [], []]);
    expect(value.results[4].solution!.real["0-0"]).toBe(100000);
    expect(value.results[2].solution!.real["0-0"]).toBeCloseTo(1, 12);
    expect(value.results[1].solution!.real["0-0"]).toBeCloseTo(50000, 6);
    expect(ms).toBeLessThan(60_000);
  }, 180_000);

  it("MATH-11d a 200 by 200 matrix is made, multiplied by itself and read in one call, in under 60 seconds", async () => {
    const { ms, value } = await timed(() => solveWhole(["A = ones(200, 200)", "C = A * A", "c00 = C[0][0]"]));
    console.log(`200x200 matrix, 3 lines: ${Math.round(ms)} ms`);
    expect(value.results.map((r) => r.errors)).toEqual([[], [], []]);
    expect(value.results[1].solution!.size).toBe("200x200");
    expect(value.results[2].solution!.real["0-0"]).toBe(200);
    expect(ms).toBeLessThan(60_000);
  }, 300_000);

  it("MATH-11g solving 100 equations one at a time, each carrying the saved results forward, takes under 15 seconds (it gets slower per block as the document grows: about 33 ms a block at 100, 460 ms at 500)", async () => {
    const lines = Array.from({ length: 100 }, (_, i) => `y${i} = ${i} * 2 kg + 1 kg`);
    const { ms, value } = await timed(() => solveAll(lines));
    console.log(`100 equations one at a time: ${Math.round(ms)} ms`);
    expect(value.every((r) => r.errors.length === 0)).toBe(true);
    expect(ms).toBeLessThan(15_000);
  }, 60_000);

  it("MATH-11e one equation with a very long sum (2,000 terms) solves in under 5 seconds", async () => {
    const expr = Array.from({ length: 2000 }, (_, i) => String(i + 1)).join(" + ");
    const { ms, value } = await timed(() => solveAll([`t = ${expr}`]));
    console.log(`2000-term sum: ${Math.round(ms)} ms`);
    expect(value[0].errors).toEqual([]);
    expect(value[0].solution!.real["0-0"]).toBe(2_001_000);
    expect(ms).toBeLessThan(5_000);
  }, 60_000);
});
