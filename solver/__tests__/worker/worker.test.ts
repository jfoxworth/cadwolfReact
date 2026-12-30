// MATH-15: the Web Worker handles every kind of message the page sends, answers each one with the matching
// result, and answers a failure with an ERROR message instead of crashing or going silent.
import { describe, it, expect, beforeAll } from "vitest";
import type { WorkerInput, WorkerOutput } from "../../worker/worker-types";
import type { OrderedBlock } from "../../types";

const posted: WorkerOutput[] = [];
let handler: (e: { data: unknown }) => Promise<void>;

beforeAll(async () => {
  (globalThis as any).self = { postMessage: (m: WorkerOutput) => posted.push(m), onmessage: null };
  await import("../../worker/worker");
  handler = (globalThis as any).self.onmessage;
});

/** Sends one message to the worker and returns what it answered. */
async function send(msg: unknown): Promise<WorkerOutput[]> {
  posted.length = 0;
  await handler({ data: msg });
  return [...posted];
}
const block = (id: string, order: number, raw: string): OrderedBlock => ({ id, order, type: "EQUATION", definition: { raw, variableName: raw.split("=")[0].trim() } } as OrderedBlock);
const one = (real: number) => ({ real: { "0-0": real }, imag: { "0-0": 0 }, size: "1x1", units: "", baseUnits: [0, 0, 0, 0, 0, 0, 0, 0] as never, multiplier: 1 });
const parent = (name: string, value: number) => ({ blockId: `p-${name}`, variableName: name, solution: one(value) });
const value = (r: { solution: { real: Record<string, number> } | null }) => r.solution?.real["0-0"];

describe("the worker answers each kind of message (MATH-15)", () => {
  it("MATH-15 SOLVE_DOCUMENT solves the blocks and answers with SOLVE_DOCUMENT_RESULT", async () => {
    const blocks = [block("a", 1, "x = 2 + 3"), block("b", 2, "y = x * 4")];
    const out = await send({ type: "SOLVE_DOCUMENT", blocks, changedBlockId: "b", resolvedMap: [] } satisfies WorkerInput);
    expect(out).toHaveLength(1);
    expect(out[0].type).toBe("SOLVE_DOCUMENT_RESULT");
    const results = (out[0] as any).results;
    expect(results.map((r: any) => r.blockId)).toContain("b");
    expect(value(results.find((r: any) => r.blockId === "b"))).toBe(20);
  });

  it("MATH-15b SOLVE_DOCUMENT with an equation that has an error answers with the error inside the result, not as a crash", async () => {
    const out = await send({ type: "SOLVE_DOCUMENT", blocks: [block("a", 1, "x = 1/0")], changedBlockId: "a", resolvedMap: [] });
    expect(out[0].type).toBe("SOLVE_DOCUMENT_RESULT");
    expect((out[0] as any).results[0].errors.join()).toMatch(/Division by zero/);
  });

  it("MATH-15c SOLVE_DOCUMENT for a block that is not an equation, or does not exist, answers with an empty result", async () => {
    const out = await send({ type: "SOLVE_DOCUMENT", blocks: [block("a", 1, "x = 1")], changedBlockId: "nope", resolvedMap: [] });
    expect(out).toEqual([{ type: "SOLVE_DOCUMENT_RESULT", results: [] }]);
    expect(await send({ type: "SOLVE_DOCUMENT", blocks: "nope", changedBlockId: "a", resolvedMap: [] })).toEqual([{ type: "SOLVE_DOCUMENT_RESULT", results: [] }]);
  });

  it("MATH-15d SOLVE_LOOP runs the body once per value of the loop variable, in order, and sees the document above it", async () => {
    const out = await send({
      type: "SOLVE_LOOP", variable: "i", start: 0, end: 4, step: 1,
      childBlocks: [block("c1", 1, "sq = i^2 + base")], parentContext: [parent("base", 100)],
    });
    expect(out[0].type).toBe("SOLVE_LOOP_RESULT");
    const iterations = (out[0] as any).iterations;
    expect(iterations.map((i: any) => i.loopValue)).toEqual([0, 1, 2, 3]);
    expect(iterations.map((i: any) => value(i.childResults[0]))).toEqual([100, 101, 104, 109]);
  });

  it("MATH-15e SOLVE_LOOP with no iterations (empty range, zero step, wrong direction) answers with an empty list; a negative step counts down", async () => {
    const body = [block("c1", 1, "y = i")];
    for (const [start, end, step] of [[0, 0, 1], [5, 1, 1], [0, 5, 0], [1, 5, -1]]) {
      const out = await send({ type: "SOLVE_LOOP", variable: "i", start, end, step, childBlocks: body, parentContext: [] });
      expect((out[0] as any).iterations).toEqual([]);
    }
    const down = await send({ type: "SOLVE_LOOP", variable: "i", start: 3, end: 0, step: -1, childBlocks: body, parentContext: [] });
    expect((down[0] as any).iterations.map((i: any) => i.loopValue)).toEqual([3, 2, 1]);
  });

  it("MATH-15f SOLVE_LOOP stops at 10,000 passes however large the range", async () => {
    const out = await send({ type: "SOLVE_LOOP", variable: "i", start: 0, end: 1e9, step: 1, childBlocks: [], parentContext: [] });
    expect((out[0] as any).iterations).toHaveLength(10_000);
  });

  it("MATH-15g SOLVE_LOOP: an error inside one pass is shown on that pass and the loop goes on", async () => {
    const out = await send({ type: "SOLVE_LOOP", variable: "i", start: -1, end: 2, step: 1, childBlocks: [block("c1", 1, "y = 1/i")], parentContext: [] });
    const its = (out[0] as any).iterations;
    expect(its).toHaveLength(3);
    expect(its[1].childResults[0].errors.join()).toMatch(/Division by zero/);
    expect(value(its[0].childResults[0])).toBe(-1);
    expect(value(its[2].childResults[0])).toBe(1);
  });

  it("MATH-15h SOLVE_WHILE_LOOP repeats while the condition holds, carries values forward, and reports the final values", async () => {
    const out = await send({
      type: "SOLVE_WHILE_LOOP", lhs: "n", operator: "<", rhs: "100", maxIterations: 1000,
      childBlocks: [block("w1", 1, "n = n * 2")], parentContext: [parent("n", 3)],
    });
    expect(out[0].type).toBe("SOLVE_WHILE_LOOP_RESULT");
    const r = out[0] as any;
    expect(r.iterations.map((i: any) => value(i.childResults[0]))).toEqual([6, 12, 24, 48, 96, 192]);
    expect(r.finalValues).toEqual({ n: 192 });
    expect(r.terminatedByLimit).toBe(false);
  });

  it("MATH-15i SOLVE_WHILE_LOOP that never ends is cut off at the limit and says so; the limit never goes above 10,000", async () => {
    const forever = { type: "SOLVE_WHILE_LOOP", lhs: "1", operator: "<", rhs: "2", childBlocks: [block("w1", 1, "k = 1")], parentContext: [] };
    const a = await send({ ...forever, maxIterations: 25 });
    expect((a[0] as any).iterations).toHaveLength(25);
    expect((a[0] as any).terminatedByLimit).toBe(true);
    const b = await send({ ...forever, maxIterations: 1e9 });
    expect((b[0] as any).iterations).toHaveLength(10_000);
    const c = await send({ ...forever, maxIterations: -5 });
    expect((c[0] as any).iterations).toHaveLength(1);
  }, 60_000);

  it("MATH-15j SOLVE_WHILE_LOOP whose condition is false at the start, or cannot be evaluated, runs no pass", async () => {
    const base = { type: "SOLVE_WHILE_LOOP", operator: "<", maxIterations: 50, childBlocks: [block("w1", 1, "k = 1")], parentContext: [] };
    expect((await send({ ...base, lhs: "5", rhs: "1" }))[0]).toMatchObject({ iterations: [], terminatedByLimit: false });
    expect((await send({ ...base, lhs: "unknownName", rhs: "1" }))[0]).toMatchObject({ iterations: [] });
  });

  it("MATH-15k SOLVE_IF_ELSE runs the first branch whose condition is true, else the else branch, else nothing", async () => {
    const branches = (cond: string) => [
      { type: "if", conditions: [{ flagText: "t", conditionText: cond, dependentText: "10", blockOption: "&&" }], childBlocks: [block("i1", 1, "r = 1")] },
      { type: "elseif", conditions: [{ flagText: "t", conditionText: "==", dependentText: "5", blockOption: "&&" }], childBlocks: [block("i2", 1, "r = 2")] },
      { type: "else", conditions: [], childBlocks: [block("i3", 1, "r = 3")] },
    ];
    const run = async (t: number, cond = ">") => (await send({ type: "SOLVE_IF_ELSE", branches: branches(cond), parentContext: [parent("t", t)], blockOrder: 5 }))[0] as any;
    const hi = await run(20);
    expect(hi.type).toBe("SOLVE_IF_ELSE_RESULT");
    expect(hi.result.activeBranchIndex).toBe(0); expect(value(hi.result.childResults[0])).toBe(1);
    expect((await run(5)).result.activeBranchIndex).toBe(1);
    const other = await run(7);
    expect(other.result.activeBranchIndex).toBe(2); expect(value(other.result.childResults[0])).toBe(3);
    const none = (await send({ type: "SOLVE_IF_ELSE", branches: branches(">").slice(0, 2), parentContext: [parent("t", 7)], blockOrder: 5 }))[0] as any;
    expect(none.result).toEqual({ activeBranchIndex: -1, childResults: [] });
  });
});

describe("failures come back as messages, never as a crash (MATH-15)", () => {
  it("MATH-15m a message with missing or wrong-shaped parts answers with an ERROR that says what went wrong", async () => {
    for (const msg of [
      { type: "SOLVE_DOCUMENT" },
      { type: "SOLVE_DOCUMENT", blocks: [null], changedBlockId: "a", resolvedMap: [] },
      { type: "SOLVE_LOOP", variable: "i", start: 0, end: 3, step: 1, childBlocks: null, parentContext: [] },
      { type: "SOLVE_LOOP", variable: "i", start: 0, end: 3, step: 1, childBlocks: [block("a", 1, "y = i")], parentContext: null },
      { type: "SOLVE_WHILE_LOOP", lhs: "1", operator: "<", rhs: "2", maxIterations: 3, childBlocks: [block("a", 1, "y = 1")], parentContext: undefined },
      { type: "SOLVE_IF_ELSE", branches: null, parentContext: [], blockOrder: 1 },
      { type: "SOLVE_IF_ELSE", branches: [{ type: "if", conditions: null, childBlocks: [] }], parentContext: [], blockOrder: 1 },
    ]) {
      const out = await send(msg);
      expect({ msg: JSON.stringify(msg).slice(0, 80), out: out.map((o) => o.type) }).toEqual({ msg: JSON.stringify(msg).slice(0, 80), out: ["ERROR"] });
      expect(((out[0] as any).message as string).length).toBeGreaterThan(0);
    }
  });

  it("MATH-15n after a failed message the worker still answers the next one correctly", async () => {
    await send({ type: "SOLVE_DOCUMENT" });
    const out = await send({ type: "SOLVE_DOCUMENT", blocks: [block("a", 1, "x = 6*7")], changedBlockId: "a", resolvedMap: [] });
    expect(value((out[0] as any).results[0])).toBe(42);
  });

  it("MATH-15o two messages sent one straight after the other each get their own answer", async () => {
    posted.length = 0;
    await Promise.all([
      handler({ data: { type: "SOLVE_DOCUMENT", blocks: [block("a", 1, "x = 1")], changedBlockId: "a", resolvedMap: [] } }),
      handler({ data: { type: "SOLVE_DOCUMENT", blocks: [block("a", 1, "x = 2")], changedBlockId: "a", resolvedMap: [] } }),
    ]);
    expect(posted.map((p) => value((p as any).results[0])).sort()).toEqual([1, 2]);
  });

  it("MATH-15p the worker does not change the blocks it was given", async () => {
    const blocks = [block("a", 1, "x = 2"), block("b", 2, "y = x + 1")];
    const before = JSON.stringify(blocks);
    await send({ type: "SOLVE_DOCUMENT", blocks, changedBlockId: "b", resolvedMap: [] });
    expect(JSON.stringify(blocks)).toBe(before);
  });

  it("MATH-15q a message with an unknown type is ignored without a crash (the page's own check keeps these from being sent)", async () => {
    expect(await send({ type: "SOLVE_NOTHING" })).toEqual([]);
    expect(await send({})).toEqual([]);
  });
});
