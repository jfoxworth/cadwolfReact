import { describe, it, expect } from "vitest";
import { solveDocument } from "../../worker/document-solver";
import type { OrderedBlock, SolveResult } from "../../types";

// Assigning to part of a matrix: M[1][2] = 5, M[:][1] = [9;9;9], M[:][:][1] = N, and so on.
// Every index is 0-based and the first index is the row.

/** Solves the equations in order, each as its own block, and returns every result. */
async function run(lines: string[]): Promise<SolveResult[]> {
  const blocks: OrderedBlock[] = lines.map((raw, i) => ({
    id: `b${i}`, order: i + 1, type: "EQUATION",
    definition: { raw, variableName: raw.split("=")[0].trim(), unit: "" },
  }));
  let map: Awaited<ReturnType<typeof solveDocument>>["resolvedMap"] = [];
  const out: SolveResult[] = [];
  for (const b of blocks) {
    const r = await solveDocument(blocks, b.id, map);
    map = r.resolvedMap;
    out.push(r.results.find((x) => x.blockId === b.id)!);
  }
  return out;
}

/** The numbers of a result as rows, for a two-dimensional result. */
function rows(r: SolveResult): number[][] {
  const [R, C] = r.solution!.size.split("x").map(Number);
  const m = r.solution!.multiplier;
  return Array.from({ length: R }, (_, i) => Array.from({ length: C }, (_, j) => (r.solution!.real[`${i}-${j}`] ?? 0) * m));
}

const M3 = "M=[1,2,3;4,5,6;7,8,9]";

describe("assigning one number", () => {
  it("M[1][1] = 10 sets the second row, second column", async () => {
    const r = await run([M3, "M[1][1]=10"]);
    expect(r[1].errors).toEqual([]);
    expect(rows(r[1])).toEqual([[1, 2, 3], [4, 10, 6], [7, 8, 9]]);
  });

  it("M[0][1] = 12 sets the first row, second column (not the first column)", async () => {
    const r = await run([M3, "M[0][1]=12"]);
    expect(rows(r[1])).toEqual([[1, 12, 3], [4, 5, 6], [7, 8, 9]]);
  });

  it("the comma form M[0,1] = 12 still works", async () => {
    const r = await run([M3, "M[0,1]=12"]);
    expect(rows(r[1])).toEqual([[1, 12, 3], [4, 5, 6], [7, 8, 9]]);
  });

  it("an expression can be an index", async () => {
    const r = await run([M3, "k=1", "M[k+1][k-1]=0"]);
    expect(r[2].errors).toEqual([]);
    expect(rows(r[2])).toEqual([[1, 2, 3], [4, 5, 6], [0, 8, 9]]);
  });

  it("later equations see the changed matrix under the matrix's own name", async () => {
    const r = await run([M3, "M[1][1]=10", "N=M"]);
    expect(rows(r[2])).toEqual([[1, 2, 3], [4, 10, 6], [7, 8, 9]]);
    expect(r[1].variableName).toBe("M");
  });
});

describe("assigning a row, a column or a block", () => {
  it("M[:][1] = [9;9;9] sets the whole second column", async () => {
    const r = await run([M3, "M[:][1]=[9;9;9]"]);
    expect(r[1].errors).toEqual([]);
    expect(rows(r[1])).toEqual([[1, 9, 3], [4, 9, 6], [7, 9, 9]]);
  });

  it("M[0:2][1] sets the same column as M[:][1]", async () => {
    const r = await run([M3, "M[0:2][1]=[9;9;9]"]);
    expect(rows(r[1])).toEqual([[1, 9, 3], [4, 9, 6], [7, 9, 9]]);
  });

  it("M[1][:] = [0,0,0] sets the whole second row", async () => {
    const r = await run([M3, "M[1][:]=[0,0,0]"]);
    expect(rows(r[1])).toEqual([[1, 2, 3], [0, 0, 0], [7, 8, 9]]);
  });

  it("M[0:1][1:2] sets a 2x2 block", async () => {
    const r = await run([M3, "M[0:1][1:2]=[10,20;30,40]"]);
    expect(rows(r[1])).toEqual([[1, 10, 20], [4, 30, 40], [7, 8, 9]]);
  });

  it("a span with an empty end runs to the start or the end of the dimension", async () => {
    const r = await run([M3, "M[1:][0]=[0;0]"]);
    expect(rows(r[1])).toEqual([[1, 2, 3], [0, 5, 6], [0, 8, 9]]);
  });

  it("the part set can be read back and the rest is untouched", async () => {
    const r = await run([M3, "M[:][1]=[9;9;9]", "c=M[:][1]", "d=M[:][0]"]);
    expect(rows(r[2])).toEqual([[9], [9], [9]]);
    expect(rows(r[3])).toEqual([[1], [4], [7]]);
  });
});

describe("assigning past the end", () => {
  it("setting one position past the end makes the matrix larger and fills the gap with 0", async () => {
    const r = await run(["M=[1,2;3,4]", "M[2][2]=7"]);
    expect(r[1].solution!.size).toBe("3x3");
    expect(rows(r[1])).toEqual([[1, 2, 0], [3, 4, 0], [0, 0, 7]]);
  });
});

describe("adding a dimension", () => {
  it("M[:][:][1] = N makes a 3x3x2 matrix with M as layer 0 and N as layer 1", async () => {
    const r = await run([M3, "N=[10,20,30;40,50,60;70,80,90]", "M[:][:][1]=N"]);
    expect(r[2].errors).toEqual([]);
    const s = r[2].solution!;
    expect(s.size).toBe("3x3x2");
    expect(s.real["0-0-0"]).toBe(1);
    expect(s.real["2-2-0"]).toBe(9);
    expect(s.real["0-0-1"]).toBe(10);
    expect(s.real["1-2-1"]).toBe(60);
    expect(Object.keys(s.real)).toHaveLength(18);
  });

  it("shows the size, not rows and columns, for a result with more than two dimensions", async () => {
    const r = await run([M3, "N=[10,20,30;40,50,60;70,80,90]", "M[:][:][1]=N"]);
    expect(r[2].display.matrixSize).toBe("3x3x2");
    expect(r[2].display.solution).toContain("3x3x2");
  });

  it("a later assignment can change one position of the three-dimensional matrix", async () => {
    const r = await run([M3, "N=[10,20,30;40,50,60;70,80,90]", "M[:][:][1]=N", "M[1][1][1]=0"]);
    expect(r[3].errors).toEqual([]);
    expect(r[3].solution!.size).toBe("3x3x2");
    expect(r[3].solution!.real["1-1-1"]).toBe(0);
    expect(r[3].solution!.real["1-1-0"]).toBe(5);
  });

  it("a layer can be set into an existing three-dimensional matrix", async () => {
    const r = await run([M3, "N=[10,20,30;40,50,60;70,80,90]", "M[:][:][1]=N", "M[:][:][0]=N"]);
    expect(r[3].errors).toEqual([]);
    expect(r[3].solution!.real["0-0-0"]).toBe(10);
    expect(r[3].solution!.real["0-0-1"]).toBe(10);
  });

  it("the new dimension must be a single position", async () => {
    const r = await run([M3, "M[:][:][0:1]=M"]);
    expect(r[1].errors.join(" ")).toMatch(/single position/);
  });
});

describe("errors", () => {
  it("a part and a value of different sizes are refused, and the matrix is not changed", async () => {
    const r = await run([M3, "M[:][1]=[9,9,9]", "N=M"]);
    expect(r[1].errors.join(" ")).toMatch(/must match/);
    expect(rows(r[2])).toEqual([[1, 2, 3], [4, 5, 6], [7, 8, 9]]);
  });

  it("the wrong number of indices is refused", async () => {
    const r = await run([M3, "M[1]=5"]);
    expect(r[1].errors.join(" ")).toMatch(/2 indices are needed/);
  });

  it("a matrix that does not exist is refused", async () => {
    const r = await run(["Q[0][0]=5"]);
    expect(r[0].errors.join(" ")).toMatch(/no matrix named Q/);
  });

  it("an index that is not a whole number is refused", async () => {
    const r = await run([M3, "M[0.5][1]=5"]);
    expect(r[1].errors.join(" ")).toMatch(/whole number/);
  });

  it("a span that ends before it starts is refused", async () => {
    const r = await run([M3, "M[2:0][1]=[1;2;3]"]);
    expect(r[1].errors.join(" ")).toMatch(/ends before it starts/);
  });

  it("a value with different units is refused", async () => {
    const r = await run(["A=[1,2;3,4]", "A[0][0]=5 m"]);
    expect(r[1].errors.join(" ")).toMatch(/different units/);
  });
});

describe("units", () => {
  it("setting part of a matrix that has units keeps the units and converts the new number", async () => {
    const r = await run(["A=[1,2;3,4]*1 m", "A[1][1]=50 cm"]);
    expect(r[1].errors).toEqual([]);
    expect(rows(r[1])).toEqual([[1, 2], [3, 0.5]]);
    expect(r[1].solution!.units).toBe("m");
  });
});
