import { describe, it, expect } from "vitest";
import { cholesky } from "../../functions/linear-algebra/cholesky";
import { runPipeline } from "../../pipeline";
import { ctx } from "../helpers";
import type { Matrix } from "../../types";

const mat = (rows: number[][]): Matrix => {
  const m: Matrix = {};
  rows.forEach((r, i) => r.forEach((v, j) => (m[`${i}-${j}`] = v)));
  return m;
};
const call = (m: Matrix) => cholesky([m], {} as never);

// The example on the Cholesky documentation page; its saved result is the upper-triangular factor.
const PAGE = mat([[6, 15, 55], [15, 55, 225], [55, 225, 979]]);

describe("cholesky returns the upper-triangular factor U, with A = Uᵀ·U", () => {
  it("matches the result saved on the documentation page", async () => {
    const U = await call(PAGE);
    const expected = [[2.449489742783178, 6.123724356957946, 22.45365597551247], [0, 4.183300132670377, 20.916500663351886], [0, 0, 6.110100926607785]];
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) expect(U[`${i}-${j}`]).toBeCloseTo(expected[i][j], 9);
  });
  it("is zero below the diagonal", async () => {
    const U = await call(PAGE);
    for (const k of ["1-0", "2-0", "2-1"]) expect(U[k]).toBe(0);
  });
  it("2 x 2: [4, 2; 2, 3] gives [2, 1; 0, sqrt(2)]", async () => {
    const U = await call(mat([[4, 2], [2, 3]]));
    expect(U["0-0"]).toBeCloseTo(2, 12);
    expect(U["0-1"]).toBeCloseTo(1, 12);
    expect(U["1-0"]).toBe(0);
    expect(U["1-1"]).toBeCloseTo(Math.SQRT2, 12);
  });
  it("Uᵀ·U reproduces A", async () => {
    const U = await call(PAGE);
    for (let i = 0; i < 3; i++)
      for (let j = 0; j < 3; j++) {
        let s = 0;
        for (let k = 0; k < 3; k++) s += U[`${k}-${i}`] * U[`${k}-${j}`];
        expect(s).toBeCloseTo(PAGE[`${i}-${j}`], 9);
      }
  });
  it("through the pipeline: the first row of Cholesky([4, 2; 2, 3]) is [2, 1]", async () => {
    const r = await runPipeline(ctx("U = Cholesky([4, 2; 2, 3])"));
    expect(r.errors).toHaveLength(0);
    expect(r.solution.real["0-0"]).toBeCloseTo(2, 9);
    expect(r.solution.real["0-1"]).toBeCloseTo(1, 9);
    expect(r.solution.real["1-0"] ?? 0).toBe(0);
  });
});
