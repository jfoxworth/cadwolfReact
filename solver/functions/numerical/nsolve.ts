import type { BuiltinFn, SolveContext } from "../../types";
import { evaluateWithComplex, type UnitInfo } from "./eval-with";

// nsolve(eq1, ..., eqn, x1, guess1, ..., xn, guess_n)
// Solves n equations in n unknowns, like Given/Find in Mathcad. Each equation is "lhs == rhs" or an expression that
// must equal 0. Each unknown is a name followed by a starting guess; the unknowns may have different units, and the
// guess gives the unit of its unknown.
//
// Method: Newton's method for systems, in complex arithmetic so that real and complex problems use the same code. The
// Jacobian comes from forward differences, each unknown is scaled by the size of its guess, each equation by how strongly it responds to the
// unknowns at the guess (the largest entry of its Jacobian row). Scaling by an equation's own size at the guess is not used: an equation
// the guess nearly satisfies has a tiny size there, and dividing by it made that equation dominate and the iteration crawl. A step must lower the residual: the Newton step is tried, halved a few times, and then Levenberg-Marquardt damping. The residual functions must be analytic in the unknowns
// when the unknowns are complex (no abs, conj, ...).
//
// Returns the first unknown. The others come back through extraOutputs, so [D, V, Re, f] = nsolve(...) names all of them.
export const nsolve: BuiltinFn = async () => ({ "0-0": 0 });

export interface NsolveUnknown {
  name: string;
  /** Starting guess in SI base units. */
  re: number;
  im: number;
  unit?: UnitInfo;
}
export interface NsolveResult {
  re: number[];
  im: number[];
  iterations: number;
}

type C = { re: number; im: number };
const cmul = (a: C, b: C): C => ({ re: a.re * b.re - a.im * b.im, im: a.re * b.im + a.im * b.re });
const cdiv = (a: C, b: C): C => {
  const d = b.re * b.re + b.im * b.im;
  return { re: (a.re * b.re + a.im * b.im) / d, im: (a.im * b.re - a.re * b.im) / d };
};
const cabs = (a: C) => Math.hypot(a.re, a.im);

/** Solves A·x = b (A is n×n) by Gaussian elimination with partial pivoting. Returns undefined for a singular matrix. */
function csolve(A: C[][], b: C[]): C[] | undefined {
  const n = b.length;
  const M = A.map((row, i) => [...row.map((v) => ({ ...v })), { ...b[i] }]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (cabs(M[r][c]) > cabs(M[p][c])) p = r;
    if (cabs(M[p][c]) < 1e-14) return undefined;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = c + 1; r < n; r++) {
      const f = cdiv(M[r][c], M[c][c]);
      for (let k = c; k <= n; k++) { const t = cmul(f, M[c][k]); M[r][k] = { re: M[r][k].re - t.re, im: M[r][k].im - t.im }; }
    }
  }
  const x: C[] = Array.from({ length: n }, () => ({ re: 0, im: 0 }));
  for (let r = n - 1; r >= 0; r--) {
    let s = { ...M[r][n] };
    for (let k = r + 1; k < n; k++) { const t = cmul(M[r][k], x[k]); s = { re: s.re - t.re, im: s.im - t.im }; }
    x[r] = cdiv(s, M[r][r]);
  }
  return x;
}

/** "a == b" and "a = b" become "a-(b)"; an expression with no equals sign is already a residual. */
export function residualExpression(raw: string): string {
  let depth = 0;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === "(" || ch === "[") depth++;
    else if (ch === ")" || ch === "]") depth--;
    else if (ch === "=" && depth === 0) {
      const prev = raw[i - 1], next = raw[i + 1];
      if (prev === "<" || prev === ">" || prev === "!") continue;
      const len = next === "=" ? 2 : 1;
      return `${raw.slice(0, i)}-(${raw.slice(i + len)})`;
    }
  }
  return raw;
}

export async function nsolveImpl(
  equations: string[],
  unknowns: NsolveUnknown[],
  tol: number,
  maxit: number,
  ctx: SolveContext,
): Promise<NsolveResult> {
  const n = unknowns.length;
  const exprs = equations.map(residualExpression);
  const scale = unknowns.map((u) => { const m = Math.hypot(u.re, u.im); return m > 0 ? m : 1; });

  const residual = async (y: C[]): Promise<C[]> =>
    Promise.all(exprs.map((e) => evaluateWithComplex(e, "nsolve", ctx,
      unknowns.map((u, j) => ({ name: u.name, value: y[j].re * scale[j], imag: y[j].im * scale[j], unit: u.unit })))));

  let y: C[] = unknowns.map((u, j) => ({ re: u.re / scale[j], im: u.im / scale[j] }));
  let F = await residual(y);
  // Each equation gets its own scale, since the equations can have different units. Starts as its size at the guess and is
  // replaced just below.
  const rowScale = F.map((f) => (cabs(f) > 0 ? cabs(f) : 1));
  const size = (f: C[]) => Math.sqrt(f.reduce((s, v, i) => s + (cabs(v) / rowScale[i]) ** 2, 0));
  // Scale each equation by how strongly it responds to its unknowns (the largest entry of its Jacobian row at
  // the guess), not by its own size at the guess. An equation that the guess nearly satisfies has a tiny size there, and
  // dividing by that makes it dominate the error measure.
  {
    const h = 1e-7;
    const rowMax = F.map(() => 0);
    for (let j = 0; j < n; j++) {
      const Fp = await residual(y.map((v, k) => (k === j ? { re: v.re + h, im: v.im } : v)));
      for (let i = 0; i < n; i++) rowMax[i] = Math.max(rowMax[i], cabs({ re: (Fp[i].re - F[i].re) / h, im: (Fp[i].im - F[i].im) / h }));
    }
    for (let i = 0; i < n; i++) if (rowMax[i] > 0) rowScale[i] = rowMax[i];
  }
  let norm = size(F);

  let iter = 0;
  for (; iter < maxit; iter++) {
    if (norm < tol * 1e-3) break;
    // Jacobian by forward differences (in the scaled unknowns).
    const J: C[][] = Array.from({ length: n }, () => Array.from({ length: n }, () => ({ re: 0, im: 0 })));
    for (let j = 0; j < n; j++) {
      const h = 1e-7;
      const yp = y.map((v, k) => (k === j ? { re: v.re + h, im: v.im } : v));
      const Fp = await residual(yp);
      for (let i = 0; i < n; i++) J[i][j] = { re: (Fp[i].re - F[i].re) / h / rowScale[i], im: (Fp[i].im - F[i].im) / h / rowScale[i] };
    }
    const rhs = F.map((f, i) => ({ re: -f.re / rowScale[i], im: -f.im / rowScale[i] }));
    const d = csolve(J, rhs);
    if (!d) throw new Error("nsolve(): the equations have no unique solution near the starting guesses (the Jacobian is singular). Try different guesses");

    // Try a trial step; it counts if it lowers the error. A trial point outside the domain of a function is rejected.
    let accepted = false, yNew = y, FNew = F, normNew = norm, t = 1, taken = d;
    const trial = async (delta: C[], k: number) => {
      const cand = y.map((v, j) => ({ re: v.re + k * delta[j].re, im: v.im + k * delta[j].im }));
      try {
        const Fc = await residual(cand);
        const nc = size(Fc);
        if (Number.isFinite(nc) && nc < norm) { yNew = cand; FNew = Fc; normNew = nc; taken = delta; t = k; return true; }
      } catch { /* outside the domain of a function */ }
      return false;
    };
    // 1. The Newton step, halved a few times.
    for (let k = 1; k >= 1 / 8 && !accepted; k /= 2) accepted = await trial(d, k);
    // 2. Levenberg-Marquardt: (JᴴJ + λ·diag(JᴴJ)) δ = -JᴴF, with λ growing until the error drops. Small λ is the Newton
    //    step, large λ a short step down the gradient, so this finds a way where plain Newton overshoots.
    if (!accepted) {
      const JH = Array.from({ length: n }, (_, a) => Array.from({ length: n }, (_, b) => ({ re: J[b][a].re, im: -J[b][a].im })));
      const A = JH.map((row) => Array.from({ length: n }, (_, b) => row.reduce((s2, v, k2) => { const m = cmul(v, J[k2][b]); return { re: s2.re + m.re, im: s2.im + m.im }; }, { re: 0, im: 0 })));
      const g = JH.map((row) => row.reduce((s2, v, k2) => { const m = cmul(v, rhs[k2]); return { re: s2.re + m.re, im: s2.im + m.im }; }, { re: 0, im: 0 }));
      for (let lam = 1e-6; lam <= 1e8 && !accepted; lam *= 10) {
        const Al = A.map((row, a) => row.map((v, b) => (a === b ? { re: v.re + lam * Math.max(v.re, 1e-12), im: v.im } : v)));
        const dl = csolve(Al, g);
        if (dl) accepted = await trial(dl, 1);
      }
    }
    if (!accepted) {
      if (norm < tol) break;
      throw new Error("nsolve(): no step reduces the error, so the iteration is stuck. Try different starting guesses");
    }
    const d2 = taken;
    const step = Math.max(...d2.map((v, j) => cabs(v) * t / Math.max(1, cabs(y[j]))));
    y = yNew; F = FNew; norm = normNew;
    if (step < tol * 1e-3) { iter++; break; }
  }
  if (!(norm < tol)) {
    throw new Error(`nsolve(): did not converge in ${maxit} iterations (the remaining error is ${norm.toExponential(2)} of its starting size). Try different starting guesses`);
  }
  return { re: y.map((v, j) => v.re * scale[j]), im: y.map((v, j) => v.im * scale[j]), iterations: iter };
}
