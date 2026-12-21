import { describe, it, expect } from "vitest";
import { applyComplex, COMPLEX_UNARY_FNS, complexDet, type CMat } from "../../functions/complex-math";
import { BUILTIN_FUNCTIONS } from "../../functions";

const z = (re: number, im = 0): CMat => ({ real: { "0-0": re }, imag: { "0-0": im } });
const val = (m: CMat | null) => ({ re: m!.real["0-0"], im: m!.imag["0-0"] });

describe("complex versions agree with the real functions on real input", () => {
  const points = [0.1, 0.25, 0.4, 0.5, 0.75, 0.9, 1.1, 1.5, 2, 3.7];
  for (const name of COMPLEX_UNARY_FNS) {
    it(name, async () => {
      const real = BUILTIN_FUNCTIONS.get(name)!;
      let compared = 0;
      for (const x of points) {
        const r = (await real([{ "0-0": x }], {} as never))["0-0"];
        if (!Number.isFinite(r)) continue;
        const cz = val(applyComplex(name, [z(x)]));
        expect(cz.re, `${name}(${x})`).toBeCloseTo(r, 9);
        expect(Math.abs(cz.im), `${name}(${x}) imaginary part`).toBeLessThan(1e-9);
        compared++;
      }
      expect(compared).toBeGreaterThan(2);
    });
  }
});

describe("known complex values", () => {
  it("abs(3+4i) = 5", () => expect(val(applyComplex("abs", [z(3, 4)])).re).toBeCloseTo(5, 12));
  it("sqrt(-4+0i) = 2i and sqrt(3+4i) = 2+i", () => {
    expect(val(applyComplex("sqrt", [z(-4, 0)]))).toEqual({ re: 0, im: 2 });
    const s = val(applyComplex("sqrt", [z(3, 4)]));
    expect(s.re).toBeCloseTo(2, 12); expect(s.im).toBeCloseTo(1, 12);
  });
  it("exp(i·pi) = -1", () => {
    const e = val(applyComplex("exp", [z(0, Math.PI)]));
    expect(e.re).toBeCloseTo(-1, 12); expect(e.im).toBeCloseTo(0, 12);
  });
  it("ln(3+4i) = ln 5 + i·atan2(4, 3)", () => {
    const l = val(applyComplex("ln", [z(3, 4)]));
    expect(l.re).toBeCloseTo(Math.log(5), 12); expect(l.im).toBeCloseTo(Math.atan2(4, 3), 12);
  });
  it("log10(100i) = 2 + i·pi/(2 ln 10)", () => {
    const l = val(applyComplex("log10", [z(0, 100)]));
    expect(l.re).toBeCloseTo(2, 12); expect(l.im).toBeCloseTo(Math.PI / 2 / Math.LN10, 12);
  });
  it("sin(1+i) = sin 1 cosh 1 + i cos 1 sinh 1", () => {
    const s = val(applyComplex("sin", [z(1, 1)]));
    expect(s.re).toBeCloseTo(Math.sin(1) * Math.cosh(1), 12); expect(s.im).toBeCloseTo(Math.cos(1) * Math.sinh(1), 12);
  });
  it("sin(asin(w)) = w, cos(acos(w)) = w, tan(atan(w)) = w for w = 0.3+0.7i", () => {
    for (const [f, g] of [["sin", "asin"], ["cos", "acos"], ["tan", "atan"], ["sinh", "asinh"], ["cosh", "acosh"], ["tanh", "atanh"]] as const) {
      const back = val(applyComplex(f, [applyComplex(g, [z(0.3, 0.7)])!]));
      expect(back.re, f).toBeCloseTo(0.3, 10); expect(back.im, f).toBeCloseTo(0.7, 10);
    }
  });
  it("power(2, 1+i) = (1+i)^2 = 2i, power(i, 2) = 2^i", () => {
    const p = val(applyComplex("power", [z(2), z(1, 1)]));
    expect(p.re).toBeCloseTo(0, 12); expect(p.im).toBeCloseTo(2, 12);
    const q = val(applyComplex("power", [z(0, 1), z(2)]));
    expect(q.re).toBeCloseTo(Math.cos(Math.LN2), 12); expect(q.im).toBeCloseTo(Math.sin(Math.LN2), 12);
  });
  it("prod([1+i, 1-i]) = 2 and cumprod keeps the running product", () => {
    const m: CMat = { real: { "0-0": 1, "0-1": 1 }, imag: { "0-0": 1, "0-1": -1 } };
    expect(val(applyComplex("prod", [m]))).toEqual({ re: 2, im: 0 });
    const cp = applyComplex("cumprod", [m])!;
    expect([cp.real["0-0"], cp.imag["0-0"], cp.real["0-1"], cp.imag["0-1"]]).toEqual([1, 1, 2, 0]);
  });
  it("det([1+i, 2; 3, 4-i]) = (1+i)(4-i) - 6 = -1 + 3i", () => {
    const m: CMat = { real: { "0-0": 1, "0-1": 2, "1-0": 3, "1-1": 4 }, imag: { "0-0": 1, "0-1": 0, "1-0": 0, "1-1": -1 } };
    const d = complexDet(m, 2);
    expect(d.re).toBeCloseTo(-1, 12); expect(d.im).toBeCloseTo(3, 12);
  });
});
