import { describe, it, expect } from "vitest";
import { runPipeline } from "../../pipeline";
import { ctx } from "../helpers";
import { BUILTIN_FUNCTIONS } from "../../functions";
import { UNIT_RULES, UNIT_SET_IN_STEP_07, UNIT_PLACEHOLDERS } from "../../steps/unit-rules";

// Every built-in function has a unit rule: it passes the unit through, combines the units (integrals, products,
// roots, ...), returns a result without a unit (counts, indices), needs a number without a unit, or reports an error
// when its result would mix units. A unit is never silently dropped.
//
// One row per function: the call, and the unit the result must have. Each row is run with real data and again with a
// complex element in the data; the unit must be the same.

// Placeholders: {X} = [1..5] m, {XC} the same with a complex first element, {Y} = [2..6] s, {A} = 2x2 matrix in m
// ({AC} is Hermitian with a complex entry), {B} = column in s.
const SUB: Record<string, [string, string]> = {
  "{X}": ["[1, 2, 3, 4, 5] m", "[1+1i, 2, 3, 4, 5] m"],
  "{Y}": ["[2, 3, 4, 5, 6] s", "[2, 3, 4, 5, 6] s"],
  "{A}": ["[4, 1; 1, 3] m", "[4, 1+1i; 1-1i, 3] m"],
  "{B}": ["[1; 2] s", "[1; 2] s"],
  "{P}": ["[1, 2, 3, 4, 5]", "[1+1i, 2, 3, 4, 5]"],
};
const fill = (t: string, complex: boolean) => Object.entries(SUB).reduce((s, [k, v]) => s.split(k).join(v[complex ? 1 : 0]), t);

// Exponents of the SI base units [A, K, s, m, kg, cd, mol, rad].
const U = (e: Partial<Record<"A" | "K" | "s" | "m" | "kg" | "cd" | "mol" | "rad", number>>): number[] =>
  (["A", "K", "s", "m", "kg", "cd", "mol", "rad"] as const).map((k) => e[k] ?? 0);
const M = U({ m: 1 });
const NONE = null;
type Spec = number[] | null | RegExp; // a RegExp: the call must fail with a message matching it

interface Row { name: string; call: string; unit: Spec; real?: boolean } // real: true = skip the complex run
const rows: Row[] = [
  // ── passes the unit through
  ...[
    "abs({X})", "round({X})", "trunc({X})", "sum({X})", "mean({X})", "median({X})", "mode({X})", "min({X})", "max({X})",
    "minu({X})", "maxu({X})", "range({X})", "stdev({X})", "cumsum({X})", "cummax({X})", "cummin({X})", "sort({X})",
    "percentile({X}, 50)", "quantile({X}, 0.5)", "clip({X}, 2 m, 4 m)", "diff({X})", "hypot({X}, {X})", "trace({A})",
    "csnorm({A})", "rsnorm({A})", "transpose({A})", "append({X}, {X})", "norm({X})", "fliplr({X})", "flipud({A})",
    "reshape({A}, 1, 4)", "repmat({A}, 2, 1)", "repeat({X}, 2)", "flatten({A})", "squash({A})", "roll({X}, 1)", "rotate({A}, 1)",
    "tril({A})", "triu({A})", "diag({A})", "real({X})", "imag({X})", "conj({X})", "interpolate({X}, 2)", "unique({X})",
    "fft({X})", "fourier({X})", "svd({A})", "eig({A})", "ludecomp({A})", "threshold({X}, 2 m, 4 m)", "mod({X}, 3 m)",
    "gcd({X}, 2 m)", "lcm({X}, 2 m)", "linspace(1 m, 5 m, 5)", "arange(1 m, 5 m, 1 m)", "rand(1 m, 5 m)",
    "randmat(1 m, 5 m, 0, 2, 2)", "where([1, 0, 1, 0, 1], {X}, 5 m)", "full(2, 2, 3 m)", "meshgrid({X}, {Y})",
    "qr({A}, 2)", "polyfit(1, {P}, {X})", "logfit({P}, {X})", "col2mat({X}, 5)", "row2mat({X}, 5)", "matll({A})", "matur({A})",
    "ifelse(1, ==, 1, 3 m, 4 m)", "floor({X})", "ceil({X})", "spline({Y}, {X}, 2.5 s)",
  ].map((call): Row => ({ name: call.split("(")[0], call, unit: M })),
  { name: "gausse", call: "gausse({A}, {B})", unit: U({ s: 1, m: -1 }) },
  // ── combines the units
  { name: "dot", call: "dot({X}, {Y})", unit: U({ m: 1, s: 1 }) },
  { name: "cross", call: "cross([1, 2, 3] m, [4, 5, 6] s)", unit: U({ m: 1, s: 1 }), real: true },
  { name: "dotmult", call: "dotmult({X}, {Y})", unit: U({ m: 1, s: 1 }) },
  { name: "dotdiv", call: "dotdiv({X}, {Y})", unit: U({ m: 1, s: -1 }) },
  { name: "power", call: "power(2, {X})", unit: U({ m: 2 }) },
  { name: "sqrt", call: "sqrt({X})", unit: U({ m: 0.5 }) },
  { name: "root", call: "root(2, {X})", unit: U({ m: 0.5 }) },
  { name: "cbrt", call: "cbrt({X})", unit: U({ m: 1 / 3 }) },
  { name: "kron", call: "kron({A}, {A})", unit: U({ m: 2 }) },
  { name: "conv", call: "conv({X}, {Y})", unit: U({ m: 1, s: 1 }) },
  { name: "cov", call: "cov({X}, {Y})", unit: U({ m: 1, s: 1 }) },
  { name: "variance", call: "variance({X})", unit: U({ m: 2 }) },
  { name: "prod", call: "prod([1, 2, 3] m)", unit: U({ m: 3 }), real: true },
  { name: "det", call: "det({A})", unit: U({ m: 2 }) },
  { name: "matpow", call: "matpow({A}, 2)", unit: U({ m: 2 }) },
  { name: "cholesky", call: "cholesky({A})", unit: U({ m: 0.5 }) },
  { name: "solve", call: "solve({A}, {B})", unit: U({ s: 1, m: -1 }) },
  { name: "lstsq", call: "lstsq({A}, {B})", unit: U({ s: 1, m: -1 }) },
  { name: "inverselu", call: "inverselu({A})", unit: U({ m: -1 }) },
  { name: "pinv", call: "pinv({A})", unit: U({ m: -1 }) },
  { name: "trapz", call: "trapz({X}, {Y})", unit: U({ m: 1, s: 1 }) },
  { name: "cumtrapz", call: "cumtrapz({X}, {Y})", unit: U({ m: 1, s: 1 }) },
  { name: "intvec", call: "intvec({Y}, {X})", unit: U({ m: 1, s: 1 }) },
  { name: "newtoncotes", call: "newtoncotes({Y}, {X}, 1)", unit: U({ m: 1, s: 1 }) },
  { name: "integrate", call: "integrate({Y}, {X})", unit: U({ m: 1, s: 1 }) },
  { name: "gradient", call: "gradient({X}, 2 s)", unit: U({ m: 1, s: -1 }) },
  { name: "derivative", call: "derivative({X}, 2 s, 1, 1)", unit: U({ m: 1, s: -1 }) },
  { name: "derivativeun", call: "derivativeun({Y}, {X}, [2.5] s)", unit: U({ m: 1, s: -1 }) },
  { name: "secant", call: "secant(x - 3 m, 1 m, 5 m)", unit: M, real: true },
  { name: "bisect", call: "bisect(x - 3 m, 1 m, 5 m)", unit: M, real: true },
  { name: "falsepos", call: "falsepos(x - 3 m, 1 m, 5 m)", unit: M, real: true },
  { name: "incsearch", call: "incsearch(x - 3 m, 1 m, 5 m)", unit: M, real: true },
  // ── result has no unit
  ...[
    "sign({X})", "all({X})", "any({X})", "countnonzero({X})", "nonzero({X})", "rank({A})", "cond({A})", "isposdef({A})",
    "argsort({X})", "searchsorted({X}, 3 m)", "firstpos({X})", "minind({X})", "maxind({X})", "numel({X})", "size({X})",
    "length({X})", "isrow({X})", "iscolumn({X})", "ismatrix({X})", "numinds({X})", "corr({X}, {Y})", "cv({X})",
    "skewness({X})", "kurtosis({X})", "nullspace({A})", "orth({A})", "isnan({X})", "isinf({X})", "qr({A}, 1)",
    "zeros(2, 2)", "ones(2, 2)", "identity(2)", "creatematrix(2, 2)", "randn(2)", "deg2rad(90)", "rad2deg(1)",
    "normcdf({X}, 3 m, 1 m)", "expcdf({X}, 2 m)", "atan2({X}, {X})", "sin(2 rad)", "cos(0 rad)",
    "ln({P})", "exp({P})", "erf({P})", "gamma({P})", "sinh({P})", "asin(0.5)", "log10({P})", "expm([0, 0; 0, 0])",
  ].map((call): Row => ({ name: call.split("(")[0], call, unit: NONE })),
  { name: "norminv", call: "norminv(0.5, 3 m, 1 m)", unit: M },
  // (asin, acos, atanh and asech get X / 10: they have no real answer above 1, and that is now an error.)
  // ── functions of a number use the SI value of the argument and give a plain number (sin(1 ft) is sin(0.3048))
  ...[
    "exp({X})", "expm1({X})", "ln({X})", "log1p({X})", "log({X})", "log10({X})", "log2({X})", "sin({X})", "cos({X})",
    "tan({X})", "sec({X})", "csc({X})", "cot({X})", "sinh({X})", "cosh({X})", "tanh({X})", "asinh({X})", "acosh({X})",
    "atanh({X} / 10)", "acoth({X})", "asech({X} / 10)", "acsch({X})", "asin({X} / 10)", "acos({X} / 10)", "atan({X})", "acot({X})",
    "asec({X})", "acsc({X})", "sinc({X})", "erf({X})", "erfc({X})", "gamma({X})", "lgamma({X})", "factorial({X})",
    "nchoosek(5 m, 2)", "expm({A})", "logspace(1 m, 2 m, 3)", "binocdf(1 m, 5, 0.5)", "binopdf(1 m, 5, 0.5)",
    "chi2cdf({X}, 3)", "chi2inv(0.5 m, 3)", "tcdf({X}, 3)", "tinv(0.5 m, 3)", "fcdf({X}, 3, 4)", "finv(0.5 m, 3, 4)",
    "poisscdf(1 m, 2)",
  ].map((call): Row => ({ name: call.split("(")[0], call, unit: NONE })),
  { name: "atan2", call: "atan2({X}, {Y})", unit: /different units/ },
  { name: "normcdf", call: "normcdf({X}, 3 s, 1 m)", unit: /different units/ },
  { name: "mod", call: "mod({X}, 3 s)", unit: /different units/ },
  { name: "cumprod", call: "cumprod({X})", unit: M },
  { name: "histogram", call: "histogram({X}, 3)", unit: NONE },
  { name: "expfit", call: "expfit({X}, {Y})", unit: NONE },
  { name: "powerfit", call: "powerfit({X}, {Y})", unit: NONE },
  { name: "polyfit", call: "polyfit(1, {X}, {Y})", unit: U({ s: 1 }) },
];

// Tested with their own unit checks: ode4 has its own tests in numerical/ode4.test.ts (the unit of y0).
const TESTED_ELSEWHERE = new Set(["ode4", "nsolve"]); // nsolve: __tests__/numerical/nsolve.test.ts (each unknown has its own unit)

const round9 = (v: number) => Math.round(v * 1e9) / 1e9;
const baseOf = (r: { solution: { baseUnits: number[] } }) => r.solution.baseUnits.map(round9);

describe("every built-in function has a unit rule", () => {
  const registered = new Set<string>();
  const seen = new Set<unknown>();
  for (const [name, f] of BUILTIN_FUNCTIONS) { if (!seen.has(f) && !name.includes("-")) { seen.add(f); registered.add(name); } }
  const rowNames = new Set(rows.map((r) => r.name));

  it("no registered function is missing from the table (add a row when you add a function)", () => {
    const missing = [...registered].filter((n) => !rowNames.has(n) && !TESTED_ELSEWHERE.has(n) && !UNIT_PLACEHOLDERS.has(n));
    expect(missing).toEqual([]);
  });
  it("every function is either in the rules or handled in step 07", () => {
    const missing = [...registered].filter((n) => !UNIT_RULES[n] && !UNIT_SET_IN_STEP_07.has(n) && !UNIT_PLACEHOLDERS.has(n));
    expect(missing).toEqual([]);
  });
  it("every row names a registered function", () => {
    expect(rows.filter((r) => !registered.has(r.name)).map((r) => r.name)).toEqual([]);
  });

  for (const row of rows) {
    for (const complex of [false, true]) {
      if (complex && row.real) continue;
      it(`${row.call}${complex ? "  (complex data)" : ""}`, async () => {
        const call = fill(row.call, complex);
        const r = await runPipeline(ctx(`x = ${call}`));
        // Functions that compare values (min, sort, ...) refuse complex numbers, with the same message for any unit.
        if (complex && /cannot be ordered/.test(r.errors.join(" "))) return;
        if (row.unit instanceof RegExp) {
          expect(r.errors.join(" "), call).toMatch(row.unit);
          return;
        }
        expect(r.errors, `${call}: ${r.errors.join("; ")}`).toHaveLength(0);
        expect(baseOf(r), call).toEqual((row.unit ?? U({})).map(round9));
      });
    }
  }
});
