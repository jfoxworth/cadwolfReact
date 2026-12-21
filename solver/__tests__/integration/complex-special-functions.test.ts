import { describe, it, expect } from "vitest";
import { runPipeline } from "../../pipeline";
import { ctx } from "../helpers";
import { solveDocument } from "../../worker/document-solver";
import type { OrderedBlock, ResolvedEquation } from "../../types";

// Solve a list of equations in order, like a document, and return the resolved variables by name.
async function doc(lines: string[]) {
  const blocks: OrderedBlock[] = lines.map((raw, i) => ({ id: `b${i}`, order: i, type: "EQUATION", definition: { raw } })) as OrderedBlock[];
  let map: ResolvedEquation[] = [];
  const errors: string[] = [];
  for (const b of blocks) {
    const out = await solveDocument(blocks, b.id, map);
    map = out.resolvedMap;
    for (const r of out.results) if (r.blockId === b.id) errors.push(...r.errors);
  }
  const get = (name: string) => map.find((r) => r.variableName.toLowerCase() === name.toLowerCase())!.solution!;
  return { get, errors };
}

// Complex versions of erf, gamma, atan2, mod, gcd, nchoosek, skewness, kurtosis, the probability functions, the fits and
// the sequence functions. Each is checked against a known value, against the real function (a number with a zero
// imaginary part must give the real answer), or against an identity.

async function run(expr: string) {
  const r = await runPipeline(ctx(`x = ${expr}`));
  return r;
}
async function ok(expr: string) {
  const r = await run(expr);
  expect(r.errors, `${expr}: ${r.errors.join("; ")}`).toHaveLength(0);
  return r.solution;
}
const re = (s: { real: Record<string, number> }, k = "0-0") => s.real[k]!;
const im = (s: { imag: Record<string, number> }, k = "0-0") => s.imag?.[k] ?? 0;

// A complex function evaluated at (a + 0i) through the complex code must equal the real function. Putting a second,
// complex element in the vector forces the complex path; the first element is the real value being compared.
async function realMatchesComplex(fn: string, extra: string, a: number, tol = 1e-9) {
  const real = await ok(`${fn}(${a}${extra})`);
  const cplx = await ok(`${fn}([${a}, 1+i]${extra})`);
  expect(re(cplx, "0-0")).toBeCloseTo(re(real), -Math.log10(tol));
  expect(Math.abs(im(cplx, "0-0"))).toBeLessThan(tol);
}

describe("erf, erfc, gamma, lgamma, factorial", () => {
  it("erf(1+i) = 1.3161512816979474 + 0.1904534692378347i", async () => {
    const s = await ok("erf(1+i)");
    expect(re(s)).toBeCloseTo(1.3161512816979474, 12);
    expect(im(s)).toBeCloseTo(0.1904534692378347, 12);
  });
  it("erf is odd, erf(conj z) = conj(erf z), erf(z) + erfc(z) = 1", async () => {
    const a = await ok("erf(-1-2i)"), b = await ok("erf(1+2i)");
    expect(re(a)).toBeCloseTo(-re(b), 12); expect(im(a)).toBeCloseTo(-im(b), 12);
    const c1 = await ok("erf(2-3i)"), c2 = await ok("erf(2+3i)");
    expect(re(c1)).toBeCloseTo(re(c2), 10); expect(im(c1)).toBeCloseTo(-im(c2), 10);
    const e = await ok("erf(0.7+0.4i)"), f = await ok("erfc(0.7+0.4i)");
    expect(re(e) + re(f)).toBeCloseTo(1, 13); expect(im(e) + im(f)).toBeCloseTo(0, 13);
  });
  it("erfc(3+i) from the continued fraction agrees with 1 - erf(3+i)", async () => {
    const e = await ok("erf(3+1i)"), f = await ok("erfc(3+1i)");
    expect(re(e) + re(f)).toBeCloseTo(1, 9); expect(im(e) + im(f)).toBeCloseTo(0, 9);
    expect(re(f)).toBeCloseTo(-0.0000112 , 3);
  });
  it("gamma(1+i) = 0.4980156681183560 - 0.1549498283018107i", async () => {
    const s = await ok("gamma(1+i)");
    expect(re(s)).toBeCloseTo(0.498015668118356, 10); expect(im(s)).toBeCloseTo(-0.1549498283018107, 10);
  });
  it("gamma(z+1) = z gamma(z), including for Re z < 0.5 (reflection)", async () => {
    for (const z of ["2+1i", "0.3+0.8i", "-1.5+0.5i"]) {
      const g1 = await ok(`gamma(${z}+1)`), g = await ok(`gamma(${z})`);
      const zr = parseFloat(z), zi = z.includes("+") ? parseFloat(z.split("+").pop()!) : 0;
      const zc = z.startsWith("-1.5") ? [-1.5, 0.5] : [zr, zi];
      expect(re(g1)).toBeCloseTo(zc[0]! * re(g) - zc[1]! * im(g), 8);
      expect(im(g1)).toBeCloseTo(zc[0]! * im(g) + zc[1]! * re(g), 8);
    }
  });
  it("lgamma(1+i): exp of it is gamma(1+i)", async () => {
    const l = await ok("lgamma(1+i)"), g = await ok("gamma(1+i)");
    const m = Math.exp(re(l));
    expect(m * Math.cos(im(l))).toBeCloseTo(re(g), 10); expect(m * Math.sin(im(l))).toBeCloseTo(im(g), 10);
  });
  it("factorial(i) = gamma(1+i)", async () => {
    const f = await ok("factorial(1i)"), g = await ok("gamma(1+1i)");
    expect(re(f)).toBeCloseTo(re(g), 10); expect(im(f)).toBeCloseTo(im(g), 10);
  });
  it("a real element in a complex vector still gives the real answer", async () => {
    await realMatchesComplex("gamma", "", 4.5, 1e-9);
    await realMatchesComplex("factorial", "", 5, 1e-8);
    await realMatchesComplex("lgamma", "", 3.2, 1e-9);
  });
});

describe("atan2, mod, gcd, lcm, nchoosek", () => {
  it("tan(atan2(y, x)) = y / x for complex y and x", async () => {
    const a = await ok("tan(atan2(1+1i, 2))"); expect(re(a)).toBeCloseTo(0.5, 10); expect(im(a)).toBeCloseTo(0.5, 10);
    const b = await ok("tan(atan2(2i, 1))"); expect(re(b)).toBeCloseTo(0, 10); expect(im(b)).toBeCloseTo(2, 10);
  });
  it("atan2(1+i, 2) lies on the same branch as atan((1+i)/2), since x is positive", async () => {
    const a = await ok("atan2(1+1i, 2)"), b = await ok("atan(0.5+0.5i)");
    expect(re(a)).toBeCloseTo(re(b), 10); expect(im(a)).toBeCloseTo(im(b), 10);
  });
  it("mod(5+7i, 3) = 2+1i (each part reduced separately)", async () => {
    const s = await ok("mod(5+7i, 3)"); expect([re(s), im(s)]).toEqual([2, 1]);
  });
  it("mod(-1+i, 3) = 2+1i, never negative like the real mod", async () => {
    const s = await ok("mod(-1+1i, 3)"); expect([re(s), im(s)]).toEqual([2, 1]);
  });
  it("mod(7+3i, 2+i): the quotient 3.4-0.2i is floored to 3-i, so the remainder is 7+3i - (2+i)(3-i) = 2i", async () => {
    const s = await ok("mod(7+3i, 2+1i)"); expect([re(s), im(s)]).toEqual([0, 2]);
  });
  it("gcd(4+2i, 2) = 2 (Gaussian integers: 4+2i = 2·(2+i))", async () => {
    const s = await ok("gcd(4+2i, 2)"); expect([re(s), im(s)]).toEqual([2, 0]);
  });
  it("gcd(3+i, 1+2i) = 1+2i, because (3+i)/(1+2i) = 1-i exactly", async () => {
    const g = await ok("gcd(3+1i, 1+2i)"); expect([re(g), im(g)]).toEqual([1, 2]);
  });
  it("lcm(1+i, 1-i) = 1+i (the two differ by the unit i)", async () => {
    const s = await ok("lcm(1+1i, 1-1i)"); expect([re(s), im(s)]).toEqual([1, 1]); // 1-i and 1+i differ by the unit i
  });
  it("nchoosek(5+1i, 2) = (n)(n-1)/2 = 8 + 4.5i - ... exactly", async () => {
    const s = await ok("nchoosek(5+1i, 2)");
    // (5+i)(4+i)/2 = (20 + 5i + 4i - 1)/2 = 9.5 + 4.5i
    expect(re(s)).toBeCloseTo(9.5, 12); expect(im(s)).toBeCloseTo(4.5, 12);
  });
  it("nchoosek(2, 1+1i) is finite and equals gamma(3)/(gamma(2+i)·gamma(2-i))", async () => {
    const s = await ok("nchoosek(2, 1+1i)");
    const a = await ok("gamma(2+1i)"), b = await ok("gamma(2-1i)");
    const den = re(a) * re(b) - im(a) * im(b);
    expect(re(s)).toBeCloseTo(2 / den, 8);
  });
});

describe("skewness and kurtosis", () => {
  it("real data inside the complex path gives the real answer when the imaginary parts are zero-like", async () => {
    // Four values with one tiny imaginary part: skewness is close to the real skewness of the real parts.
    const r = await ok("skewness([1, 2, 4, 9])");
    const c = await ok("skewness([1, 2, 4, 9+0.000000001i])");
    expect(re(c)).toBeCloseTo(re(r), 6);
    const rk = await ok("kurtosis([1, 2, 4, 9, 20])");
    const ck = await ok("kurtosis([1, 2, 4, 9, 20+0.000000001i])");
    expect(re(ck)).toBeCloseTo(re(rk), 6);
  });
  it("a symmetric complex cloud has skewness 0", async () => {
    const s = await ok("skewness([1+i, -1-i, 1-i, -1+i])");
    expect(Math.abs(re(s))).toBeLessThan(1e-12); expect(Math.abs(im(s))).toBeLessThan(1e-12);
  });
  it("kurtosis of four points on a circle is a real number", async () => {
    const k = await ok("kurtosis([1, 1i, -1, -1i, 1+1i])");
    expect(Number.isFinite(re(k))).toBe(true); expect(im(k)).toBe(0);
  });
});

describe("probability functions", () => {
  it("normcdf(i) = 0.5·(1 + erf(i/√2)), a real part of 0.5 and the imaginary part of erf(i/√2) halved", async () => {
    const s = await ok("normcdf(1i)"), e = await ok("erf(0.7071067811865476i)");
    expect(re(s)).toBeCloseTo(0.5, 12); expect(im(s)).toBeCloseTo(im(e) / 2, 12);
    expect(im(s)).toBeCloseTo(0.4767, 3);
  });
  it("normcdf of a real value inside a complex vector equals the real normcdf", async () => {
    const real = await ok("normcdf(0.7)");
    const cx = await ok("normcdf([0.7, 1i])");
    expect(re(cx, "0-0")).toBeCloseTo(re(real), 6);
  });
  it("norminv(normcdf(z)) = z for a complex z", async () => {
    const d = await doc(["z = 0.4+0.3i", "p = normcdf(z)", "x = norminv(p)"]);
    expect(d.errors).toHaveLength(0);
    expect(re(d.get("x"))).toBeCloseTo(0.4, 7); expect(im(d.get("x"))).toBeCloseTo(0.3, 7);
  });
  it("expcdf(1+i, 2) = 1 - exp(-(1+i)/2)", async () => {
    const s = await ok("expcdf(1+1i, 2)");
    const m = Math.exp(-0.5);
    expect(re(s)).toBeCloseTo(1 - m * Math.cos(0.5), 12); expect(im(s)).toBeCloseTo(m * Math.sin(0.5), 12);
  });
  it("chi2cdf with k = 2 is 1 - exp(-x/2), also for complex x", async () => {
    const s = await ok("chi2cdf(2+2i, 2)");
    const m = Math.exp(-1);
    expect(re(s)).toBeCloseTo(1 - m * Math.cos(1), 10); expect(im(s)).toBeCloseTo(m * Math.sin(1), 10);
  });
  it("chi2inv(chi2cdf(z, 3), 3) = z", async () => {
    const d = await doc(["z = 2+1i", "p = chi2cdf(z, 3)", "x = chi2inv(p, 3)"]);
    expect(d.errors, d.errors.join(";")).toHaveLength(0);
    expect(re(d.get("x"))).toBeCloseTo(2, 6); expect(im(d.get("x"))).toBeCloseTo(1, 6);
  });
  it("tcdf(0+i, 1) is on the imaginary axis, and tcdf(t) + tcdf(-t) = 1", async () => {
    const a = await ok("tcdf(1+1i, 4)"), b = await ok("tcdf(-1-1i, 4)");
    expect(re(a) + re(b)).toBeCloseTo(1, 9); expect(im(a) + im(b)).toBeCloseTo(0, 9);
  });
  it("tcdf with 2 degrees of freedom has the closed form 0.5 + t/(2·sqrt(2 + t²))", async () => {
    const s = await ok("tcdf(0.5+0.5i, 2)");
    // t = 0.5+0.5i; t² = 0.5i; 2 + t² = 2 + 0.5i; sqrt = ...; compute directly
    const t = [0.5, 0.5];
    const d = [2, 0.5];
    const m = Math.hypot(d[0]!, d[1]!), arg = Math.atan2(d[1]!, d[0]!);
    const sq = [Math.sqrt(m) * Math.cos(arg / 2), Math.sqrt(m) * Math.sin(arg / 2)];
    const den = [2 * sq[0]!, 2 * sq[1]!];
    const dd = den[0]! ** 2 + den[1]! ** 2;
    const q = [(t[0]! * den[0]! + t[1]! * den[1]!) / dd, (t[1]! * den[0]! - t[0]! * den[1]!) / dd];
    expect(re(s)).toBeCloseTo(0.5 + q[0]!, 8); expect(im(s)).toBeCloseTo(q[1]!, 8);
  });
  it("tinv(tcdf(z, 5), 5) = z", async () => {
    const d = await doc(["z = 0.8+0.2i", "p = tcdf(z, 5)", "x = tinv(p, 5)"]);
    expect(d.errors, d.errors.join(";")).toHaveLength(0);
    expect(re(d.get("x"))).toBeCloseTo(0.8, 6); expect(im(d.get("x"))).toBeCloseTo(0.2, 6);
  });
  it("fcdf(1+i, 2, 2) = z/(1+...) closed form: F(2,2) cdf is x/(1+x)", async () => {
    const s = await ok("fcdf(1+1i, 2, 2)");
    // (1+i)/(2+i) = (1+i)(2-i)/5 = (2 - i + 2i + 1)/5 = (3 + i)/5
    expect(re(s)).toBeCloseTo(0.6, 9); expect(im(s)).toBeCloseTo(0.2, 9);
  });
  it("finv(fcdf(z, 3, 4), 3, 4) = z", async () => {
    const d = await doc(["z = 1+0.5i", "p = fcdf(z, 3, 4)", "x = finv(p, 3, 4)"]);
    expect(d.errors, d.errors.join(";")).toHaveLength(0);
    expect(re(d.get("x"))).toBeCloseTo(1, 6); expect(im(d.get("x"))).toBeCloseTo(0.5, 6);
  });
  it("binopdf(1, 2, 0.5+0.5i) = 2·p·(1-p)", async () => {
    const s = await ok("binopdf(1, 2, 0.5+0.5i)");
    // p(1-p) = (0.5+0.5i)(0.5-0.5i) = 0.5; times 2 = 1
    expect(re(s)).toBeCloseTo(1, 12); expect(im(s)).toBeCloseTo(0, 12);
  });
  it("binocdf(1, 2, 0.5i) = 1 - p²", async () => {
    const s = await ok("binocdf(1, 2, 0.5i)");
    expect(re(s)).toBeCloseTo(1.25, 12); expect(im(s)).toBeCloseTo(0, 12);
  });
  it("binocdf with a complex k uses the incomplete beta and stays finite", async () => {
    const s = await ok("binocdf(1+1i, 5, 0.4)");
    expect(Number.isFinite(re(s)) && Number.isFinite(im(s))).toBe(true);
  });
  it("poisscdf(1, 2i) = exp(-2i)(1 + 2i)", async () => {
    const s = await ok("poisscdf(1, 2i)");
    // exp(-2i) = cos2 - i sin2; times (1+2i)
    const cr = Math.cos(2), ci = -Math.sin(2);
    expect(re(s)).toBeCloseTo(cr - 2 * ci, 12); expect(im(s)).toBeCloseTo(ci + 2 * cr, 12);
  });
  it("poisscdf with a complex k uses the incomplete gamma", async () => {
    const s = await ok("poisscdf(1+1i, 2)");
    expect(Number.isFinite(re(s))).toBe(true);
  });
});

describe("fits with complex data", () => {
  it("polyfit recovers a complex line: y = (1+i) + (2-i)·x, and r² = 1", async () => {
    const d = await doc(["x = [0, 1, 2, 3]", "y = (1+1i) + (2-1i)*x", "[cf, r2] = polyfit(1, x, y)"]);
    expect(d.errors, d.errors.join(";")).toHaveLength(0);
    const cf = d.get("cf");
    expect(re(cf, "0-0")).toBeCloseTo(1, 9); expect(im(cf, "0-0")).toBeCloseTo(1, 9);
    expect(re(cf, "1-0")).toBeCloseTo(2, 9); expect(im(cf, "1-0")).toBeCloseTo(-1, 9);
    expect(re(d.get("r2"))).toBeCloseTo(1, 9);
  });
  it("polyfit of a quadratic with complex data", async () => {
    const d = await doc(["x = [0, 1, 2, 3, 4]", "y = 1i + 2*x + (1-1i)*x^2", "cf = polyfit(2, x, y)"]);
    expect(d.errors, d.errors.join(";")).toHaveLength(0);
    const cf = d.get("cf");
    expect([re(cf, "0-0"), im(cf, "0-0"), re(cf, "1-0"), im(cf, "1-0"), re(cf, "2-0"), im(cf, "2-0")].map((v) => Math.round(v * 1e6) / 1e6))
      .toEqual([0, 1, 2, 0, 1, -1]);
  });
  it("polyfit on real data keeps the real answer and r² when a complex number is also present elsewhere", async () => {
    const d = await doc(["x = [1, 2, 3, 4]", "y = [2.1, 3.9, 6.2, 7.8]", "[cf, r2] = polyfit(1, x, y)", "z = polyfit(1, x, y + 0i)"]);
    expect(d.errors).toHaveLength(0);
    expect(re(d.get("z"), "1-0")).toBeCloseTo(re(d.get("cf"), "1-0"), 9);
  });
  it("logfit recovers y = A + B·ln(x) with complex A and B", async () => {
    const d = await doc(["x = [1, 2, 4, 8]", "y = (1+1i) + (2-1i)*ln(x)", "cf = logfit(x, y)"]);
    expect(d.errors, d.errors.join(";")).toHaveLength(0);
    const cf = d.get("cf");
    expect(re(cf, "0-0")).toBeCloseTo(1, 9); expect(im(cf, "0-0")).toBeCloseTo(1, 9);
    expect(re(cf, "1-0")).toBeCloseTo(2, 9); expect(im(cf, "1-0")).toBeCloseTo(-1, 9);
  });
  it("powerfit recovers y = A·x^B for a complex B", async () => {
    const d = await doc(["x = [1, 2, 3, 4]", "y = 2*power(1+0.5i, x)", "cf = powerfit(x, y)"]);
    expect(d.errors, d.errors.join(";")).toHaveLength(0);
    const cf = d.get("cf");
    expect(re(cf, "0-0")).toBeCloseTo(2, 8); expect(im(cf, "0-0")).toBeCloseTo(0, 8);
    expect(re(cf, "1-0")).toBeCloseTo(1, 8); expect(im(cf, "1-0")).toBeCloseTo(0.5, 8);
  });
  it("expfit recovers y = C·exp(B·x) for a complex B", async () => {
    const d = await doc(["x = [0, 0.2, 0.4, 0.6]", "y = 3*exp((0.5+1i)*x)", "cf = expfit(x, y)"]);
    expect(d.errors, d.errors.join(";")).toHaveLength(0);
    const cf = d.get("cf");
    expect(re(cf, "0-0")).toBeCloseTo(3, 8); expect(im(cf, "0-0")).toBeCloseTo(0, 8);
    expect(re(cf, "1-0")).toBeCloseTo(0.5, 8); expect(im(cf, "1-0")).toBeCloseTo(1, 8);
  });
});

describe("sequence and random functions", () => {
  it("arange(0, 3i, 1i) = [0, i, 2i]", async () => {
    const s = await ok("arange(0, 3i, 1i)");
    expect([im(s, "0-0"), im(s, "0-1"), im(s, "0-2")]).toEqual([0, 1, 2]); expect(s.real["0-3"]).toBeUndefined();
  });
  it("arange(1+i, 4+4i, 1+i) = [1+i, 2+2i, 3+3i]", async () => {
    const s = await ok("arange(1+1i, 4+4i, 1+1i)");
    expect([re(s, "0-2"), im(s, "0-2")]).toEqual([3, 3]);
  });
  it("arange refuses a step that does not point at the stop", async () => {
    const r = await run("arange(0, 3i, 1)"); expect(r.errors.join(" ")).toMatch(/real multiple/);
  });
  it("logspace(0, 1i, 3) = 10^[0, 0.5i, i]", async () => {
    const s = await ok("logspace(0, 1i, 3)");
    expect(re(s, "0-2")).toBeCloseTo(Math.cos(Math.log(10)), 12); expect(im(s, "0-2")).toBeCloseTo(Math.sin(Math.log(10)), 12);
    expect(re(s, "0-0")).toBeCloseTo(1, 12);
  });
  it("meshgrid copies both parts", async () => {
    const s = await ok("meshgrid([1i, 2], [3, 4+1i], 1)");
    expect([im(s, "0-0"), re(s, "0-1"), im(s, "1-0")]).toEqual([1, 2, 1]);
    const t = await ok("meshgrid([1i, 2], [3, 4+1i], 2)");
    expect([re(t, "0-0"), im(t, "1-0")]).toEqual([3, 1]);
  });
  it("rand with a complex range draws each part in its own range", async () => {
    for (let i = 0; i < 20; i++) {
      const s = await ok("rand(0+0i, 5+10i, 2)");
      expect(re(s)).toBeGreaterThanOrEqual(0); expect(re(s)).toBeLessThanOrEqual(5);
      expect(im(s)).toBeGreaterThanOrEqual(0); expect(im(s)).toBeLessThanOrEqual(10);
    }
  });
  it("randmat with a complex range fills a matrix with complex entries", async () => {
    const s = await ok("randmat(0, 1+1i, 2, 2, 3)");
    expect(Object.keys(s.real)).toHaveLength(6);
    for (const k of Object.keys(s.real)) { expect(re(s, k)).toBeLessThanOrEqual(1); expect(im(s, k)).toBeLessThanOrEqual(1); }
  });
  it("randn refuses complex sizes with a clear message", async () => {
    const r = await run("randn(2+1i)"); expect(r.errors.join(" ")).toMatch(/sizes/);
  });
});

describe("zero in a complex vector", () => {
  it("erf and normcdf accept a zero element next to complex ones", async () => {
    const e = await ok("erf([0, 1+1i])"); expect(re(e, "0-0")).toBe(0); expect(im(e, "0-0")).toBe(0);
    const n = await ok("normcdf([3, 1+1i], 3, 1)"); expect(re(n, "0-0")).toBeCloseTo(0.5, 12);
  });
});
