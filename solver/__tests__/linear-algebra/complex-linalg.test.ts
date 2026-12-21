import { describe, it, expect } from "vitest";
import { applyComplexLinalg, toCM, fromCM, dims, type CM } from "../../functions/complex-linalg";
import { BUILTIN_FUNCTIONS } from "../../functions";
import { c, add, mul, sub, conjC, cabs, type CMat } from "../../functions/complex-math";
import type { Matrix } from "../../types";

// rows of [re, im] pairs or plain numbers
type Cell = number | [number, number];
const cm = (rows: Cell[][]): CMat => {
  const real: Matrix = {}, imag: Matrix = {};
  rows.forEach((r, i) => r.forEach((v, j) => { const [a, b] = Array.isArray(v) ? v : [v, 0]; real[`${i}-${j}`] = a; imag[`${i}-${j}`] = b; }));
  return { real, imag };
};
const realOf = (m: CMat): Matrix => m.real;
const matmul = (A: CM, B: CM): CM => A.map((row) => B[0].map((_, j) => row.reduce((s, z, k) => add(s, mul(z, B[k][j])), c(0))));
const ctr = (A: CM): CM => A[0].map((_, j) => A.map((row) => conjC(row[j])));
const near = (A: CM, B: CM, tol = 1e-9) => {
  expect(A.length).toBe(B.length);
  A.forEach((row, i) => row.forEach((z, j) => { expect(z.re, `[${i}][${j}] re`).toBeCloseTo(B[i][j].re, 8); expect(z.im, `[${i}][${j}] im`).toBeCloseTo(B[i][j].im, 8); }));
  void tol;
};
const I = (n: number): CM => Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? c(1) : c(0))));

const SPD = [[4, 1, 2], [1, 5, 3], [2, 3, 6]];
const NONSYM = [[2, 1, 1], [4, 3, 3], [8, 7, 9]];
const RECT = [[1, 2], [3, 4], [5, 6]];
const b3 = [[1], [2], [3]];

describe("complex linear algebra agrees with the real functions on real matrices", () => {
  const cases: [string, number[][][]][] = [
    ["solve", [NONSYM, b3]], ["gausse", [NONSYM, b3]], ["lstsq", [RECT, b3]], ["inverselu", [NONSYM]], ["ludecomp", [NONSYM]],
    ["cholesky", [SPD]], ["qr", [RECT]], ["qr", [RECT, [[2]]]], ["svd", [RECT]], ["rank", [RECT]], ["cond", [NONSYM]], ["pinv", [RECT]],
    ["nullspace", [[[1, 2, 3], [2, 4, 6]]]], ["orth", [RECT]], ["expm", [[[0, 1], [-1, 0]]]], ["isposdef", [SPD]], ["eig", [SPD]],
  ];
  for (const [name, mats] of cases) {
    it(`${name}${mats.length > 1 && name === "qr" ? "(A, 2)" : ""}`, async () => {
      const realArgs = mats.map((rows) => realOf(cm(rows)));
      const expected = await BUILTIN_FUNCTIONS.get(name)!(realArgs, {} as never);
      const got = applyComplexLinalg(name, mats.map((rows) => cm(rows)));
      for (const k of Object.keys(expected)) {
        expect(got.real[k], `${name} ${k}`).toBeCloseTo(expected[k], 8);
        expect(Math.abs(got.imag[k] ?? 0), `${name} ${k} imaginary part`).toBeLessThan(1e-9);
      }
      expect(Object.keys(got.real).length).toBe(Object.keys(expected).length);
    });
  }
});

describe("identities on genuinely complex matrices", () => {
  const Z = cm([[[1, 1], 2], [[3, -1], [4, 2]]]);
  const H = cm([[2, [1, 1]], [[1, -1], 3]]); // Hermitian, positive definite
  const R32 = cm([[[1, 1], 2], [3, [0, 1]], [[2, -1], 1]]); // 3 x 2

  it("solve: A·x = b", () => {
    const b = cm([[[1, 2]], [[3, -1]]]);
    const x = applyComplexLinalg("solve", [Z, b]);
    near(matmul(toCM(Z), toCM(x)), toCM(b));
    const g = applyComplexLinalg("gausse", [Z, b]);
    near(toCM(g), toCM(x));
  });
  it("inverselu: A·A⁻¹ = I", () => { near(matmul(toCM(Z), toCM(applyComplexLinalg("inverselu", [Z]))), I(2)); });
  it("inverselu of a singular matrix is an error", () => {
    expect(() => applyComplexLinalg("inverselu", [cm([[[1, 1], [2, 2]], [1, 2]])])).toThrow(/singular/);
  });
  it("ludecomp: upper triangular, product of the diagonal is det(A)", () => {
    const U = toCM(applyComplexLinalg("ludecomp", [Z]));
    expect(cabs(U[1][0])).toBe(0);
    const det = sub(mul(c(1, 1), c(4, 2)), mul(c(2), c(3, -1)));
    const prod = mul(U[0][0], U[1][1]);
    expect(prod.re).toBeCloseTo(det.re, 10); expect(prod.im).toBeCloseTo(det.im, 10);
  });
  it("cholesky: Uᴴ·U = A for a Hermitian positive-definite A; a non-Hermitian matrix is an error", () => {
    const U = toCM(applyComplexLinalg("cholesky", [H]));
    near(matmul(ctr(U), U), toCM(H));
    expect(() => applyComplexLinalg("cholesky", [Z])).toThrow(/Hermitian/);
  });
  it("qr: Qᴴ·Q = I and Q·R = A", () => {
    const Q = toCM(applyComplexLinalg("qr", [R32, cm([[1]])]));
    const R = toCM(applyComplexLinalg("qr", [R32, cm([[2]])]));
    near(matmul(ctr(Q), Q), I(2));
    near(matmul(Q, R), toCM(R32));
    expect(cabs(R[1][0])).toBe(0);
  });
  it("svd: Σσ² = ‖A‖_F² and σ₁σ₂ = |det A|", () => {
    const s = applyComplexLinalg("svd", [Z]).real;
    const fro = [[c(1, 1), c(2)], [c(3, -1), c(4, 2)]].flat().reduce((a, z) => a + z.re ** 2 + z.im ** 2, 0);
    expect(s["0-0"] ** 2 + s["0-1"] ** 2).toBeCloseTo(fro, 9);
    const det = sub(mul(c(1, 1), c(4, 2)), mul(c(2), c(3, -1)));
    expect(s["0-0"] * s["0-1"]).toBeCloseTo(cabs(det), 9);
    expect(s["0-0"]).toBeGreaterThanOrEqual(s["0-1"]);
  });
  it("svd of a wide matrix equals the svd of its conjugate transpose", () => {
    const wide = fromCM(ctr(toCM(R32)));
    const a = applyComplexLinalg("svd", [R32]).real, b = applyComplexLinalg("svd", [wide]).real;
    expect(a["0-0"]).toBeCloseTo(b["0-0"], 9); expect(a["0-1"]).toBeCloseTo(b["0-1"], 9);
  });
  it("rank and cond", () => {
    expect(applyComplexLinalg("rank", [cm([[[1, 1], [2, 2]], [1, 2]])]).real["0-0"]).toBe(1);
    expect(applyComplexLinalg("rank", [Z]).real["0-0"]).toBe(2);
    expect(applyComplexLinalg("cond", [cm([[[0, 1], 0], [0, [0, 1]]])]).real["0-0"]).toBeCloseTo(1, 12);
    expect(applyComplexLinalg("cond", [cm([[[1, 1], [2, 2]], [1, 2]])]).real["0-0"]).toBe(Infinity);
  });
  it("pinv: A·A⁺·A = A and A⁺·A = I for a full-rank tall matrix", () => {
    const P = toCM(applyComplexLinalg("pinv", [R32]));
    near(matmul(matmul(toCM(R32), P), toCM(R32)), toCM(R32));
    near(matmul(P, toCM(R32)), I(2));
  });
  it("lstsq: the residual is orthogonal to the columns of A", () => {
    const b = cm([[[1, 0]], [[0, 1]], [[1, 1]]]);
    const x = toCM(applyComplexLinalg("lstsq", [R32, b]));
    const r = toCM(b).map((row, i) => [sub(row[0], matmul(toCM(R32), x)[i][0])]);
    const g = matmul(ctr(toCM(R32)), r);
    expect(cabs(g[0][0])).toBeLessThan(1e-9); expect(cabs(g[1][0])).toBeLessThan(1e-9);
  });
  it("nullspace: A·N = 0", () => {
    const A = cm([[1, [0, 1]], [[0, 1], -1]]); // rank 1
    const N = toCM(applyComplexLinalg("nullspace", [A]));
    const z = matmul(toCM(A), N);
    z.forEach((row) => row.forEach((v) => expect(cabs(v)).toBeLessThan(1e-9)));
  });
  it("orth: orthonormal columns that span the columns of A", () => {
    const Q = toCM(applyComplexLinalg("orth", [R32]));
    near(matmul(ctr(Q), Q), I(Q[0].length));
    // projecting A onto Q gives back A
    near(matmul(Q, matmul(ctr(Q), toCM(R32))), toCM(R32));
  });
  it("expm(iθ·σx) = cos θ·I + i sin θ·σx", () => {
    const th = Math.PI / 3;
    const E = toCM(applyComplexLinalg("expm", [cm([[0, [0, th]], [[0, th], 0]])]));
    near(E, [[c(Math.cos(th)), c(0, Math.sin(th))], [c(0, Math.sin(th)), c(Math.cos(th))]]);
  });
  it("eig: Hermitian has real eigenvalues (4 and 1); general: sum = trace, product = det", () => {
    const e = applyComplexLinalg("eig", [H]);
    expect(e.real["0-0"]).toBeCloseTo(4, 9); expect(e.real["0-1"]).toBeCloseTo(1, 9);
    expect(Math.abs(e.imag["0-0"]) + Math.abs(e.imag["0-1"])).toBeLessThan(1e-9);
    const G = cm([[[1, 0], [2, 1]], [[3, 1], [4, 0]]]);
    const ev = applyComplexLinalg("eig", [G]);
    const l0 = c(ev.real["0-0"], ev.imag["0-0"]), l1 = c(ev.real["0-1"], ev.imag["0-1"]);
    const tr = add(l0, l1), dt = mul(l0, l1);
    expect(tr.re).toBeCloseTo(5, 9); expect(tr.im).toBeCloseTo(0, 9);
    const det = sub(mul(c(1), c(4)), mul(c(2, 1), c(3, 1)));
    expect(dt.re).toBeCloseTo(det.re, 9); expect(dt.im).toBeCloseTo(det.im, 9);
  });
  it("eig of a 4 x 4 complex matrix: sum of eigenvalues = trace", () => {
    const M = cm([[[1, 1], 2, 0, [0, 1]], [3, [2, -1], 1, 0], [0, [1, 1], 4, 2], [[1, 0], 0, [0, 2], [3, 1]]]);
    const ev = applyComplexLinalg("eig", [M]);
    let sr = 0, si = 0;
    for (let j = 0; j < 4; j++) { sr += ev.real[`0-${j}`]; si += ev.imag[`0-${j}`]; }
    expect(sr).toBeCloseTo(1 + 2 + 4 + 3, 8); expect(si).toBeCloseTo(1 - 1 + 0 + 1, 8);
  });
  it("isposdef", () => {
    expect(applyComplexLinalg("isposdef", [H]).real["0-0"]).toBe(1);
    expect(applyComplexLinalg("isposdef", [cm([[1, [2, 1]], [[2, -1], 1]])]).real["0-0"]).toBe(0); // Hermitian, not positive definite
    expect(applyComplexLinalg("isposdef", [Z]).real["0-0"]).toBe(0); // not Hermitian
  });
  it("dims", () => { expect(dims(R32)).toEqual([3, 2]); });
});
