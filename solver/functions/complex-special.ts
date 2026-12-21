import type { Matrix, SolveContext } from "../types";
import type { C, CMat } from "./complex-math";
import { c, add, sub, mul, div, scale, cabs, cexp, cln, csqrt, cpow } from "./complex-math";
import { applyComplexLinalg } from "./complex-linalg";
import { chi2inv } from "./probability/chi2inv";
import { tinv } from "./probability/tinv";
import { finv } from "./probability/finv";
import { norminv } from "./utility/norminv";
import { rand } from "./data/rand";
import { randMat } from "./data/rand-mat";

// Complex versions of the special, number-theoretic, probability and fitting functions.
//
// Every function here reduces to the real function when the imaginary parts are zero, and is the analytic
// continuation of the real function where one exists:
//   erf, erfc, gamma, lgamma, factorial, nchoosek      analytic in z (gamma has poles at 0, -1, -2, ...)
//   atan2(y, x) = -i ln((x + iy) / sqrt(x² + y²))      the complex form of the angle of (x, y)
//   mod(x, n) = x - n·floor(x/n), floor taken on the real and imaginary part of the quotient separately
//   gcd, lcm                                           Gaussian integers (both parts rounded); the result is in the first quadrant
//   skewness, kurtosis                                 skewness uses the complex third moment, kurtosis |z - mean|⁴ (a real number)
//   normcdf, expcdf, chi2cdf, tcdf, fcdf, binocdf, binopdf, poisscdf and their inverses   analytic continuation in x (and the parameters)
//   arange(start, stop, step)                          points start + k·step; (stop - start) must be a real multiple of step
//   logspace(a, b, n) = 10^linspace(a, b, n)
//   meshgrid, rand, randmat                            meshgrid copies both parts; rand / randmat draw the real and the imaginary part independently, each between the matching parts of lower and upper
//   polyfit, logfit, expfit, powerfit                  complex least squares; the second output r² = 1 - Σ|y - ŷ|² / Σ|y - ȳ|²

export const COMPLEX_SPECIAL_FNS = new Set([
  "erf", "erfc", "gamma", "lgamma", "factorial", "nchoosek", "atan2", "mod", "gcd", "lcm", "skewness", "kurtosis",
  "normcdf", "norminv", "expcdf", "chi2cdf", "chi2inv", "tcdf", "tinv", "fcdf", "finv", "binocdf", "binopdf", "poisscdf",
  "polyfit", "logfit", "expfit", "powerfit", "arange", "logspace", "meshgrid", "rand", "randmat",
]);

export interface SpecialResult extends CMat { extra?: Matrix[] }

const ONE = c(1), ZERO = c(0), I = c(0, 1);
const isZero = (z: C) => z.re === 0 && z.im === 0;

const keysOf = (m: CMat): string[] =>
  Object.keys({ ...m.real, ...m.imag }).sort((a, b) => {
    const [ar, ac] = a.split("-").map(Number);
    const [br, bc] = b.split("-").map(Number);
    return ar !== br ? ar - br : ac - bc;
  });
const at = (m: CMat | undefined, k: string): C => (m ? c(m.real[k] ?? 0, m.imag[k] ?? 0) : ZERO);
const values = (m: CMat): C[] => keysOf(m).map((k) => at(m, k));
const out = (): SpecialResult => ({ real: {}, imag: {} });
const put = (o: CMat, k: string, z: C) => { o.real[k] = z.re; o.imag[k] = z.im; };
const scalar = (z: C): SpecialResult => ({ real: { "0-0": z.re }, imag: { "0-0": z.im } });
const column = (zs: C[]): SpecialResult => {
  const o = out();
  zs.forEach((z, i) => put(o, `${i}-0`, z));
  return o;
};
const firstScalar = (m: CMat | undefined, def: C): C => {
  if (!m) return def;
  const ks = keysOf(m);
  return ks.length ? at(m, ks[0]) : def;
};
// A parameter that is either one number for every element or one number per element (as in the real functions).
const paramAt = (m: CMat | undefined, key: string, def: C): C => {
  if (!m) return def;
  const ks = keysOf(m);
  if (ks.length <= 1) return ks.length ? at(m, ks[0]) : def;
  return ks.includes(key) ? at(m, key) : at(m, ks[0]);
};
const mustBeReal = (name: string, what: string, z: C) => {
  if (z.im !== 0) throw new Error(`${name}(): ${what} must be real`);
  return z.re;
};

const csin = (z: C): C => c(Math.sin(z.re) * Math.cosh(z.im), Math.cos(z.re) * Math.sinh(z.im));
const cneg = (z: C): C => c(-z.re, -z.im);

// ---------------------------------------------------------------------------------------------------------------
// gamma, lgamma (Lanczos, g = 7, the same coefficients as the real functions)
const LC = [
  0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059,
  12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7,
];
export function clgamma(z: C): C {
  if (z.re < 0.5) return sub(cln(div(c(Math.PI), csin(scale(z, Math.PI)))), clgamma(sub(ONE, z)));
  const zz = sub(z, ONE);
  let x = c(LC[0]!);
  for (let i = 1; i < 9; i++) x = add(x, div(c(LC[i]!), add(zz, c(i))));
  const t = add(zz, c(7.5));
  return add(c(0.5 * Math.log(2 * Math.PI)), add(sub(mul(add(zz, c(0.5)), cln(t)), t), cln(x)));
}
export function cgamma(z: C): C {
  if (z.re < 0.5) {
    const s = csin(scale(z, Math.PI));
    if (isZero(s)) return c(Infinity, 0);
    return div(c(Math.PI), mul(s, cgamma(sub(ONE, z))));
  }
  return cexp(clgamma(z));
}

// ---------------------------------------------------------------------------------------------------------------
// erf, erfc: Taylor series where |Re z| < 2.5 (no cancellation there), a continued fraction for erfc beyond
export function cerf(z: C): C {
  if (isZero(z)) return ZERO;
  if (z.re < 0) return cneg(cerf(cneg(z)));
  if (z.re >= 2.5) return sub(ONE, cerfc(z));
  const z2 = mul(z, z);
  let term = z;
  let sum = z;
  for (let n = 1; n < 20000; n++) {
    term = scale(mul(term, cneg(z2)), 1 / n);
    const t = scale(term, 1 / (2 * n + 1));
    sum = add(sum, t);
    if (n > 3 && cabs(t) <= 1e-17 * cabs(sum)) {
      const r = scale(sum, 2 / Math.sqrt(Math.PI));
      if (!Number.isFinite(r.re) || !Number.isFinite(r.im)) break;
      return r;
    }
  }
  throw new Error("erf(): the argument is too large");
}
export function cerfc(z: C): C {
  if (z.re < 0) return sub(c(2), cerfc(cneg(z)));
  if (z.re < 2.5) return sub(ONE, cerf(z));
  let f = z;
  for (let k = 300; k >= 1; k--) f = add(z, div(c(k / 2), f));
  return scale(div(cexp(cneg(mul(z, z))), f), 1 / Math.sqrt(Math.PI));
}

// ---------------------------------------------------------------------------------------------------------------
// Regularized incomplete gamma P(a, z) (series, valid for every complex z) and incomplete beta I_x(a, b) (continued fraction)
function cIncGammaP(a: C, z: C): C {
  if (isZero(z)) return ZERO;
  let term = ONE;
  let sum = ONE;
  const maxIter = 5000 + Math.ceil(10 * cabs(z));
  for (let n = 1; n < maxIter; n++) {
    term = div(mul(term, z), add(a, c(n)));
    sum = add(sum, term);
    if (cabs(term) < 1e-16 * cabs(sum)) {
      const pre = cexp(sub(sub(mul(a, cln(z)), z), clgamma(add(a, ONE))));
      return mul(pre, sum);
    }
  }
  throw new Error("the incomplete gamma function did not converge for this argument");
}

function cBetaCF(a: C, b: C, x: C): C {
  const FP = 1e-300;
  const tiny = (z: C) => (cabs(z) < FP ? c(FP) : z);
  const qab = add(a, b), qap = add(a, ONE), qam = sub(a, ONE);
  let cc = ONE;
  let d = tiny(sub(ONE, div(mul(qab, x), qap)));
  d = div(ONE, d);
  let h = d;
  for (let m = 1; m <= 1000; m++) {
    const m2 = c(2 * m);
    let num = div(mul(mul(c(m), sub(b, c(m))), x), mul(add(qam, m2), add(a, m2)));
    d = div(ONE, tiny(add(ONE, mul(num, d))));
    cc = tiny(add(ONE, div(num, cc)));
    h = mul(h, mul(d, cc));
    num = div(mul(mul(cneg(add(a, c(m))), add(qab, c(m))), x), mul(add(a, m2), add(qap, m2)));
    d = div(ONE, tiny(add(ONE, mul(num, d))));
    cc = tiny(add(ONE, div(num, cc)));
    const del = mul(d, cc);
    h = mul(h, del);
    if (cabs(sub(del, ONE)) < 1e-14) return h;
  }
  throw new Error("the incomplete beta function did not converge for this argument");
}
function cBetaInc(a: C, b: C, x: C): C {
  if (x.im === 0 && x.re <= 0) return ZERO;
  if (x.im === 0 && x.re >= 1) return ONE;
  const lbeta = sub(add(clgamma(a), clgamma(b)), clgamma(add(a, b)));
  const swapped = x.re > (a.re + 1) / (a.re + b.re + 2);
  const [aa, bb, xx] = swapped ? [b, a, sub(ONE, x)] : [a, b, x];
  const front = cexp(sub(add(mul(aa, cln(xx)), mul(bb, cln(sub(ONE, xx)))), lbeta));
  const r = div(mul(front, cBetaCF(aa, bb, xx)), aa);
  return swapped ? sub(ONE, r) : r;
}

// Solves cdf(x) = p by Newton's method (numerical derivative) from the real inverse as the starting point.
function invertCdf(name: string, cdf: (x: C) => C, p: C, x0: C): C {
  let x = x0;
  for (let it = 0; it < 200; it++) {
    const f = sub(cdf(x), p);
    if (cabs(f) < 1e-15) return x;
    const h = 1e-6 * (1 + cabs(x));
    const fp = scale(sub(cdf(add(x, c(h))), cdf(sub(x, c(h)))), 1 / (2 * h));
    if (isZero(fp)) break;
    let step = div(f, fp);
    const lim = 1 + cabs(x);
    if (cabs(step) > lim) step = scale(step, lim / cabs(step));
    x = sub(x, step);
    if (cabs(step) < 1e-13 * (1 + cabs(x))) return x;
  }
  throw new Error(`${name}(): no solution was found for this probability`);
}

// ---------------------------------------------------------------------------------------------------------------
// Gaussian integers
const gRound = (z: C): C => c(Math.round(z.re), Math.round(z.im));
function firstQuadrant(z: C): C {
  if (isZero(z)) return ZERO;
  for (const u of [ONE, I, c(-1), c(0, -1)]) {
    const w = mul(z, u);
    if (w.re > 0 && w.im >= 0) return c(Math.round(w.re), Math.round(w.im));
  }
  return z;
}
function gaussGcd(a0: C, b0: C): C {
  let a = gRound(a0), b = gRound(b0);
  for (let n = 0; n < 10000 && !isZero(b); n++) {
    const r = sub(a, mul(b, gRound(div(a, b))));
    a = b;
    b = c(Math.round(r.re), Math.round(r.im));
  }
  return firstQuadrant(a);
}

// ---------------------------------------------------------------------------------------------------------------
function binomialC(n: C, k: C): C {
  if (k.im === 0 && Number.isInteger(k.re) && k.re >= 0 && k.re <= 1000) {
    let r = ONE;
    for (let i = 0; i < k.re; i++) r = div(mul(r, sub(n, c(i))), c(i + 1));
    return r;
  }
  return cexp(sub(sub(clgamma(add(n, ONE)), clgamma(add(k, ONE))), clgamma(add(sub(n, k), ONE))));
}

function realGuess(v: number, lo = 1e-6): number {
  return Math.min(1 - lo, Math.max(lo, v));
}

function rSquaredC(ys: C[], predicted: C[]): number {
  const n = Math.min(ys.length, predicted.length);
  if (n === 0) return 0;
  let mean = ZERO;
  for (let i = 0; i < n; i++) mean = add(mean, ys[i]!);
  mean = scale(mean, 1 / n);
  let ssRes = 0, ssTot = 0;
  for (let i = 0; i < n; i++) {
    ssRes += cabs(sub(ys[i]!, predicted[i]!)) ** 2;
    ssTot += cabs(sub(ys[i]!, mean)) ** 2;
  }
  return ssTot === 0 ? (ssRes === 0 ? 1 : 0) : 1 - ssRes / ssTot;
}

// Least-squares coefficients of  rhs ≈ rows · coef  (complex normal equations).
function lstsqC(rows: C[][], rhs: C[]): C[] {
  const m = rows[0]?.length ?? 0;
  const A: CMat = { real: {}, imag: {} };
  rows.forEach((row, i) => row.forEach((z, j) => put(A, `${i}-${j}`, z)));
  const b = column(rhs);
  const sol = applyComplexLinalg("lstsq", [A, b]);
  return Array.from({ length: m }, (_, i) => at(sol, `${i}-0`));
}

export async function applyComplexSpecial(name: string, args: CMat[], ctx: SolveContext): Promise<SpecialResult> {
  const a0 = args[0] ?? { real: {}, imag: {} };
  const map1 = (f: (z: C) => C): SpecialResult => {
    const o = out();
    for (const k of keysOf(a0)) put(o, k, f(at(a0, k)));
    return o;
  };

  switch (name) {
    case "erf": return map1(cerf);
    case "erfc": return map1(cerfc);
    case "gamma": return map1(cgamma);
    case "lgamma": return map1(clgamma);
    case "factorial": return map1((z) => cgamma(add(z, ONE)));

    case "nchoosek": return scalar(binomialC(firstScalar(a0, ZERO), firstScalar(args[1], ZERO)));

    case "atan2": {
      // atan2(y, x) = -i ln((x + iy) / sqrt(x² + y²)); for real y, x this is the usual angle.
      const y = firstScalar(a0, ZERO), x = firstScalar(args[1], ZERO);
      const r = csqrt(add(mul(x, x), mul(y, y)));
      if (isZero(r)) return scalar(ZERO);
      return scalar(mul(c(0, -1), cln(div(add(x, mul(I, y)), r))));
    }

    case "mod": {
      const n = firstScalar(args[1], ONE);
      return map1((x) => {
        if (isZero(n)) return x;
        const q = div(x, n);
        return sub(x, mul(n, c(Math.floor(q.re), Math.floor(q.im))));
      });
    }

    case "gcd":
    case "lcm": {
      const y = args[1];
      const o = out();
      for (const k of keysOf(a0)) {
        const a = at(a0, k);
        const b = paramAt(y, k, ZERO);
        const g = gaussGcd(a, b);
        if (name === "gcd") put(o, k, g);
        else put(o, k, isZero(g) ? ZERO : firstQuadrant(div(mul(gRound(a), gRound(b)), g)));
      }
      return o;
    }

    case "skewness":
    case "kurtosis": {
      const v = values(a0);
      const n = v.length;
      if (n < (name === "skewness" ? 3 : 4)) return scalar(c(NaN));
      const mu = scale(v.reduce((s, z) => add(s, z), ZERO), 1 / n);
      const d = v.map((z) => sub(z, mu));
      const m2 = d.reduce((s, z) => s + cabs(z) ** 2, 0) / n;
      if (m2 === 0) return scalar(ZERO);
      if (name === "skewness") {
        const m3 = scale(d.reduce((s, z) => add(s, mul(z, mul(z, z))), ZERO), 1 / n);
        return scalar(scale(m3, (Math.sqrt(n * (n - 1)) / (n - 2)) / m2 ** 1.5));
      }
      const m4 = d.reduce((s, z) => s + cabs(z) ** 4, 0) / n;
      const g2 = m4 / m2 ** 2 - 3;
      return scalar(c(((n - 1) / ((n - 2) * (n - 3))) * ((n + 1) * g2 + 6)));
    }

    case "normcdf": {
      const mu = firstScalar(args[1], ZERO), sg = firstScalar(args[2], ONE);
      return map1((x) => scale(add(ONE, cerf(div(sub(x, mu), scale(sg, Math.SQRT2)))), 0.5));
    }
    case "norminv": {
      const mu = firstScalar(args[1], ZERO), sg = firstScalar(args[2], ONE);
      const cdf = (x: C) => scale(add(ONE, cerf(div(sub(x, mu), scale(sg, Math.SQRT2)))), 0.5);
      const o = out();
      for (const k of keysOf(a0)) {
        const p = at(a0, k);
        const z0 = (await norminv([{ "0-0": realGuess(p.re) }, { "0-0": 0 }, { "0-0": 1 }], ctx))["0-0"] ?? 0;
        put(o, k, invertCdf("norminv", cdf, p, add(mu, scale(sg, z0))));
      }
      return o;
    }
    case "expcdf": {
      const o = out();
      for (const k of keysOf(a0)) {
        const mu = paramAt(args[1], k, ONE);
        put(o, k, sub(ONE, cexp(cneg(div(at(a0, k), mu)))));
      }
      return o;
    }
    case "chi2cdf":
    case "chi2inv": {
      const o = out();
      for (const k of keysOf(a0)) {
        const df = paramAt(args[1], k, ONE);
        const cdf = (x: C) => cIncGammaP(scale(df, 0.5), scale(x, 0.5));
        if (name === "chi2cdf") put(o, k, cdf(at(a0, k)));
        else {
          const p = at(a0, k);
          let g = (await chi2inv([{ "0-0": realGuess(p.re) }, { "0-0": Math.max(df.re, 0.1) }], ctx))["0-0"];
          if (!Number.isFinite(g)) g = Math.max(df.re, 1);
          put(o, k, invertCdf("chi2inv", cdf, p, c(g!)));
        }
      }
      return o;
    }
    case "tcdf":
    case "tinv": {
      const o = out();
      for (const k of keysOf(a0)) {
        const df = paramAt(args[1], k, ONE);
        const cdf = (t: C) => {
          const x = div(df, add(df, mul(t, t)));
          const ib = cBetaInc(scale(df, 0.5), c(0.5), x);
          return t.re >= 0 ? sub(ONE, scale(ib, 0.5)) : scale(ib, 0.5);
        };
        if (name === "tcdf") put(o, k, cdf(at(a0, k)));
        else {
          const p = at(a0, k);
          let g = (await tinv([{ "0-0": realGuess(p.re) }, { "0-0": Math.max(df.re, 0.1) }], ctx))["0-0"];
          if (!Number.isFinite(g)) g = 0;
          put(o, k, invertCdf("tinv", cdf, p, c(g!)));
        }
      }
      return o;
    }
    case "fcdf":
    case "finv": {
      const o = out();
      for (const k of keysOf(a0)) {
        const d1 = paramAt(args[1], k, ONE), d2 = paramAt(args[2], k, ONE);
        const cdf = (x: C) => {
          const z = div(mul(d1, x), add(mul(d1, x), d2));
          return cBetaInc(scale(d1, 0.5), scale(d2, 0.5), z);
        };
        if (name === "fcdf") put(o, k, cdf(at(a0, k)));
        else {
          const p = at(a0, k);
          let g = (await finv([{ "0-0": realGuess(p.re) }, { "0-0": Math.max(d1.re, 0.1) }, { "0-0": Math.max(d2.re, 0.1) }], ctx))["0-0"];
          if (!Number.isFinite(g)) g = 1;
          put(o, k, invertCdf("finv", cdf, p, c(g!)));
        }
      }
      return o;
    }

    case "binopdf":
    case "binocdf": {
      const o = out();
      for (const key of keysOf(a0)) {
        const kz = at(a0, key), nz = paramAt(args[1], key, ONE), p = paramAt(args[2], key, c(0.5));
        const wholeNumbers = kz.im === 0 && nz.im === 0;
        if (name === "binopdf") {
          if (wholeNumbers) {
            const k = Math.round(kz.re), n = Math.round(nz.re);
            put(o, key, k < 0 || k > n || n < 0 ? ZERO : mul(binomialC(c(n), c(k)), mul(cpow(p, c(k)), cpow(sub(ONE, p), c(n - k)))));
          } else {
            put(o, key, cexp(add(sub(sub(clgamma(add(nz, ONE)), clgamma(add(kz, ONE))), clgamma(add(sub(nz, kz), ONE))),
              add(mul(kz, cln(p)), mul(sub(nz, kz), cln(sub(ONE, p)))))));
          }
        } else if (wholeNumbers) {
          const k = Math.floor(kz.re), n = Math.round(nz.re);
          if (k < 0) put(o, key, ZERO);
          else if (k >= n) put(o, key, ONE);
          else {
            let s = ZERO;
            for (let i = 0; i <= k; i++) s = add(s, mul(binomialC(c(n), c(i)), mul(cpow(p, c(i)), cpow(sub(ONE, p), c(n - i)))));
            put(o, key, s);
          }
        } else {
          put(o, key, cBetaInc(sub(nz, kz), add(kz, ONE), sub(ONE, p)));
        }
      }
      return o;
    }
    case "poisscdf": {
      const o = out();
      for (const key of keysOf(a0)) {
        const kz = at(a0, key), lam = paramAt(args[1], key, ONE);
        if (kz.im === 0) {
          const k = Math.floor(kz.re);
          if (k < 0) { put(o, key, ZERO); continue; }
          let term = ONE, s = ONE;
          for (let i = 1; i <= k; i++) { term = scale(mul(term, lam), 1 / i); s = add(s, term); }
          put(o, key, mul(cexp(cneg(lam)), s));
        } else {
          put(o, key, sub(ONE, cIncGammaP(add(kz, ONE), lam)));
        }
      }
      return o;
    }

    case "arange": {
      let start = ZERO, stop: C, step = ONE;
      if (args.length <= 1) stop = firstScalar(a0, ZERO);
      else if (args.length === 2) { start = firstScalar(a0, ZERO); stop = firstScalar(args[1], ZERO); }
      else { start = firstScalar(a0, ZERO); stop = firstScalar(args[1], ZERO); step = firstScalar(args[2], ONE); }
      if (isZero(step)) return scalar(c(NaN));
      const q = div(sub(stop, start), step);
      if (Math.abs(q.im) > 1e-9 * (1 + Math.abs(q.re))) throw new Error("arange(): (stop - start) must be a real multiple of step");
      const count = Math.max(0, Math.ceil(q.re - 1e-10));
      if (count === 0) return scalar(start);
      const o = out();
      for (let k = 0; k < count; k++) put(o, `0-${k}`, add(start, scale(step, k)));
      return o;
    }
    case "logspace": {
      const start = firstScalar(a0, ZERO), stop = firstScalar(args[1], ONE);
      const n = Math.max(2, Math.round(mustBeReal("logspace", "the number of points", firstScalar(args[2], c(50)))));
      const o = out();
      for (let i = 0; i < n; i++) put(o, `0-${i}`, cpow(c(10), add(start, scale(sub(stop, start), i / (n - 1)))));
      return o;
    }
    case "meshgrid": {
      const xs = values(a0), ys = values(args[1] ?? { real: {}, imag: {} });
      const which = Math.round(mustBeReal("meshgrid", "the selector", firstScalar(args[2], ONE)));
      const o = out();
      if (!xs.length || !ys.length) return o;
      for (let i = 0; i < ys.length; i++) for (let j = 0; j < xs.length; j++) put(o, `${i}-${j}`, which === 2 ? ys[i]! : xs[j]!);
      return o;
    }
    case "rand":
    case "randmat": {
      // lower and upper may be complex: the real part is drawn between the real parts, the imaginary part between the imaginary parts.
      const fn = name === "rand" ? rand : randMat;
      const rest = args.slice(2).map((m) => ({ ...m.real }) as Matrix);
      args.slice(2).forEach((m, idx) => mustBeReal(name, idx === 0 ? "the precision" : "the size", firstScalar(m, ZERO)));
      const lo = firstScalar(a0, ZERO), hi = firstScalar(args[1], ONE);
      const re = await fn([{ "0-0": lo.re }, { "0-0": hi.re }, ...rest], ctx);
      const im = await fn([{ "0-0": lo.im }, { "0-0": hi.im }, ...rest], ctx);
      const o = out();
      for (const k of Object.keys(re)) { o.real[k] = re[k] ?? 0; o.imag[k] = im[k] ?? 0; }
      return o;
    }

    case "polyfit": {
      const order = Math.round(mustBeReal("polyfit", "the order", firstScalar(a0, ONE)));
      const xs = values(args[1] ?? a0), ys = values(args[2] ?? a0);
      const n = Math.min(xs.length, ys.length), m = order + 1;
      if (n < m) return column(Array.from({ length: m }, () => ZERO));
      const rows = xs.slice(0, n).map((x) => {
        const r: C[] = [];
        let pw = ONE;
        for (let j = 0; j < m; j++) { r.push(pw); pw = mul(pw, x); }
        return r;
      });
      const coef = lstsqC(rows, ys.slice(0, n));
      const pred = rows.map((r) => r.reduce((s, z, j) => add(s, mul(z, coef[j]!)), ZERO));
      const res = column(coef);
      res.extra = [{ "0-0": rSquaredC(ys.slice(0, n), pred) }];
      return res;
    }
    case "logfit":
    case "expfit":
    case "powerfit": {
      const xs = values(a0), ys = values(args[1] ?? a0);
      const n = Math.min(xs.length, ys.length);
      if (n < 2) return column([ZERO, ZERO]);
      const rows: C[][] = [], rhs: C[] = [];
      for (let i = 0; i < n; i++) {
        const x = xs[i]!, y = ys[i]!;
        if (name === "logfit") { if (isZero(x)) continue; rows.push([ONE, cln(x)]); rhs.push(y); }
        else if (name === "expfit") { if (isZero(y)) continue; const w = cabs(y); rows.push([c(w), scale(x, w)]); rhs.push(scale(cln(y), w)); }
        else { if (isZero(x) || isZero(y)) continue; rows.push([ONE, cln(x)]); rhs.push(cln(y)); }
      }
      if (rows.length < 2) return column([ZERO, ZERO]);
      const [p0, p1] = lstsqC(rows, rhs) as [C, C];
      let first = p0, pred: C[];
      if (name === "logfit") pred = xs.slice(0, n).map((x) => (isZero(x) ? ZERO : add(p0, mul(p1, cln(x)))));
      else if (name === "expfit") { first = cexp(p0); pred = xs.slice(0, n).map((x) => mul(first, cexp(mul(p1, x)))); }
      else { first = cexp(p0); pred = xs.slice(0, n).map((x) => mul(first, cpow(x, p1))); }
      const res = column([first, p1]);
      const used = name === "logfit" ? ys.slice(0, n).filter((_, i) => !isZero(xs[i]!)) : ys.slice(0, n);
      const usedPred = name === "logfit" ? pred.filter((_, i) => !isZero(xs[i]!)) : pred;
      res.extra = [{ "0-0": rSquaredC(used, usedPred) }];
      return res;
    }
  }
  throw new Error(`complex arguments are not supported by ${name}()`);
}
