import { describe, it, expect } from "vitest";
import { solveDocument } from "../../worker/document-solver";
import { BUILTIN_FUNCTIONS } from "../../functions/index";
import { ANY_DIMENSION_FNS } from "../../steps/07-remove-builtin-equations";
import type { OrderedBlock, SolveResult } from "../../types";

// Reading from, and doing math on, a matrix with more than two dimensions.
//   A is 2x2x2: layer 0 = [1,2;3,4] and layer 1 = [10,20;30,40]. A[row][column][layer], all 0-based.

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

const SETUP = ["P=[1,2;3,4]", "Q=[10,20;30,40]", "A=P", "A[:][:][1]=Q"];
const withA = (eq: string) => run([...SETUP, eq]);

/** The numbers of a result, in key order of the form given. */
const values = (r: SolveResult) => Object.fromEntries(Object.entries(r.solution!.real).map(([k, v]) => [k, v * r.solution!.multiplier]));

describe("reading from a matrix with three dimensions", () => {
  it("A[0][0][1] is one number", async () => {
    const r = await withA("x=A[0][0][1]");
    expect(r.errors).toEqual([]);
    expect(r.solution!.size).toBe("1x1");
    expect(values(r)["0-0"]).toBe(10);
  });

  it("A[1][1][0] is one number", async () => {
    expect(values(await withA("x=A[1][1][0]"))["0-0"]).toBe(4);
  });

  it("A[:][:][1] is the second layer, as a 2x2 matrix", async () => {
    const r = await withA("x=A[:][:][1]");
    expect(r.solution!.size).toBe("2x2");
    expect(values(r)).toEqual({ "0-0": 10, "0-1": 20, "1-0": 30, "1-1": 40 });
  });

  it("A[:][:][0] is the first layer", async () => {
    const r = await withA("x=A[:][:][0]");
    expect(values(r)).toEqual({ "0-0": 1, "0-1": 2, "1-0": 3, "1-1": 4 });
  });

  it("A[0][:][1] is a row; A[:][1][1] is a column", async () => {
    const row = await withA("x=A[0][:][1]");
    expect(row.solution!.size).toBe("1x2");
    expect(values(row)).toEqual({ "0-0": 10, "0-1": 20 });
    const col = await withA("x=A[:][1][1]");
    expect(col.solution!.size).toBe("2x1");
    expect(values(col)).toEqual({ "0-0": 20, "1-0": 40 });
  });

  it("A[0][0][:] runs along the third dimension, as a row", async () => {
    const r = await withA("x=A[0][0][:]");
    expect(r.solution!.size).toBe("1x2");
    expect(values(r)).toEqual({ "0-0": 1, "0-1": 10 });
  });

  it("A[:][:][:] is the whole matrix", async () => {
    const r = await withA("x=A[:][:][:]");
    expect(r.solution!.size).toBe("2x2x2");
    expect(Object.keys(r.solution!.real)).toHaveLength(8);
    expect(values(r)["1-0-1"]).toBe(30);
  });

  it("the comma form works as an index list", async () => {
    expect(values(await withA("x=A[0,1,1]"))["0-0"]).toBe(20);
  });

  it("a variable, or an expression using one, can be an index", async () => {
    expect(values(await run([...SETUP, "n=1", "x=A[n-1][n][n]"]))["0-0"]).toBe(20);
    expect(values(await run([...SETUP, "n=1", "x=A[:][n][n]"]))["1-0"]).toBe(40);
  });

  it("a variable can be an index on a two-dimensional matrix too", async () => {
    expect(values(await run(["P=[1,2;3,4]", "a=1", "x=P[a][a]"]))["0-0"]).toBe(4);
    expect(values(await run(["P=[1,2;3,4]", "a=1", "x=P[a-1][a]"]))["0-0"]).toBe(2);
    expect(values(await run(["P=[1,2;3,4]", "a=1", "x=P[0:a][0]"]))["1-0"]).toBe(3);
  });

  it("a part read from it can be used in math", async () => {
    const r = await withA("x=2*A[:][:][1]+A[:][:][0]");
    expect(values(r)).toEqual({ "0-0": 21, "0-1": 42, "1-0": 63, "1-1": 84 });
  });

  it("the wrong number of indices is an error, not a quiet zero", async () => {
    expect((await withA("x=A[1][0]")).errors.join(" ")).toMatch(/3 indices are needed/);
    expect((await withA("x=A[1]")).errors.join(" ")).toMatch(/3 indices are needed/);
    expect((await run([...SETUP, "x=P[0][0][0]"])).errors.join(" ")).toMatch(/2 indices are needed/);
  });

  it("an index outside the matrix is an error", async () => {
    expect((await withA("x=A[0][0][2]")).errors.join(" ")).toMatch(/outside the matrix/);
  });
});

describe("arithmetic on a matrix with three dimensions", () => {
  const all = (r: SolveResult) => Object.values(values(r));

  it("a number times the matrix", async () => {
    const r = await withA("x=2*A");
    expect(r.solution!.size).toBe("2x2x2");
    expect(all(r)).toEqual([2, 20, 4, 40, 6, 60, 8, 80]);
  });

  it("the matrix times a number, and divided by a number", async () => {
    expect(all(await withA("x=A*2"))).toEqual([2, 20, 4, 40, 6, 60, 8, 80]);
    expect(all(await withA("x=A/2"))).toEqual([0.5, 5, 1, 10, 1.5, 15, 2, 20]);
  });

  it("adding and subtracting a number", async () => {
    expect(all(await withA("x=A+1"))).toEqual([2, 11, 3, 21, 4, 31, 5, 41]);
    expect(all(await withA("x=10-A"))).toEqual([9, 0, 8, -10, 7, -20, 6, -30]);
  });

  it("two matrices of the same size, added, subtracted and divided", async () => {
    expect(all(await withA("x=A+A"))).toEqual([2, 20, 4, 40, 6, 60, 8, 80]);
    expect(all(await withA("x=A-A"))).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
    expect(all(await withA("x=A/A"))).toEqual([1, 1, 1, 1, 1, 1, 1, 1]);
  });

  it("the minus sign in front of a matrix", async () => {
    expect(all(await withA("x=-A"))).toEqual([-1, -10, -2, -20, -3, -30, -4, -40]);
  });

  it("a power, and functions that act on each number", async () => {
    expect(all(await withA("x=A^2"))).toEqual([1, 100, 4, 400, 9, 900, 16, 1600]);
    const r = await withA("x=sqrt(A)+1");
    expect(r.solution!.size).toBe("2x2x2");
    expect(values(r)["0-0-1"]).toBeCloseTo(1 + Math.sqrt(10), 10);
  });

  it("keeps the units", async () => {
    const r = await run(["P=[1,2;3,4]*1 m", "Q=[10,20;30,40]*1 m", "A=P", "A[:][:][1]=Q", "x=2*A"]);
    expect(r.errors).toEqual([]);
    expect(r.solution!.units).toBe("m");
    expect(r.solution!.size).toBe("2x2x2");
  });

  it("matrices of different sizes cannot be added", async () => {
    expect((await withA("x=A+P")).errors.join(" ")).toMatch(/different sizes \(2x2x2 and 2x2\)/);
    expect((await withA("x=A-P")).errors.join(" ")).toMatch(/different sizes/);
    expect((await withA("x=A/P")).errors.join(" ")).toMatch(/different sizes/);
  });

  it("matrix multiplication is refused, with a pointer to what works", async () => {
    const r = await withA("x=A*P");
    expect(r.errors.join(" ")).toMatch(/one or two dimensions/);
    expect((await withA("x=P*A")).errors.join(" ")).toMatch(/one or two dimensions/);
  });

  it("two-dimensional arithmetic is unchanged", async () => {
    expect(values(await run([...SETUP, "x=P+Q"]))).toEqual({ "0-0": 11, "0-1": 22, "1-0": 33, "1-1": 44 });
    expect(values(await run([...SETUP, "x=P*Q"]))).toEqual({ "0-0": 70, "0-1": 100, "1-0": 150, "1-1": 220 });
  });
});

describe("functions given a matrix with three dimensions", () => {
  it("functions that act on each number keep all three dimensions", async () => {
    const r = await withA("x=abs(-A)");
    expect(r.solution!.size).toBe("2x2x2");
    expect(Object.keys(r.solution!.real)).toHaveLength(8);
  });

  it("functions that reduce every number to one value use all of them", async () => {
    expect(values(await withA("x=sum(A)"))["0-0"]).toBe(110);
    expect(values(await withA("x=max(A)"))["0-0"]).toBe(40);
    expect(values(await withA("x=min(A)"))["0-0"]).toBe(1);
    expect(values(await withA("x=mean(A)"))["0-0"]).toBe(13.75);
    expect(values(await withA("x=numel(A)"))["0-0"]).toBe(8);
  });

  it("a function that only handles two dimensions refuses, and says what to do", async () => {
    for (const f of ["Transpose(A)", "det(A)", "inverselu(A)", "norm(A)", "fliplr(A)", "kron(A,P)", "dot(A,A)", "sort(A)", "cumsum(A)"]) {
      const r = await withA(`x=${f}`);
      expect(r.errors.join(" "), f).toMatch(/one or two dimensions/);
    }
  });

  it("the same function works once one layer is taken out", async () => {
    expect(values(await withA("x=Transpose(A[:][:][1])"))).toEqual({ "0-0": 10, "0-1": 30, "1-0": 20, "1-1": 40 });
  });

  it("every function on the any-dimension list exists", () => {
    for (const name of ANY_DIMENSION_FNS) expect(BUILTIN_FUNCTIONS.has(name), name).toBe(true);
  });

  it("each per-number function gives, for a 3-D matrix, the same numbers as for a 2-D one", async () => {
    // The same 8 values laid out as 2x4 and as 2x2x2, in the same order. A per-number function must agree.
    const flat = (r: SolveResult) => Object.keys(r.solution!.real).sort().map((k) => r.solution!.real[k]);
    for (const f of ["sin", "cos", "abs", "sqrt", "ln", "exp", "floor", "round", "sign", "cbrt", "erf", "gamma"]) {
      const three = await run(["B=[1,2;3,4]", "B[:][:][1]=[5,6;7,8]", `x=${f}(B)`]);
      const two = await run(["B=[1,2,5,6;3,4,7,8]", `x=${f}(B)`]);
      expect(three.errors, f).toEqual([]);
      // Both hold the same eight numbers, so the sorted results must be equal.
      const set3 = flat(three).map((v) => Number(v.toFixed(9))).sort((a, b) => a - b);
      const set2 = flat(two).map((v) => Number(v.toFixed(9))).sort((a, b) => a - b);
      expect(set3, f).toEqual(set2);
    }
  });
});

describe("size and length with more than two dimensions", () => {
  // C is 2x3x4: 24 numbers.
  const C = ["C=[1,2,3;4,5,6]", "C[:][:][1]=[1,2,3;4,5,6]", "C[:][:][2]=[1,2,3;4,5,6]", "C[:][:][3]=[1,2,3;4,5,6]"];

  it("size(C, dim) gives the size along each dimension", async () => {
    expect(values(await run([...C, "x=size(C,1)"]))["0-0"]).toBe(2);
    expect(values(await run([...C, "x=size(C,2)"]))["0-0"]).toBe(3);
    expect(values(await run([...C, "x=size(C,3)"]))["0-0"]).toBe(4);
    expect(values(await run([...C, "x=size(C,4)"]))["0-0"]).toBe(0);
  });

  it("length(C) is the longest dimension", async () => {
    expect(values(await run([...C, "x=length(C)"]))["0-0"]).toBe(4);
    expect(values(await run([...C, "x=numel(C)"]))["0-0"]).toBe(24);
  });

  it("two-dimensional size and length are unchanged", async () => {
    expect(values(await run(["x=size([1,2,3;4,5,6],3)"]))["0-0"]).toBe(0);
    expect(values(await run(["x=length([1,2,3;4,5,6])"]))["0-0"]).toBe(3);
  });
});
