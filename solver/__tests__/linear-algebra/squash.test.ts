import { describe, it, expect } from "vitest";
import { squash } from "../../functions/linear-algebra/squash";
import { eq, solveBlocks } from "../numerical/solve-blocks";
import { ctx } from "../helpers";

const call = (m: Record<string, number>) => squash([m], ctx("x = 0"));

// squash takes out the dimensions of length 1 (MATH-14).
describe("squash: direct calls", () => {
  it("1x3x2 becomes 3x2 and keeps the order of the numbers", async () => {
    const A: Record<string, number> = {};
    for (let j = 0; j < 3; j++) for (let k = 0; k < 2; k++) A[`0-${j}-${k}`] = j * 10 + k;
    expect(await call(A)).toEqual({ "0-0": 0, "0-1": 1, "1-0": 10, "1-1": 11, "2-0": 20, "2-1": 21 });
  });
  it("2x1x3 becomes 2x3", async () => {
    const A: Record<string, number> = {};
    for (let i = 0; i < 2; i++) for (let k = 0; k < 3; k++) A[`${i}-0-${k}`] = i * 10 + k;
    expect(await call(A)).toEqual({ "0-0": 0, "0-1": 1, "0-2": 2, "1-0": 10, "1-1": 11, "1-2": 12 });
  });
  it("1x1x4 becomes a column of 4; 1x1x1 becomes the single number", async () => {
    expect(await call({ "0-0-0": 1, "0-0-1": 2, "0-0-2": 3, "0-0-3": 4 })).toEqual({ "0-0": 1, "1-0": 2, "2-0": 3, "3-0": 4 });
    expect(await call({ "0-0-0": 7 })).toEqual({ "0-0": 7 });
  });
  it("a matrix of one or two dimensions is unchanged, a row stays a row", async () => {
    expect(await call({ "0-0": 1, "0-1": 2, "0-2": 3 })).toEqual({ "0-0": 1, "0-1": 2, "0-2": 3 });
    expect(await call({ "0-0": 1, "1-0": 2, "0-1": 3, "1-1": 4 })).toEqual({ "0-0": 1, "1-0": 2, "0-1": 3, "1-1": 4 });
  });
  it("a matrix with no length-1 dimension is unchanged", async () => {
    const A = { "0-0-0": 1, "1-0-0": 2, "0-1-0": 3, "0-0-1": 4 };
    expect(await call(A)).toEqual(A);
  });
});

import { solveDocument } from "../../worker/document-solver";
import type { OrderedBlock, SolveResult } from "../../types";

async function run(lines: string[]): Promise<SolveResult> {
  const blocks: OrderedBlock[] = lines.map((raw, i) => ({
    id: `b${i}`, order: i + 1, type: "EQUATION",
    definition: { raw, variableName: raw.split("=")[0].trim(), unit: "" },
  }));
  let map: Awaited<ReturnType<typeof solveDocument>>["resolvedMap"] = [];
  let last!: SolveResult;
  for (const b of blocks) {
    const r = await solveDocument(blocks, b.id, map);
    map = r.resolvedMap;
    last = r.results.find((x) => x.blockId === b.id)!;
  }
  return last;
}

describe("squash in an equation", () => {
  it("a 1x2x2 matrix becomes 2x2, in the same order", async () => {
    const r = await run(["P=[1,2]", "Q=[3,4]", "W=P", "W[:][:][1]=Q", "S=squash(W)"]);
    expect(r.errors).toEqual([]);
    expect(r.solution!.size).toBe("2x2");
    expect(r.solution!.real).toEqual({ "0-0": 1, "1-0": 2, "0-1": 3, "1-1": 4 });
  });
  it("it can be used as the argument of another function: sum(squash(W))", async () => {
    const sum = await run(["P=[1,2]", "Q=[3,4]", "W=P", "W[:][:][1]=Q", "x=sum(squash(W))"]);
    expect(sum.errors).toEqual([]);
    expect(sum.solution!.real["0-0"]).toBe(10);
  });
  it("a matrix with two dimensions comes back unchanged and keeps its unit", async () => {
    const r = await run(["A=[1 m, 2 m; 3 m, 4 m]", "B=squash(A)"]);
    expect(r.errors).toEqual([]);
    expect(r.solution!.units).toBe("m");
    expect(r.solution!.real).toEqual({ "0-0": 1, "0-1": 2, "1-0": 3, "1-1": 4 });
  });
  it("complex numbers keep their imaginary parts through the squash", async () => {
    const r = await run(["P=[1+1i,2]", "Q=[3,4+2i]", "W=P", "W[:][:][1]=Q", "S=squash(W)"]);
    expect(r.errors).toEqual([]);
    expect(r.solution!.size).toBe("2x2");
    expect(r.solution!.imag?.["0-0"]).toBe(1);
    expect(r.solution!.imag?.["1-1"]).toBe(2);
  });
});
