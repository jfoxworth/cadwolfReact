import { describe, it, expect } from "vitest";
import { solveDocument } from "../../worker/document-solver";
import type { OrderedBlock, SolveResult } from "../../types";

// The .* operator: element-by-element multiplication of two matrices of the same size.
// (A plain * between two matrices is the matrix product.)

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
const P = "P=[1,2;3,4]";
const Q = "Q=[5,6;7,8]";
const vals = (r: SolveResult) => Object.fromEntries(Object.entries(r.solution!.real).map(([k, v]) => [k, v * r.solution!.multiplier]));

describe(".* operator", () => {
  it("multiplies two same-size matrices element by element", async () => {
    const r = await run([P, Q, "x=P.*Q"]);
    expect(r.errors).toEqual([]);
    expect(vals(r)).toEqual({ "0-0": 5, "0-1": 12, "1-0": 21, "1-1": 32 });
  });

  it("is not the matrix product", async () => {
    expect(vals(await run([P, Q, "x=P*Q"]))).toEqual({ "0-0": 19, "0-1": 22, "1-0": 43, "1-1": 50 });
  });

  it("gives the same answer as DotMult", async () => {
    const a = await run([P, Q, "x=P.*Q"]);
    const b = await run([P, Q, "x=DotMult(P,Q)"]);
    expect(vals(a)).toEqual(vals(b));
  });

  it("works on vectors, with other operators around it, and chained", async () => {
    expect(vals(await run(["u=[1,2,3]", "v=[4,5,6]", "x=u.*v"]))).toEqual({ "0-0": 4, "0-1": 10, "0-2": 18 });
    expect(vals(await run([P, Q, "x=P.*Q+1"]))).toEqual({ "0-0": 6, "0-1": 13, "1-0": 22, "1-1": 33 });
    expect(vals(await run([P, Q, "x=2*P.*Q"]))).toEqual({ "0-0": 10, "0-1": 24, "1-0": 42, "1-1": 64 });
    expect(vals(await run([P, Q, "x=P.*Q.*P"]))).toEqual({ "0-0": 5, "0-1": 24, "1-0": 63, "1-1": 128 });
    expect(vals(await run([P, Q, "x=(P+Q).*P"]))).toEqual({ "0-0": 6, "0-1": 16, "1-0": 30, "1-1": 48 });
  });

  it("a single number multiplies every element", async () => {
    expect(vals(await run([P, "x=P.*3"]))).toEqual({ "0-0": 3, "0-1": 6, "1-0": 9, "1-1": 12 });
  });

  it("matrices of different sizes are refused", async () => {
    const r = await run([P, "u=[1,2,3]", "x=P.*u"]);
    expect(r.errors.join(" ")).toMatch(/unequal size element by element \(2x2 and 1x3\)/);
  });

  it("adds the units, like *", async () => {
    const r = await run(["F=[1,2;3,4]*1 N", "d=[5,6;7,8]*1 m", "x=F.*d"]);
    expect(r.errors).toEqual([]);
    expect(vals(r)).toEqual({ "0-0": 5, "0-1": 12, "1-0": 21, "1-1": 32 });
    // Newton times metre: the same units DotMult gives.
    const viaFunction = await run(["F=[1,2;3,4]*1 N", "d=[5,6;7,8]*1 m", "x=DotMult(F,d)"]);
    expect(r.solution!.baseUnits).toEqual(viaFunction.solution!.baseUnits);
    expect(r.solution!.baseUnits.some((v) => v !== 0)).toBe(true);
  });

  it("works on matrices with more than two dimensions", async () => {
    const r = await run([P, Q, "A=P", "A[:][:][1]=Q", "x=A.*A"]);
    expect(r.errors).toEqual([]);
    expect(r.solution!.size).toBe("2x2x2");
    expect(vals(r)["1-1-1"]).toBe(64);
    expect(vals(r)["0-1-0"]).toBe(4);
  });
});
