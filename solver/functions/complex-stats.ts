import type { CMat, C } from "./complex-math";
import { c, add, sub, mul, scale, cabs, conjC } from "./complex-math";

// Statistics of complex data. Conventions follow the real functions (variance and stdev divide by n, cov by n - 1):
//   variance(z) = mean |z - mean(z)|²              (real)   = variance(re) + variance(im)
//   stdev(z)    = sqrt(variance(z))                (real)
//   cv(z)       = stdev(z) / |mean(z)|             (real)
//   cov(x, y)   = Σ (x - x̄)·conj(y - ȳ) / (n - 1)  (complex; the second argument is conjugated, as in NumPy)
//   corr(x, y)  = Σ (x - x̄)·conj(y - ȳ) / sqrt(Σ|x - x̄|² · Σ|y - ȳ|²)   (complex, magnitude at most 1)
//   mode(...)   = the most frequent complex value; when several tie, the one that appears first
// skewness and kurtosis have no single standard definition for complex data, so they stay unsupported.

export const COMPLEX_STATS_FNS = new Set(["variance", "stdev", "cv", "cov", "corr", "mode"]);

const sortedKeys = (m: CMat): string[] =>
  Object.keys({ ...m.real, ...m.imag }).sort((a, b) => {
    const [ar, ac] = a.split("-").map(Number);
    const [br, bc] = b.split("-").map(Number);
    return ar !== br ? ar - br : ac - bc;
  });
const values = (m: CMat): C[] => sortedKeys(m).map((k) => c(m.real[k] ?? 0, m.imag[k] ?? 0));
const mean = (v: C[]): C => scale(v.reduce((s, z) => add(s, z), c(0)), 1 / v.length);
const out = (z: C): CMat => ({ real: { "0-0": z.re }, imag: { "0-0": z.im } });

export function applyComplexStats(name: string, args: CMat[]): CMat {
  if (name === "mode") {
    const all = args.flatMap(values);
    const count = new Map<string, { n: number; z: C }>();
    for (const z of all) {
      const key = `${z.re}|${z.im}`;
      const e = count.get(key);
      if (e) e.n++; else count.set(key, { n: 1, z });
    }
    let best: { n: number; z: C } | undefined;
    for (const e of count.values()) if (!best || e.n > best.n) best = e;
    return out(best?.z ?? c(0));
  }
  const x = values(args[0] ?? { real: {}, imag: {} });
  const n = x.length;
  if (name === "variance" || name === "stdev" || name === "cv") {
    const m = mean(x);
    const variance = x.reduce((s, z) => s + cabs(sub(z, m)) ** 2, 0) / n;
    if (name === "variance") return out(c(variance));
    const sd = Math.sqrt(variance);
    return out(c(name === "stdev" ? sd : sd / cabs(m)));
  }
  if (name === "cov" || name === "corr") {
    const y = args[1] ? values(args[1]) : x;
    const k = Math.min(n, y.length);
    if (k < 2) return out(c(NaN));
    const mx = mean(x.slice(0, k)), my = mean(y.slice(0, k));
    let num = c(0), dx2 = 0, dy2 = 0;
    for (let i = 0; i < k; i++) {
      const dx = sub(x[i], mx), dy = sub(y[i], my);
      num = add(num, mul(dx, conjC(dy)));
      dx2 += cabs(dx) ** 2;
      dy2 += cabs(dy) ** 2;
    }
    if (name === "cov") return out(scale(num, 1 / (k - 1)));
    const denom = Math.sqrt(dx2 * dy2);
    return out(denom === 0 ? c(0) : scale(num, 1 / denom));
  }
  throw new Error(`complex arguments are not supported by ${name}()`);
}
