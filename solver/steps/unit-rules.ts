// The unit of a built-in function's result, from the units of its arguments.
//
// Every function falls into one of these groups, and a test (solver/__tests__/integration/unit-rules.test.ts) fails
// if a registered function is in none of them, so a new function cannot be added without deciding its unit:
//
//   passes the unit through   fliplr, reshape, real, fft, ...      result has the unit of the first argument
//   combines units            trapz (y·x), kron, variance (u²), solve (b/A), cholesky (√A), cbrt (u^1/3), ...
//   result has no unit        sign, rank, minind, nullspace, ...   a count, an index, a flag or a unit-free matrix
//   function of a number      exp, ln, sin, erf, gamma, ...        uses the SI value of its argument; the result is a plain number
//   handled in step 07        abs, sum, power, derivative, ...     the unit is set where the function is evaluated

export interface ArgInfo {
  /** SI base-unit exponents [A, K, s, m, kg, cd, mol, rad]; undefined or all zero for a plain number. */
  base?: number[];
  /** Number of elements in the argument. */
  count: number;
  /** The argument's value when it is a single real number. */
  scalar?: number;
}
type Fmt = (base: number[]) => string;
type Rule = (a: ArgInfo[], fmt: Fmt, name: string) => number[] | undefined;

const N = 8;
const zeros = (): number[] => Array.from({ length: N }, () => 0);
export const hasUnit = (u?: number[]): u is number[] => !!u && u.some((v) => v !== 0);
const plus = (a?: number[], b?: number[]): number[] => zeros().map((_, i) => (a?.[i] ?? 0) + (b?.[i] ?? 0));
const minus = (a?: number[], b?: number[]): number[] => zeros().map((_, i) => (a?.[i] ?? 0) - (b?.[i] ?? 0));
const times = (a: number[] | undefined, k: number): number[] => zeros().map((_, i) => (a?.[i] ?? 0) * k);
const keep = (u: number[]): number[] | undefined => (hasUnit(u) ? u : undefined);
const same = (a: number[], b: number[]) => a.every((v, i) => Math.abs(v - (b[i] ?? 0)) < 1e-9);

// The unit shared by the given arguments. An argument without a unit takes the unit of the others; arguments with
// different units are an error.
function common(name: string, args: (ArgInfo | undefined)[], fmt: Fmt): number[] | undefined {
  const withUnit = args.filter((a): a is ArgInfo => !!a && hasUnit(a.base));
  const first = withUnit[0]?.base;
  const clash = withUnit.find((a) => !same(a.base!, first!));
  if (clash) throw new Error(`${name}(): the arguments have different units (${fmt(first!)} and ${fmt(clash.base!)})`);
  return first && keep([...first]);
}

const first = (a: ArgInfo[]) => a[0]?.base;

export const UNIT_RULES: Record<string, Rule> = {};
const def = (names: string[], rule: Rule) => { for (const n of names) UNIT_RULES[n] = rule; };

// ── result has the unit of the first argument ───────────────────────────────────────────────────────────────────
def(["fliplr", "flipud", "reshape", "repmat", "repeat", "flatten", "roll", "rotate", "tril", "triu", "diag",
  "col2mat", "row2mat", "matll", "matur", "squash", "real", "imag", "conj", "interpolate", "unique", "fft", "fourier",
  "svd", "eig", "ludecomp"], (a) => keep([...(first(a) ?? zeros())]));

// ── result has the unit shared by several arguments ─────────────────────────────────────────────────────────────
def(["threshold", "mod", "gcd", "lcm"], (a, f, n) => common(n, a.slice(0, n === "threshold" ? 3 : 2), f));
def(["linspace"], (a, f, n) => common(n, a.slice(0, 2), f));
def(["arange"], (a, f, n) => common(n, a, f));
def(["rand", "randmat"], (a, f, n) => common(n, a.slice(0, 2), f));
def(["where"], (a, f, n) => common(n, a.slice(1, 3), f));
def(["histogram", "expfit", "powerfit"], () => undefined);
def(["full"], (a) => keep([...(a[a.length - 1]?.base ?? zeros())]));
def(["meshgrid"], (a) => keep([...((a[2]?.scalar ?? 1) === 2 ? a[1]?.base ?? zeros() : a[0]?.base ?? zeros())]));

// ── result combines the units ───────────────────────────────────────────────────────────────────────────────────
def(["kron", "conv", "newtoncotes", "intvec", "cov"], (a) => keep(plus(a[0]?.base, a[1]?.base)));
def(["trapz", "cumtrapz"], (a) => keep(plus(a[0]?.base, a[1]?.base))); // trapz(y, x?): y·x, or y alone when x is not given
def(["gradient"], (a) => keep(minus(a[0]?.base, a[1]?.base)));
def(["variance"], (a) => keep(times(first(a), 2)));
def(["prod"], (a) => keep(times(first(a), a.reduce((s, x) => s + x.count, 0))));
def(["det"], (a) => keep(times(first(a), Math.round(Math.sqrt(a[0]?.count ?? 1)))));
def(["matpow"], (a) => keep(times(first(a), a[1]?.scalar ?? 1)));
def(["cbrt"], (a) => keep(times(first(a), 1 / 3)));
def(["cholesky"], (a) => keep(times(first(a), 0.5)));
def(["solve", "lstsq"], (a) => keep(minus(a[1]?.base, a[0]?.base)));
def(["inverselu", "pinv"], (a) => keep(minus(zeros(), a[0]?.base)));
def(["qr"], (a) => ((a[1]?.scalar ?? 1) === 2 ? keep([...(a[0]?.base ?? zeros())]) : undefined));
def(["polyfit"], (a) => keep([...(a[2]?.base ?? zeros())]));
def(["logfit", "spline"], (a) => keep([...(a[1]?.base ?? zeros())]));

// ── functions of a plain number (exp, ln, sin, erf, gamma, ...) ─────────────────────────────────────────────────
// They use the SI value of their argument and the result has no unit: sin(1 ft) is sin(0.3048). This is the
// established behaviour (see __tests__/trig/*.test.ts), so there is no rule for them here.
const OF_A_NUMBER = [
  "exp", "expm1", "ln", "log1p", "log", "log10", "log2", "sin", "cos", "tan", "sec", "csc", "cot", "sinh", "cosh", "tanh",
  "asinh", "acosh", "atanh", "acoth", "asech", "acsch", "asin", "acos", "atan", "acot", "asec", "acsc", "sinc", "erf",
  "erfc", "gamma", "lgamma", "factorial", "nchoosek", "expm", "logspace", "binocdf", "binopdf", "chi2cdf", "chi2inv",
  "tcdf", "tinv", "fcdf", "finv", "poisscdf",
];
def(OF_A_NUMBER, () => undefined);

// ── probability and ratios of like quantities ───────────────────────────────────────────────────────────────────
def(["normcdf", "expcdf", "atan2"], (a, f, n) => { common(n, a, f); return undefined; });
def(["norminv"], (a, f, n) => common(n, a.slice(1, 3), f));

// ── result has no unit: a count, an index, a flag, a ratio or a unit-free matrix ────────────────────────────────
def(["sign", "all", "any", "countnonzero", "nonzero", "rank", "cond", "isposdef", "argsort", "searchsorted",
  "firstpos", "minind", "maxind", "numel", "size", "length", "isrow", "iscolumn", "ismatrix", "numinds",
  "creatematrix", "zeros", "ones", "identity", "corr", "cv", "skewness", "kurtosis", "nullspace", "orth",
  "isnan", "isinf", "randn", "deg2rad", "rad2deg"], () => undefined);

// ── the unit is set in step 07 where the function is evaluated ─────────────────────────────────────────────────
export const UNIT_SET_IN_STEP_07 = new Set([
  "abs", "round", "floor", "ceil", "trunc", "min", "max", "minu", "maxu", "mean", "median", "mode", "sum", "range",
  "stdev", "cumsum", "cummax", "cummin", "sort", "percentile", "quantile", "clip", "diff", "hypot", "trace", "csnorm",
  "rsnorm", "cumprod", "transpose", "append", "norm", "cross", "dot", "dotmult", "dotdiv", "power", "sqrt", "root",
  "derivative", "derivativeun", "integrate", "gausse", "bisect", "secant", "nsolve", "falsepos", "incsearch", "ode4", "ifelse",
]);

// A function that is a placeholder and has no unit rule yet (none today).
export const UNIT_PLACEHOLDERS = new Set<string>();

/**
 * The unit of the result of `name`, or undefined for a result without a unit. Throws an Error that says what is wrong
 * when the function cannot give a result in one unit. Returns "none" when the function has no rule here.
 */
export function unitOfResult(name: string, args: ArgInfo[], fmt: Fmt): number[] | undefined | "none" {
  const rule = UNIT_RULES[name];
  if (!rule) return "none";
  return rule(args, fmt, name);
}
