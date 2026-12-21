import type { Matrix } from "../types";

// Complex versions of the built-in math functions, principal branch. Used by step 07 when an argument has a
// nonzero imaginary part. A real argument keeps using the real functions in solver/functions/<category>/.

export interface C { re: number; im: number }
export interface CMat { real: Matrix; imag: Matrix }

export const c = (re: number, im = 0): C => ({ re, im });
export const add = (a: C, b: C): C => c(a.re + b.re, a.im + b.im);
export const sub = (a: C, b: C): C => c(a.re - b.re, a.im - b.im);
export const mul = (a: C, b: C): C => c(a.re * b.re - a.im * b.im, a.re * b.im + a.im * b.re);
export const div = (a: C, b: C): C => {
  const d = b.re * b.re + b.im * b.im;
  return c((a.re * b.re + a.im * b.im) / d, (a.im * b.re - a.re * b.im) / d);
};
export const scale = (a: C, k: number): C => c(a.re * k, a.im * k);
const I = c(0, 1);
const ONE = c(1);

export const conjC = (z: C): C => c(z.re, -z.im);
export const cabs = (z: C): number => Math.hypot(z.re, z.im);
export const carg = (z: C): number => Math.atan2(z.im, z.re);
export const cexp = (z: C): C => { const m = Math.exp(z.re); return c(m * Math.cos(z.im), m * Math.sin(z.im)); };
export const cln = (z: C): C => c(Math.log(cabs(z)), carg(z));
export const csqrt = (z: C): C => {
  if (z.re === 0 && z.im === 0) return c(0);
  const r = cabs(z);
  const re = Math.sqrt((r + z.re) / 2);
  const im = Math.sign(z.im === 0 ? 1 : z.im) * Math.sqrt((r - z.re) / 2);
  return c(re, im);
};
export const cpow = (base: C, exp: C): C => {
  if (base.re === 0 && base.im === 0) return exp.re === 0 && exp.im === 0 ? ONE : c(0);
  return cexp(mul(exp, cln(base)));
};

const sin = (z: C): C => c(Math.sin(z.re) * Math.cosh(z.im), Math.cos(z.re) * Math.sinh(z.im));
const cos = (z: C): C => c(Math.cos(z.re) * Math.cosh(z.im), -Math.sin(z.re) * Math.sinh(z.im));
const sinh = (z: C): C => c(Math.sinh(z.re) * Math.cos(z.im), Math.cosh(z.re) * Math.sin(z.im));
const cosh = (z: C): C => c(Math.cosh(z.re) * Math.cos(z.im), Math.sinh(z.re) * Math.sin(z.im));
const recip = (z: C): C => div(ONE, z);

const asinh = (z: C): C => cln(add(z, csqrt(add(mul(z, z), ONE))));
const acosh = (z: C): C => cln(add(z, mul(csqrt(add(z, ONE)), csqrt(sub(z, ONE)))));
const atanh = (z: C): C => scale(sub(cln(add(ONE, z)), cln(sub(ONE, z))), 0.5);
const asin = (z: C): C => mul(c(0, -1), cln(add(mul(I, z), csqrt(sub(ONE, mul(z, z))))));
const acos = (z: C): C => sub(c(Math.PI / 2), asin(z));
const atan = (z: C): C => mul(scale(I, 0.5), sub(cln(sub(ONE, mul(I, z))), cln(add(ONE, mul(I, z)))));

const UNARY: Record<string, (z: C) => C> = {
  abs: (z) => c(cabs(z)),
  sign: (z) => { const m = cabs(z); return m === 0 ? c(0) : scale(z, 1 / m); },
  sqrt: csqrt,
  cbrt: (z) => (z.re === 0 && z.im === 0 ? c(0) : cexp(scale(cln(z), 1 / 3))),
  exp: cexp,
  expm1: (z) => sub(cexp(z), ONE),
  ln: cln,
  log1p: (z) => cln(add(ONE, z)),
  log10: (z) => scale(cln(z), 1 / Math.LN10),
  log2: (z) => scale(cln(z), 1 / Math.LN2),
  sin, cos,
  tan: (z) => div(sin(z), cos(z)),
  sec: (z) => recip(cos(z)),
  csc: (z) => recip(sin(z)),
  cot: (z) => div(cos(z), sin(z)),
  sinh, cosh,
  tanh: (z) => div(sinh(z), cosh(z)),
  asin, acos, atan,
  acot: (z) => atan(recip(z)),
  asec: (z) => acos(recip(z)),
  acsc: (z) => asin(recip(z)),
  asinh, acosh, atanh,
  acoth: (z) => atanh(recip(z)),
  asech: (z) => acosh(recip(z)),
  acsch: (z) => asinh(recip(z)),
  sinc: (z) => {
    if (z.re === 0 && z.im === 0) return ONE;
    const pz = scale(z, Math.PI);
    return div(sin(pz), pz);
  },
};

export const COMPLEX_UNARY_FNS = new Set(Object.keys(UNARY));
export const COMPLEX_FNS = new Set([...COMPLEX_UNARY_FNS, "log", "power", "dotmult", "dotdiv", "prod", "cumprod"]);

const sortedKeys = (m: Matrix): string[] =>
  Object.keys(m).sort((a, b) => {
    const [ar, ac] = a.split("-").map(Number);
    const [br, bc] = b.split("-").map(Number);
    return ar !== br ? ar - br : ac - bc;
  });
const at = (m: CMat, k: string): C => c(m.real[k] ?? 0, m.imag[k] ?? 0);
const keysOf = (m: CMat): string[] => sortedKeys({ ...m.real, ...m.imag });
const isScalar = (m: CMat): boolean => keysOf(m).length <= 1;
const out = (): CMat => ({ real: {}, imag: {} });
const put = (o: CMat, k: string, z: C) => { o.real[k] = z.re; o.imag[k] = z.im; };

// f(a, b) element by element. A single number is used with every element of the other argument; two matrices must
// have the same elements.
function binaryElementwise(a: CMat, b: CMat, f: (x: C, y: C) => C, label: string): CMat {
  const result = out();
  const ak = keysOf(a), bk = keysOf(b);
  if (ak.length <= 1) {
    const x = at(a, ak[0] ?? "0-0");
    for (const k of bk.length ? bk : ["0-0"]) put(result, k, f(x, at(b, k)));
  } else if (bk.length <= 1) {
    const y = at(b, bk[0] ?? "0-0");
    for (const k of ak) put(result, k, f(at(a, k), y));
  } else {
    if (ak.length !== bk.length || !ak.every((k) => bk.includes(k))) {
      throw new Error(`${label}: the two arguments must be the same size, or one of them a single number`);
    }
    for (const k of ak) put(result, k, f(at(a, k), at(b, k)));
  }
  return result;
}

/**
 * Applies a built-in function to complex arguments. Returns null if the function has no complex version here.
 * Arguments follow the real functions: power(exponent, base), log(x, base).
 */
export function applyComplex(name: string, args: CMat[]): CMat | null {
  const result = out();
  const f = UNARY[name];
  if (f) {
    const x = args[0] ?? out();
    for (const k of keysOf(x)) put(result, k, f(at(x, k)));
    if (keysOf(x).length === 0) put(result, "0-0", f(c(0)));
    return result;
  }
  if (name === "log") {
    const x = args[0] ?? out();
    const base = args[1] ? at(args[1], keysOf(args[1])[0] ?? "0-0") : c(10);
    const lnb = cln(base);
    for (const k of keysOf(x)) put(result, k, div(cln(at(x, k)), lnb));
    return result;
  }
  if (name === "power") return binaryElementwise(args[0] ?? out(), args[1] ?? out(), (e, b) => cpow(b, e), "power()");
  if (name === "dotmult") return binaryElementwise(args[0] ?? out(), args[1] ?? out(), mul, "dotmult()");
  if (name === "dotdiv") return binaryElementwise(args[0] ?? out(), args[1] ?? out(), div, "dotdiv()");
  if (name === "prod") {
    const x = args[0] ?? out();
    let p = ONE;
    for (const k of keysOf(x)) p = mul(p, at(x, k));
    put(result, "0-0", p);
    return result;
  }
  if (name === "cumprod") {
    const x = args[0] ?? out();
    let p = ONE;
    for (const k of keysOf(x)) { p = mul(p, at(x, k)); put(result, k, p); }
    return result;
  }
  return null;
}

/** Complex determinant by Gaussian elimination with partial pivoting. */
export function complexDet(m: CMat, n: number): C {
  const a: C[][] = [];
  for (let r = 0; r < n; r++) {
    a.push([]);
    for (let col = 0; col < n; col++) a[r].push(at(m, `${r}-${col}`));
  }
  let det = ONE;
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let r = col + 1; r < n; r++) if (cabs(a[r][col]) > cabs(a[piv][col])) piv = r;
    if (cabs(a[piv][col]) === 0) return c(0);
    if (piv !== col) { [a[piv], a[col]] = [a[col], a[piv]]; det = scale(det, -1); }
    det = mul(det, a[col][col]);
    for (let r = col + 1; r < n; r++) {
      const f = div(a[r][col], a[col][col]);
      for (let k = col; k < n; k++) a[r][k] = sub(a[r][k], mul(f, a[col][k]));
    }
  }
  return det;
}

/** Discrete Fourier transform of complex data: X[k] = Σ x[b]·e^(−2πi·k·b/N). */
export function complexDft(x: C[]): C[] {
  const N = x.length;
  return Array.from({ length: N }, (_, k) => {
    let s = c(0);
    for (let b = 0; b < N; b++) {
      const a = (-2 * Math.PI * k * b) / N;
      s = add(s, mul(x[b], c(Math.cos(a), Math.sin(a))));
    }
    return s;
  });
}
