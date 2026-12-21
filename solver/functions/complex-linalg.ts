import type { Matrix } from "../types";
import { c, add, sub, mul, div, scale, cabs, csqrt, conjC, type C, type CMat } from "./complex-math";

// Linear algebra on complex matrices (dense, small). Used by step 07 when a matrix argument has an imaginary part.
// Where a real function of the same name exists, a complex matrix whose imaginary part is zero gives the same answer
// (checked in solver/__tests__/linear-algebra/complex-linalg.test.ts).

export type CM = C[][];
const ZERO = c(0);
const ONE = c(1);

export function dims(m: CMat): [number, number] {
  let rows = 0, cols = 0;
  for (const k of Object.keys({ ...m.real, ...m.imag })) {
    const [r, col] = k.split("-").map(Number);
    if (r + 1 > rows) rows = r + 1;
    if (col + 1 > cols) cols = col + 1;
  }
  return [rows, cols];
}
export function toCM(m: CMat, rows?: number, cols?: number): CM {
  const [r0, c0] = dims(m);
  const R = rows ?? r0, Cc = cols ?? c0;
  return Array.from({ length: R }, (_, i) => Array.from({ length: Cc }, (_, j) => c(m.real[`${i}-${j}`] ?? 0, m.imag[`${i}-${j}`] ?? 0)));
}
export function fromCM(a: CM): CMat {
  const real: Matrix = {}, imag: Matrix = {};
  a.forEach((row, i) => row.forEach((z, j) => { real[`${i}-${j}`] = z.re; imag[`${i}-${j}`] = z.im; }));
  return { real, imag };
}
const scalarOut = (z: C): CMat => ({ real: { "0-0": z.re }, imag: { "0-0": z.im } });
const realOut = (x: number): CMat => ({ real: { "0-0": x }, imag: {} });
const colVec = (v: C[]): CMat => fromCM(v.map((z) => [z]));
const rowVec = (v: C[]): CMat => fromCM([v]);

const eye = (n: number): CM => Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? ONE : ZERO)));
const mmul = (A: CM, B: CM): CM =>
  A.map((row) => B[0].map((_, j) => row.reduce((s, z, k) => add(s, mul(z, B[k][j])), ZERO)));
const ctrans = (A: CM): CM => (A.length === 0 ? [] : A[0].map((_, j) => A.map((row) => conjC(row[j]))));
const maddc = (A: CM, B: CM): CM => A.map((row, i) => row.map((z, j) => add(z, B[i][j])));
const mscale = (A: CM, k: number): CM => A.map((row) => row.map((z) => scale(z, k)));
const norm1 = (A: CM): number => {
  let best = 0;
  for (let j = 0; j < (A[0]?.length ?? 0); j++) best = Math.max(best, A.reduce((s, row) => s + cabs(row[j]), 0));
  return best;
};

/** Gaussian elimination with partial pivoting. A zero pivot gives 0 for that unknown, as in the real solve(). */
function gaussSolve(A: CM, b: C[]): C[] {
  const n = A.length;
  const m = A.map((row, i) => [...row, b[i] ?? ZERO]);
  for (let a = 0; a < n - 1; a++) {
    let piv = a;
    for (let r = a + 1; r < n; r++) if (cabs(m[r][a]) > cabs(m[piv][a])) piv = r;
    if (piv !== a) [m[a], m[piv]] = [m[piv], m[a]];
    for (let r = a + 1; r < n; r++) {
      const f = cabs(m[a][a]) !== 0 ? div(m[r][a], m[a][a]) : ZERO;
      for (let col = a; col <= n; col++) m[r][col] = sub(m[r][col], mul(f, m[a][col]));
    }
  }
  const x: C[] = new Array(n).fill(ZERO);
  for (let a = n - 1; a >= 0; a--) {
    let sum = ZERO;
    for (let col = a + 1; col < n; col++) sum = add(sum, mul(m[a][col], x[col]));
    x[a] = cabs(m[a][a]) !== 0 ? div(sub(m[a][n], sum), m[a][a]) : ZERO;
  }
  return x;
}

function inverse(A: CM): CM {
  const n = A.length;
  const m = A.map((row, i) => [...row, ...eye(n)[i]]);
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let r = col + 1; r < n; r++) if (cabs(m[r][col]) > cabs(m[piv][col])) piv = r;
    if (cabs(m[piv][col]) < 1e-300) throw new Error("the matrix is singular");
    [m[col], m[piv]] = [m[piv], m[col]];
    const p = m[col][col];
    for (let k = 0; k < 2 * n; k++) m[col][k] = div(m[col][k], p);
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = m[r][col];
      for (let k = 0; k < 2 * n; k++) m[r][k] = sub(m[r][k], mul(f, m[col][k]));
    }
  }
  return m.map((row) => row.slice(n));
}

/** Modified Gram-Schmidt: A (m x n) = Q (m x n) R (n x n). */
function mgs(A: CM): { Q: CM; R: CM } {
  const m = A.length, n = A[0]?.length ?? 0;
  const Q = A.map((row) => [...row]);
  const R: CM = Array.from({ length: n }, () => new Array(n).fill(ZERO));
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < j; i++) {
      let dot = ZERO;
      for (let k = 0; k < m; k++) dot = add(dot, mul(conjC(Q[k][i]), Q[k][j]));
      R[i][j] = dot;
      for (let k = 0; k < m; k++) Q[k][j] = sub(Q[k][j], mul(dot, Q[k][i]));
    }
    let norm = 0;
    for (let k = 0; k < m; k++) norm += Q[k][j].re ** 2 + Q[k][j].im ** 2;
    norm = Math.sqrt(norm);
    R[j][j] = c(norm);
    if (norm > 1e-14) for (let k = 0; k < m; k++) Q[k][j] = scale(Q[k][j], 1 / norm);
  }
  return { Q, R };
}

/** One-sided Jacobi SVD for m >= n: A = U diag(s) V^H, singular values sorted descending. */
function jacobiSVD(A0: CM): { U: CM; s: number[]; V: CM } {
  const m = A0.length, n = A0[0]?.length ?? 0;
  const A = A0.map((row) => [...row]);
  const V = eye(n);
  for (let sweep = 0; sweep < 60; sweep++) {
    let rotated = false;
    for (let p = 0; p < n - 1; p++) {
      for (let q = p + 1; q < n; q++) {
        let alpha = 0, beta = 0, gamma = ZERO;
        for (let k = 0; k < m; k++) {
          alpha += A[k][p].re ** 2 + A[k][p].im ** 2;
          beta += A[k][q].re ** 2 + A[k][q].im ** 2;
          gamma = add(gamma, mul(conjC(A[k][p]), A[k][q]));
        }
        const g = cabs(gamma);
        if (g === 0 || g <= 1e-15 * Math.sqrt(alpha * beta)) continue;
        rotated = true;
        const phase = scale(gamma, 1 / g); // e^{i phi}
        const zeta = (beta - alpha) / (2 * g);
        const t = Math.sign(zeta || 1) / (Math.abs(zeta) + Math.sqrt(1 + zeta * zeta));
        const cs = 1 / Math.sqrt(1 + t * t), sn = cs * t;
        const cph = conjC(phase);
        for (const M of [A, V]) {
          for (let k = 0; k < M.length; k++) {
            const ap = M[k][p], aq = mul(M[k][q], cph);
            M[k][p] = sub(scale(ap, cs), scale(aq, sn));
            M[k][q] = add(scale(ap, sn), scale(aq, cs));
          }
        }
      }
    }
    if (!rotated) break;
  }
  const s = Array.from({ length: n }, (_, j) => Math.sqrt(A.reduce((acc, row) => acc + row[j].re ** 2 + row[j].im ** 2, 0)));
  const order = s.map((v, j) => ({ v, j })).sort((a, b) => b.v - a.v).map((x) => x.j);
  const U: CM = A.map((row) => order.map((j) => (s[j] > 0 ? scale(row[j], 1 / s[j]) : ZERO)));
  return { U, s: order.map((j) => s[j]), V: V.map((row) => order.map((j) => row[j])) };
}

function svd(A: CM): { U: CM; s: number[]; V: CM } {
  const m = A.length, n = A[0]?.length ?? 0;
  if (m >= n) return jacobiSVD(A);
  const t = jacobiSVD(ctrans(A)); // A^H = U s V^H  =>  A = V s U^H
  return { U: t.V, s: t.s, V: t.U };
}

/** Eigenvalues of a general complex square matrix: Hessenberg reduction, then shifted QR with deflation. */
function eigenvalues(A0: CM): C[] {
  const n = A0.length;
  const H = A0.map((row) => [...row]);
  // Householder reduction to Hessenberg form
  for (let k = 0; k < n - 2; k++) {
    const x: C[] = [];
    for (let i = k + 1; i < n; i++) x.push(H[i][k]);
    const nx = Math.sqrt(x.reduce((s, z) => s + z.re ** 2 + z.im ** 2, 0));
    if (nx === 0) continue;
    const ph = cabs(x[0]) === 0 ? ONE : scale(x[0], 1 / cabs(x[0]));
    const v = x.map((z, i) => (i === 0 ? add(z, scale(ph, nx)) : z));
    const nv = Math.sqrt(v.reduce((s, z) => s + z.re ** 2 + z.im ** 2, 0));
    if (nv === 0) continue;
    const u = v.map((z) => scale(z, 1 / nv));
    for (let j = 0; j < n; j++) { // H = (I - 2uu^H) H on rows k+1..
      let d = ZERO;
      for (let i = 0; i < u.length; i++) d = add(d, mul(conjC(u[i]), H[k + 1 + i][j]));
      for (let i = 0; i < u.length; i++) H[k + 1 + i][j] = sub(H[k + 1 + i][j], scale(mul(u[i], d), 2));
    }
    for (let i = 0; i < n; i++) { // H = H (I - 2uu^H) on columns k+1..
      let d = ZERO;
      for (let j = 0; j < u.length; j++) d = add(d, mul(H[i][k + 1 + j], u[j]));
      for (let j = 0; j < u.length; j++) H[i][k + 1 + j] = sub(H[i][k + 1 + j], scale(mul(d, conjC(u[j])), 2));
    }
  }
  const eig: C[] = new Array(n).fill(ZERO);
  let hi = n - 1, iter = 0;
  while (hi >= 0) {
    if (hi === 0) { eig[0] = H[0][0]; break; }
    // find the start of the active block
    let lo = hi;
    while (lo > 0 && cabs(H[lo][lo - 1]) > 1e-15 * (cabs(H[lo][lo]) + cabs(H[lo - 1][lo - 1]) || 1)) lo--;
    if (lo === hi) { eig[hi] = H[hi][hi]; hi--; iter = 0; continue; }
    if (++iter > 500 * n) throw new Error("the eigenvalue iteration did not converge");
    // Wilkinson shift from the trailing 2x2 block
    const a = H[hi - 1][hi - 1], b = H[hi - 1][hi], cc = H[hi][hi - 1], d = H[hi][hi];
    const tr = scale(add(a, d), 0.5);
    const disc = csqrt(add(mul(scale(sub(a, d), 0.5), scale(sub(a, d), 0.5)), mul(b, cc)));
    const e1 = add(tr, disc), e2 = sub(tr, disc);
    let mu = cabs(sub(e1, d)) < cabs(sub(e2, d)) ? e1 : e2;
    if (iter % 11 === 0) mu = add(mu, c(cabs(H[hi][hi - 1]), 0)); // exceptional shift
    for (let k = lo; k <= hi; k++) H[k][k] = sub(H[k][k], mu);
    const rot: { cs: C; sn: C }[] = [];
    for (let k = lo; k < hi; k++) {
      const x = H[k][k], y = H[k + 1][k];
      const nrm = Math.hypot(cabs(x), cabs(y));
      const cs = nrm === 0 ? ONE : scale(x, 1 / nrm), sn = nrm === 0 ? ZERO : scale(y, 1 / nrm);
      rot.push({ cs, sn });
      for (let j = k; j <= hi; j++) {
        const rk = H[k][j], rk1 = H[k + 1][j];
        H[k][j] = add(mul(conjC(cs), rk), mul(conjC(sn), rk1));
        H[k + 1][j] = add(scale(mul(sn, rk), -1), mul(cs, rk1));
      }
    }
    for (let k = lo; k < hi; k++) {
      const { cs, sn } = rot[k - lo];
      for (let i = lo; i <= Math.min(hi, k + 2); i++) {
        const ck = H[i][k], ck1 = H[i][k + 1];
        H[i][k] = add(mul(ck, cs), mul(ck1, sn));
        H[i][k + 1] = add(scale(mul(ck, conjC(sn)), -1), mul(ck1, conjC(cs)));
      }
    }
    for (let k = lo; k <= hi; k++) H[k][k] = add(H[k][k], mu);
  }
  return eig;
}

function rrefNull(A: CM): CM {
  const m = A.length, n = A[0]?.length ?? 0;
  const mat = A.map((row) => [...row]);
  const pivotCols: number[] = [];
  let pr = 0;
  for (let col = 0; col < n && pr < m; col++) {
    let best = 0, br = -1;
    for (let r = pr; r < m; r++) if (cabs(mat[r][col]) > best) { best = cabs(mat[r][col]); br = r; }
    if (best < 1e-10) continue;
    [mat[pr], mat[br]] = [mat[br], mat[pr]];
    const p = mat[pr][col];
    for (let k = 0; k < n; k++) mat[pr][k] = div(mat[pr][k], p);
    for (let r = 0; r < m; r++) {
      if (r === pr) continue;
      const f = mat[r][col];
      for (let k = 0; k < n; k++) mat[r][k] = sub(mat[r][k], mul(f, mat[pr][k]));
    }
    pivotCols.push(col);
    pr++;
  }
  const pivotSet = new Set(pivotCols);
  const free = Array.from({ length: n }, (_, i) => i).filter((i) => !pivotSet.has(i));
  if (free.length === 0) return Array.from({ length: n }, () => [ZERO]);
  const out: CM = Array.from({ length: n }, () => new Array(free.length).fill(ZERO));
  free.forEach((fc, j) => {
    out[fc][j] = ONE;
    pivotCols.forEach((pc, pi) => { out[pc][j] = scale(mat[pi][fc], -1); });
  });
  return out;
}

const isSquare = (A: CM, name: string) => { if (A.length !== (A[0]?.length ?? 0)) throw new Error(`${name}(): the matrix must be square`); };
const col0 = (m: CMat, n: number): C[] => Array.from({ length: n }, (_, i) => c(m.real[`${i}-0`] ?? m.real[`0-${i}`] ?? 0, m.imag[`${i}-0`] ?? m.imag[`0-${i}`] ?? 0));

export const COMPLEX_LINALG_FNS = new Set([
  "solve", "gausse", "lstsq", "inverselu", "ludecomp", "cholesky", "qr", "svd", "eig", "rank", "cond", "pinv",
  "nullspace", "orth", "expm", "isposdef",
]);

/** Complex version of a linear algebra function. Arguments follow the real functions. */
export function applyComplexLinalg(name: string, args: CMat[]): CMat {
  const A = toCM(args[0] ?? { real: {}, imag: {} });
  const m = A.length, n = A[0]?.length ?? 0;
  if (m === 0 || n === 0) return realOut(0);

  switch (name) {
    case "solve":
    case "gausse": {
      isSquare(A, name);
      return colVec(gaussSolve(A, col0(args[1] ?? { real: {}, imag: {} }, n)));
    }
    case "lstsq": {
      const AH = ctrans(A);
      const AHA = mmul(AH, A);
      const b = col0(args[1] ?? { real: {}, imag: {} }, m);
      const AHb = AH.map((row) => row.reduce((s, z, j) => add(s, mul(z, b[j])), ZERO));
      try { return colVec(mmul(inverse(AHA), AHb.map((z) => [z])).map((r) => r[0])); }
      catch { return colVec(new Array(n).fill(ZERO)); }
    }
    case "inverselu": { isSquare(A, name); return fromCM(inverse(A)); }
    case "ludecomp": {
      isSquare(A, name);
      const U = A.map((row) => [...row]);
      for (let a = 0; a < n - 1; a++)
        for (let b = a + 1; b < n; b++) {
          const f = cabs(U[a][a]) !== 0 ? div(U[b][a], U[a][a]) : ZERO;
          for (let col = a; col < n; col++) U[b][col] = sub(U[b][col], mul(f, U[a][col]));
        }
      for (let r = 0; r < n; r++) for (let col = 0; col < r; col++) U[r][col] = ZERO;
      return fromCM(U);
    }
    case "cholesky": {
      isSquare(A, name);
      for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
        if (cabs(sub(A[i][j], conjC(A[j][i]))) > 1e-9 * (1 + cabs(A[i][j]))) throw new Error("cholesky(): the matrix must be Hermitian (equal to its conjugate transpose)");
      }
      const U: CM = Array.from({ length: n }, () => new Array(n).fill(ZERO));
      for (let i = 0; i < n; i++) {
        let sum1 = A[i][i].re;
        for (let b = 0; b < i; b++) sum1 -= U[b][i].re ** 2 + U[b][i].im ** 2;
        U[i][i] = c(Math.sqrt(Math.max(sum1, 0)));
        for (let j = i + 1; j < n; j++) {
          let sum2 = A[i][j];
          for (let k = 0; k < i; k++) sum2 = sub(sum2, mul(conjC(U[k][i]), U[k][j]));
          U[i][j] = U[i][i].re !== 0 ? scale(sum2, 1 / U[i][i].re) : ZERO;
        }
      }
      return fromCM(U);
    }
    case "qr": {
      const which = Math.round(args[1]?.real?.["0-0"] ?? 1);
      const { Q, R } = mgs(A);
      return fromCM(which === 2 ? R : Q);
    }
    case "svd": return rowVec(svd(A).s.map((v) => c(v)));
    case "rank": {
      const s = svd(A).s;
      const tol = Math.max(m, n) * Math.max(...s, 0) * 2.2e-16;
      return realOut(s.filter((v) => v > tol).length);
    }
    case "cond": {
      const s = svd(A).s;
      const mx = Math.max(...s, 0), mn = Math.min(...s);
      return realOut(mn < 1e-14 * mx || mx === 0 ? Infinity : mx / mn);
    }
    case "pinv": {
      const { U, s, V } = svd(A);
      const tol = Math.max(m, n) * Math.max(...s, 0) * 2.2e-16;
      const Sp = s.map((v) => (v > tol ? 1 / v : 0));
      const VS = V.map((row) => row.map((z, j) => scale(z, Sp[j])));
      return fromCM(mmul(VS, ctrans(U)));
    }
    case "nullspace": return fromCM(rrefNull(A));
    case "orth": {
      const { Q, R } = mgs(A);
      const diag = R.map((row, j) => row[j].re);
      const tol = Math.max(m, n) * Math.max(...diag, 0) * 2.2e-16;
      const keep = diag.map((v, j) => ({ v, j })).filter((x) => x.v > tol);
      if (keep.length === 0) return colVec(new Array(m).fill(ZERO));
      return fromCM(Q.map((row) => keep.map((k) => row[k.j])));
    }
    case "expm": {
      isSquare(A, name);
      let B = A;
      const normA = norm1(B);
      const sc = normA > 0 ? Math.max(0, Math.ceil(Math.log2(normA))) : 0;
      if (sc > 0) B = mscale(B, 1 / Math.pow(2, sc));
      let result = eye(n), term = eye(n);
      for (let k = 1; k <= 20; k++) {
        term = mscale(mmul(term, B), 1 / k);
        result = maddc(result, term);
        if (norm1(term) < 1e-16 * norm1(result)) break;
      }
      for (let i = 0; i < sc; i++) result = mmul(result, result);
      return fromCM(result);
    }
    case "eig": {
      isSquare(A, name);
      const ev = eigenvalues(A).sort((x, y) => cabs(y) - cabs(x));
      return rowVec(ev);
    }
    case "isposdef": {
      isSquare(A, name);
      for (let i = 0; i < n; i++) for (let j = i; j < n; j++)
        if (cabs(sub(A[i][j], conjC(A[j][i]))) > 1e-9 * (1 + cabs(A[i][j]))) return realOut(0);
      for (let k = 1; k <= n; k++) {
        const sub_ = A.slice(0, k).map((row) => row.slice(0, k));
        const d = detC(sub_);
        if (d.re <= 0) return realOut(0);
      }
      return realOut(1);
    }
  }
  throw new Error(`complex arguments are not supported by ${name}()`);
}

function detC(A: CM): C {
  const n = A.length;
  const a = A.map((row) => [...row]);
  let det = ONE;
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let r = col + 1; r < n; r++) if (cabs(a[r][col]) > cabs(a[piv][col])) piv = r;
    if (cabs(a[piv][col]) === 0) return ZERO;
    if (piv !== col) { [a[piv], a[col]] = [a[col], a[piv]]; det = scale(det, -1); }
    det = mul(det, a[col][col]);
    for (let r = col + 1; r < n; r++) {
      const f = div(a[r][col], a[col][col]);
      for (let k = col; k < n; k++) a[r][k] = sub(a[r][k], mul(f, a[col][k]));
    }
  }
  return det;
}
export { scalarOut };
