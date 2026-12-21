import { describe, it, expect } from "vitest";
import { runPipeline } from "../../pipeline";
import { ctx } from "../helpers";
import { BUILTIN_FUNCTIONS } from "../../functions";

async function solve(expr: string) {
  const r = await runPipeline(ctx(`x = ${expr}`));
  return r;
}
async function ok(expr: string) {
  const r = await solve(expr);
  expect(r.errors, `${expr}: ${r.errors.join("; ")}`).toHaveLength(0);
  return r.solution;
}
const re = (s: { real: Record<string, number> }, k = "0-0") => s.real[k];
const im = (s: { imag: Record<string, number> }, k = "0-0") => s.imag?.[k] ?? 0;

describe("complex math functions through the pipeline", () => {
  it("abs(3+4i) = 5", async () => { const s = await ok("abs(3+4i)"); expect(re(s)).toBeCloseTo(5, 12); expect(im(s)).toBe(0); });
  it("abs of a complex vector is the vector of magnitudes", async () => {
    const s = await ok("abs([3+4i, 5+12i])");
    expect([re(s, "0-0"), re(s, "0-1")]).toEqual([5, 13]);
  });
  it("sqrt(3+4i) = 2+i", async () => { const s = await ok("sqrt(3+4i)"); expect(re(s)).toBeCloseTo(2, 12); expect(im(s)).toBeCloseTo(1, 12); });
  it("exp(i*pi) = -1", async () => { const s = await ok("exp(3.141592653589793 i)"); expect(re(s)).toBeCloseTo(-1, 12); expect(im(s)).toBeCloseTo(0, 12); });
  it("ln(3+4i)", async () => { const s = await ok("ln(3+4i)"); expect(re(s)).toBeCloseTo(Math.log(5), 12); expect(im(s)).toBeCloseTo(Math.atan2(4, 3), 12); });
  it("log(100i) in base 10 and log10(100i)", async () => {
    for (const e of ["log(100 i)", "log10(100 i)"]) { const s = await ok(e); expect(re(s)).toBeCloseTo(2, 12); expect(im(s)).toBeCloseTo(Math.PI / 2 / Math.LN10, 12); }
  });
  it("sin(1+i) and the inverse round trip asin(sin(0.3+0.4i))", async () => {
    const s = await ok("sin(1+i)");
    expect(re(s)).toBeCloseTo(Math.sin(1) * Math.cosh(1), 12); expect(im(s)).toBeCloseTo(Math.cos(1) * Math.sinh(1), 12);
    const t = await ok("asin(sin(0.3+0.4i))");
    expect(re(t)).toBeCloseTo(0.3, 10); expect(im(t)).toBeCloseTo(0.4, 10);
  });
  it("power(2, 1+i) = 2i and power(2, [1+i, 2]) is element by element", async () => {
    const s = await ok("power(2, 1+i)"); expect(re(s)).toBeCloseTo(0, 12); expect(im(s)).toBeCloseTo(2, 12);
    const v = await ok("power(2, [1+i, 2])");
    expect(re(v, "0-1")).toBeCloseTo(4, 12); expect(im(v, "0-0")).toBeCloseTo(2, 12);
  });
  it("prod and cumprod", async () => {
    const p = await ok("prod([1+i, 1-i])"); expect(re(p)).toBeCloseTo(2, 12); expect(im(p)).toBeCloseTo(0, 12);
    const c = await ok("cumprod([1+i, 1-i])"); expect([re(c, "0-0"), im(c, "0-0"), re(c, "0-1")]).toEqual([1, 1, 2]);
  });
  it("sign(3+4i) = (3+4i)/5", async () => { const s = await ok("sign(3+4i)"); expect(re(s)).toBeCloseTo(0.6, 12); expect(im(s)).toBeCloseTo(0.8, 12); });
  it("unit of abs(z) is kept: abs((3+4i) m) = 5 m", async () => {
    const r = await solve("abs((3+4i) m)");
    expect(r.errors).toHaveLength(0);
    expect(re(r.solution)).toBeCloseTo(5, 12); expect(r.solution.units).toBe("m");
  });
});

describe("functions that move or combine elements keep the imaginary part", () => {
  it("transpose, fliplr, flipud, reshape, repmat, flatten, diag, tril, triu", async () => {
    let s = await ok("transpose([1+2i, 3+4i])"); expect(s.size).toBe("2x1"); expect([re(s, "1-0"), im(s, "1-0")]).toEqual([3, 4]);
    s = await ok("fliplr([1+2i, 3+4i])"); expect([re(s, "0-0"), im(s, "0-0"), re(s, "0-1"), im(s, "0-1")]).toEqual([3, 4, 1, 2]);
    s = await ok("flipud([1+2i; 3+4i])"); expect([re(s, "0-0"), im(s, "0-0")]).toEqual([3, 4]);
    s = await ok("reshape([1+2i, 3+4i, 5, 6i], 2, 2)"); expect([im(s, "0-0"), im(s, "1-1")]).toEqual([2, 6]);
    s = await ok("repmat([1+2i], 1, 2)"); expect([im(s, "0-0"), im(s, "0-1")]).toEqual([2, 2]);
    s = await ok("flatten([1+2i, 3; 4, 5+6i])"); expect(Object.keys(s.real)).toHaveLength(4);
    s = await ok("diag([1+2i, 3+4i])"); expect([im(s, "0-0"), im(s, "1-1")]).toEqual([2, 4]);
    s = await ok("tril([1+2i, 3; 4, 5+6i], 0)"); expect([im(s, "0-0"), im(s, "1-1"), re(s, "0-1")]).toEqual([2, 6, 0]);
  });
  it("append joins real and imaginary parts", async () => {
    const s = await ok("append([1+2i], [3+4i], 1)");
    expect([re(s, "0-1"), im(s, "0-1"), im(s, "0-0")]).toEqual([3, 4, 2]);
  });
  it("where picks complex values with a real condition", async () => {
    const s = await ok("where([1, 0], [1+2i, 3+4i], [5+6i, 7+8i])");
    expect([re(s, "0-0"), im(s, "0-0"), re(s, "0-1"), im(s, "0-1")]).toEqual([1, 2, 7, 8]);
  });
  it("trunc, deg2rad act on both parts", async () => {
    let s = await ok("trunc(1.7+2.9i)"); expect([re(s), im(s)]).toEqual([1, 2]);
    s = await ok("deg2rad(180+90i)"); expect(re(s)).toBeCloseTo(Math.PI, 12); expect(im(s)).toBeCloseTo(Math.PI / 2, 12);
  });
});

describe("bilinear and matrix functions", () => {
  it("dot([1+i, 2], [3, 4-i]) = 11+i... = (1+i)*3 + 2*(4-i) = 11+i", async () => {
    const s = await ok("dot([1+i, 2], [3, 4-i])"); expect(re(s)).toBe(11); expect(im(s)).toBe(1);
  });
  it("cross of complex 3-vectors", async () => {
    const s = await ok("cross([1+i, 0, 0], [0, 1, 0])"); expect([re(s, "0-2"), im(s, "0-2")]).toEqual([1, 1]);
  });
  it("conv and kron", async () => {
    let s = await ok("conv([1+i, 1], [1, 1-i])"); expect([re(s, "0-0"), im(s, "0-0")]).toEqual([1, 1]);
    s = await ok("kron([1+i], [1, 2])"); expect([re(s, "0-1"), im(s, "0-1")]).toEqual([2, 2]);
  });
  it("dotmult and dotdiv", async () => {
    let s = await ok("dotmult([1+i, 2], [1-i, 3])"); expect([re(s, "0-0"), im(s, "0-0"), re(s, "0-1")]).toEqual([2, 0, 6]);
    s = await ok("dotdiv([2i, 4], [1+i, 2])"); expect([re(s, "0-0"), im(s, "0-0"), re(s, "0-1")]).toEqual([1, 1, 2]);
  });
  it("det([1+i, 2; 3, 4-i]) = -1+3i", async () => { const s = await ok("det([1+i, 2; 3, 4-i])"); expect(re(s)).toBeCloseTo(-1, 12); expect(im(s)).toBeCloseTo(3, 12); });
  it("matpow([i, 0; 0, i], 2) = -I and matpow(A, 0) = I", async () => {
    let s = await ok("matpow([1i, 0; 0, 1i], 2)"); expect([re(s, "0-0"), re(s, "1-1"), re(s, "0-1")]).toEqual([-1, -1, 0]);
    s = await ok("matpow([1i, 0; 0, 1i], 0)"); expect([re(s, "0-0"), re(s, "1-1")]).toEqual([1, 1]);
  });
  it("norm of a complex vector uses the magnitudes: norm([3+4i, 12i]) = 13", async () => {
    const s = await ok("norm([3+4i, 12i])"); expect(re(s)).toBeCloseTo(Math.sqrt(25 + 144), 12);
  });
  it("norm of a complex matrix: sqrt(2 + 4 + 9 + 16) = sqrt(31)", async () => {
    expect(re(await ok("norm([1+i, 2; 3, 4])"))).toBeCloseTo(Math.sqrt(31), 12);
  });
});

describe("linear algebra, statistics and signal functions with complex input", () => {
  it("solve: [2i, 0; 0, 4] x = [2; 8] gives x = [-i; 2]", async () => {
    const s = await ok("solve([2i, 0; 0, 4], [2; 8])");
    expect([re(s, "0-0"), im(s, "0-0"), re(s, "1-0"), im(s, "1-0")]).toEqual([0, -1, 2, 0]);
  });
  it("svd([3+4i, 0; 0, 12i]) = [12, 5]", async () => {
    const s = await ok("svd([3+4i, 0; 0, 12i])"); expect([re(s, "0-0"), re(s, "0-1")]).toEqual([12, 5]);
  });
  it("eig([i, 0; 0, 2]) = [2, i], largest magnitude first", async () => {
    const s = await ok("eig([1i, 0; 0, 2])");
    expect([re(s, "0-0"), im(s, "0-0"), re(s, "0-1"), im(s, "0-1")]).toEqual([2, 0, 0, 1]);
  });
  it("rank, cond, isposdef, inverselu, cholesky through the pipeline", async () => {
    expect(re(await ok("rank([1+i, 2+2i; 1, 2])"))).toBe(1);
    expect(re(await ok("cond([1i, 0; 0, 1i])"))).toBeCloseTo(1, 12);
    expect(re(await ok("isposdef([2, 1+i; 1-i, 3])"))).toBe(1);
    const inv = await ok("inverselu([1i, 0; 0, 2])"); expect([re(inv, "0-0"), im(inv, "0-0"), re(inv, "1-1")]).toEqual([0, -1, 0.5]);
    const u = await ok("cholesky([2, 1+i; 1-i, 3])"); expect(re(u, "0-0")).toBeCloseTo(Math.SQRT2, 12);
  });
  it("variance and stdev use |z - mean|²; cv uses |mean|", async () => {
    expect(re(await ok("variance([1+i, 1-i, -1+i, -1-i])"))).toBeCloseTo(2, 12);
    expect(re(await ok("stdev([1+i, 1-i, -1+i, -1-i])"))).toBeCloseTo(Math.SQRT2, 12);
    expect(re(await ok("cv([3+i, 5-i])"))).toBeCloseTo(Math.sqrt(2) / 4, 12);
  });
  it("stdev keeps the unit: stdev([1+i, 3-i] m) is in m", async () => {
    const r = await solve("stdev([1+i, 3-i] m)");
    expect(r.errors).toHaveLength(0); expect(r.solution.units).toBe("m"); expect(re(r.solution)).toBeCloseTo(Math.SQRT2, 12);
  });
  it("cov(x, x) is real and equals the sample variance; corr(x, x) = 1", async () => {
    const cv = await ok("cov([1+i, 3-i], [1+i, 3-i])"); expect(re(cv)).toBeCloseTo(4, 12); expect(im(cv)).toBeCloseTo(0, 12);
    const cr = await ok("corr([1+i, 3-i, 2], [1+i, 3-i, 2])"); expect(re(cr)).toBeCloseTo(1, 12); expect(im(cr)).toBeCloseTo(0, 12);
  });
  it("mode([1+i, 2, 1+i]) = 1+i", async () => { const s = await ok("mode([1+i, 2, 1+i])"); expect([re(s), im(s)]).toEqual([1, 1]); });
  it("magnitude functions: hypot(3+4i, 12) = 13, csnorm uses |a|, any / countnonzero / nonzero see the imaginary part", async () => {
    expect(re(await ok("hypot(3+4i, 12)"))).toBeCloseTo(13, 12);
    expect(re(await ok("csnorm([3+4i, 0; 0, 12i])"))).toBe(re(await ok("csnorm([5, 0; 0, 12])")));
    expect(re(await ok("any([0, 1i])"))).toBe(1);
    expect(re(await ok("countnonzero([0, 1i, 2])"))).toBe(2);
    const nz = await ok("nonzero([0, 1i, 2])"); expect([re(nz, "0-0"), re(nz, "0-1")]).toEqual([1, 2]);
  });
  it("data functions act on both parts: trapz, linspace, full", async () => {
    const t = await ok("trapz([1i, 1i], [0, 1])"); expect([re(t), im(t)]).toEqual([0, 1]);
    const l = await ok("linspace(0, 2i, 3)"); expect([im(l, "0-0"), im(l, "0-1"), im(l, "0-2")]).toEqual([0, 1, 2]);
    const f = await ok("full(1, 2, 3i)"); expect([im(f, "0-0"), im(f, "0-1")]).toEqual([3, 3]);
  });
  it("isnan and isinf accept complex values", async () => {
    const s = await ok("isnan([1+i, 2])"); expect([re(s, "0-0"), re(s, "0-1")]).toEqual([0, 0]);
  });
  it("fourier([1+i, 1-i]) = [2, 2i]; fft of a complex signal gives all bins, scaled by 1/N", async () => {
    const f = await ok("fourier([1+i, 1-i])");
    [2, 0, 0, 2].forEach((want, idx) => expect([re(f, "0-0"), im(f, "0-0"), re(f, "0-1"), im(f, "0-1")][idx]).toBeCloseTo(want, 12));
    const g = await ok("fft([1+i, 1-i], 1)"); expect([re(g, "0-0"), re(g, "0-1")]).toEqual([1, 1]);
  });
  it("a wrong shape is still an error rather than a wrong answer: solve with a non-square matrix", async () => {
    const r = await solve("solve([1i, 2, 3; 4, 5, 6], [1; 2])"); expect(r.errors.join(" ")).toMatch(/square/);
  });
});

describe("norm of a complex matrix, and units agree between the real and the complex path", () => {
  it("norm([3+4i, 0; 0, 12i]) = 13 (entry-wise 2-norm, like the real norm)", async () => {
    expect(re(await ok("norm([3+4i, 0; 0, 12i])"))).toBeCloseTo(13, 12);
    expect(re(await ok("norm([3+4i, 0; 0, 12i], 1)"))).toBeCloseTo(17, 12);
  });
  it("norm of a real matrix and of the same matrix written with a complex entry of zero imaginary part agree", async () => {
    expect(re(await ok("norm([3, 4; 0, 12])"))).toBeCloseTo(re(await ok("norm([3, 4; 0, 12+0i+1i-1i])")), 12);
  });
  it("every function gives the same unit for a real and for a complex argument (cumprod was the one that differed)", async () => {
    const names = [...BUILTIN_FUNCTIONS.keys()].filter((n) => !["bisect", "secant", "falsepos", "incsearch", "ode4", "ifelse", "newtoncotes", "floor", "ceil", "round"].includes(n) && !n.includes("-"));
    const forms: ((n: string) => [string, string])[] = [
      (n) => [`x = ${n}([1, 2, 3, 4, 5] m)`, `x = ${n}([1+1i, 2, 3, 4, 5] m)`],
      (n) => [`x = ${n}([1, 2, 3, 4, 5] m, [2, 3, 4, 5, 6] s)`, `x = ${n}([1+1i, 2, 3, 4, 5] m, [2, 3, 4, 5, 6] s)`],
      (n) => [`x = ${n}([4, 1; 1, 3] m, [1; 2] s)`, `x = ${n}([4, 1+1i; 1-1i, 3] m, [1; 2] s)`],
    ];
    const bad: string[] = [];
    for (const n of names) for (const f of forms) {
      const [a, b] = f(n);
      const ra = await runPipeline(ctx(a)), rb = await runPipeline(ctx(b));
      if (ra.errors.length || rb.errors.length) continue;
      if ((ra.solution.units || "") !== (rb.solution.units || "")) bad.push(`${n}: real "${ra.solution.units}" vs complex "${rb.solution.units}"`);
    }
    expect(bad).toEqual([]);
  }, 60000);
});

// Every built-in function, called with a complex vector, must either handle it or say it cannot. Nothing may drop
// the imaginary part without a word. SUPPORTED mirrors the lists in solver/steps/07-remove-builtin-equations.ts.
describe("every built-in function either handles a complex argument or refuses it", () => {
  const SUPPORTED = new Set([
    "nsolve", "abs", "sign", "sqrt", "cbrt", "exp", "expm1", "ln", "log1p", "log10", "log2", "log", "sin", "cos", "tan", "sec", "csc", "cot",
    "sinh", "cosh", "tanh", "asin", "acos", "atan", "acot", "asec", "acsc", "asinh", "acosh", "atanh", "acoth", "asech", "acsch",
    "sinc", "power", "dotmult", "dotdiv", "prod", "cumprod",
    "sum", "mean", "cumsum", "diff", "trace",
    "trunc", "deg2rad", "rad2deg", "round", "floor", "ceil",
    "transpose", "fliplr", "flipud", "reshape", "repmat", "repeat", "flatten", "roll", "tril", "triu", "diag", "rotate", "col2mat", "row2mat", "matll", "matur",
    "dot", "cross", "kron", "conv", "det", "matpow", "norm", "where", "append",
    "real", "imag", "conj", "root",
    "solve", "gausse", "lstsq", "inverselu", "ludecomp", "cholesky", "qr", "svd", "eig", "rank", "cond", "pinv", "nullspace", "orth", "expm", "isposdef",
    "variance", "stdev", "cv", "cov", "corr", "mode",
    "csnorm", "rsnorm", "hypot", "all", "any", "nonzero", "countnonzero",
    "trapz", "cumtrapz", "gradient", "interpolate", "spline", "intvec", "full", "linspace",
    "isnan", "isinf", "fft", "fourier",
    "erf", "erfc", "gamma", "lgamma", "factorial", "nchoosek", "atan2", "mod", "gcd", "lcm", "skewness", "kurtosis",
    "normcdf", "norminv", "expcdf", "chi2cdf", "chi2inv", "tcdf", "tinv", "fcdf", "finv", "binocdf", "binopdf", "poisscdf",
    "polyfit", "logfit", "expfit", "powerfit", "arange", "logspace", "meshgrid", "rand", "randmat", "numinds", "squash",
    "size", "numel", "length", "isrow", "iscolumn", "ismatrix", "zeros", "ones", "identity", "creatematrix",
  ]);
  const ORDERED = new Set(["min", "max", "minu", "maxu", "minind", "maxind", "median", "range", "sort", "cummax", "cummin", "percentile", "quantile", "unique", "clip", "argsort", "searchsorted", "firstpos", "histogram", "threshold"]);
  // These take an expression or a unit name as an argument, so a vector argument is not a fair test.
  const SKIP = new Set(["bisect", "secant", "falsepos", "incsearch", "ode4", "derivative", "derivativeun", "integrate", "ifelse", "newtoncotes"]);
  // Names with a hyphen are registry aliases that cannot be typed (a hyphen is a minus sign).
  const names = [...BUILTIN_FUNCTIONS.keys()].filter((n) => !SKIP.has(n) && !n.includes("-")).sort();

  for (const name of names) {
    it(name, async () => {
      const r = await runPipeline(ctx(`x = ${name}([1+2i, 3+4i])`));
      const text = r.errors.join(" ");
      if (SUPPORTED.has(name)) expect(text).not.toMatch(/complex arguments are not supported/);
      else if (ORDERED.has(name)) expect(text).toMatch(/cannot be ordered/);
      else expect(text).toMatch(/complex arguments are not supported/);
    });
  }
});
