import { describe, it, expect } from "vitest";
import { solveDocument } from "../../worker/document-solver";
import { planSolveBlock, mergeResults } from "../../solve-block";
import type { OrderedBlock, ResolvedEquation, SolveResult } from "../../types";

// The Solve block (Given / Find): planSolveBlock turns what is typed into the block into the nsolve equation, and the
// extra outputs travel back to the page so every unknown is a variable.

describe("planSolveBlock", () => {
  it("an empty block has nothing to solve and nothing wrong", () => {
    expect(planSolveBlock({})).toEqual({ names: [] });
    expect(planSolveBlock({ equations: [""], unknowns: [{ name: "", guess: "" }] })).toEqual({ names: [] });
  });
  it("builds [names] = nsolve(equations, name, guess, ...)", () => {
    const p = planSolveBlock({ equations: ["x + y == 3", "x - y == 1"], unknowns: [{ name: "x", guess: "0" }, { name: "y", guess: "0" }] });
    expect(p.raw).toBe("[x, y] = nsolve(x + y == 3, x - y == 1, x, 0, y, 0)");
    expect(p.problem).toBeUndefined();
  });
  it("one unknown is written without brackets", () => {
    expect(planSolveBlock({ equations: ["x^3 == 27"], unknowns: [{ name: "x", guess: "2" }] }).raw).toBe("x = nsolve(x^3 == 27, x, 2)");
  });
  it("a single = means equals, and units in a guess are kept", () => {
    const p = planSolveBlock({ equations: ["x = 3 m/s * t", "x + 2 m/s * t = 9 m"], unknowns: [{ name: "x", guess: "1 m" }, { name: "t", guess: "1 s" }] });
    expect(p.raw).toBe("[x, t] = nsolve(x == 3 m/s * t, x + 2 m/s * t == 9 m, x, 1 m, t, 1 s)");
  });
  it("an existing == or a comparison is left alone", () => {
    expect(planSolveBlock({ equations: ["a == 1"], unknowns: [{ name: "a", guess: "0" }] }).raw).toContain("nsolve(a == 1,");
  });
  it("reports what is missing", () => {
    expect(planSolveBlock({ equations: ["x == 1"], unknowns: [{ name: "x", guess: "" }] }).problem).toMatch(/starting guess for x/);
    expect(planSolveBlock({ equations: ["x == 1"], unknowns: [{ name: "", guess: "1" }] }).problem).toMatch(/needs the name/);
    expect(planSolveBlock({ equations: ["x == 1"], unknowns: [{ name: "2x", guess: "1" }] }).problem).toMatch(/not a valid variable name/);
    expect(planSolveBlock({ equations: ["x == 1", "y == 2"], unknowns: [{ name: "x", guess: "1" }] }).problem).toMatch(/2 equations but 1 unknown/);
    expect(planSolveBlock({ equations: ["x == 1"], unknowns: [{ name: "x", guess: "1" }, { name: "x", guess: "2" }] }).problem).toMatch(/listed twice/);
    expect(planSolveBlock({ equations: ["x == 1, y == 2"], unknowns: [{ name: "x", guess: "1" }] }).problem).toMatch(/comma outside brackets/);
  });
  it("a comma inside brackets is fine", () => {
    expect(planSolveBlock({ equations: ["max(x, 1) == 3"], unknowns: [{ name: "x", guess: "2" }] }).raw).toBe("x = nsolve(max(x, 1) == 3, x, 2)");
  });
});

describe("a solve block in a document", () => {
  const eqBlock = (id: string, order: number, raw: string): OrderedBlock => ({ id, order, type: "EQUATION", definition: { raw } }) as OrderedBlock;
  const blocksOf = (...raws: string[]) => raws.map((r, i) => eqBlock(`b${i}`, i, r));

  it("hands every unknown back with its own unit", async () => {
    const plan = planSolveBlock({ equations: ["x = 3 m/s * t", "x + 2 m/s * t = 9 m"], unknowns: [{ name: "x", guess: "1 m" }, { name: "t", guess: "1 s" }] });
    const blocks = blocksOf(plan.raw!);
    const out = await solveDocument(blocks, "b0", []);
    const r = out.results[0];
    expect(r.errors).toHaveLength(0);
    expect(mergeResults([], out.results).map((m) => m.variableName)).toEqual(["x", "t"]);
    expect(r.solution!.real["0-0"]).toBeCloseTo(5.4, 8);
    expect(r.outputs).toHaveLength(1);
    expect(r.outputs![0].variableName).toBe("t");
    expect(r.outputs![0].solution!.real["0-0"]).toBeCloseTo(1.8, 8);
    expect(r.outputs![0].solution!.baseUnits).toEqual([0, 0, 1, 0, 0, 0, 0, 0]);
  });

  it("a block solved later, on its own, still sees every unknown (what the page does after merging)", async () => {
    const blocks = blocksOf("[x, y] = nsolve(x + y == 3, x - y == 1, x, 0, y, 0)", "z = x * 10 + y");
    const first = await solveDocument(blocks, "b0", []);
    let map: ResolvedEquation[] = mergeResults([], first.results);
    // The page keeps `map`; the user then edits only the second block.
    const second = await solveDocument(blocks, "b1", map);
    expect(second.results.find((r) => r.blockId === "b1")!.errors).toHaveLength(0);
    expect(second.results.find((r) => r.blockId === "b1")!.solution!.real["0-0"]).toBeCloseTo(21, 8);
    map = mergeResults(map, second.results);
    expect(map.map((m) => m.variableName).sort()).toEqual(["x", "y", "z"]);
  });

  it("without merging the extra outputs the later block would not find y (the bug this fixes)", async () => {
    const blocks = blocksOf("[x, y] = nsolve(x + y == 3, x - y == 1, x, 0, y, 0)", "z = x * 10 + y");
    const first = await solveDocument(blocks, "b0", []);
    const mapWithoutOutputs: ResolvedEquation[] = first.results.map((r) => ({ blockId: r.blockId, order: r.order, variableName: r.variableName, solution: r.solution, error: null }));
    const second = await solveDocument(blocks, "b1", mapWithoutOutputs);
    expect(second.results.find((r) => r.blockId === "b1")!.errors.length).toBeGreaterThan(0);
  });

  it("an unknown removed from the block stops being defined", async () => {
    const three = blocksOf("[a, b, c] = nsolve(a + b + c == 6, a - b == 1, c == 3, a, 0, b, 0, c, 0)", "d = c + 1");
    const r3 = await solveDocument(three, "b0", []);
    let map = mergeResults([], r3.results);
    expect(map.some((m) => m.variableName === "c")).toBe(true);
    const two = blocksOf("[a, b] = nsolve(a + b == 3, a - b == 1, a, 0, b, 0)", "d = c + 1");
    const r2 = await solveDocument(two, "b0", map);
    map = mergeResults(map, r2.results);
    expect(map.some((m) => m.variableName === "c")).toBe(false);
    expect(r2.results.find((r) => r.blockId === "b1")!.errors.length).toBeGreaterThan(0);
  });

  it("mergeResults keeps results that carry no outputs unchanged", () => {
    const res: SolveResult = { blockId: "q", order: 0, variableName: "q", solution: null, display: {} as SolveResult["display"], errors: [] };
    expect(mergeResults([], [res]).map((m) => m.blockId)).toEqual(["q"]);
  });
});
