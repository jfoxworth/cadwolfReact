import { arityError } from "../functions/arity";
import type { SolveContext, StepFn, Matrix, UnitBaseArray } from "../types";
import { BUILTIN_FUNCTIONS } from "../functions/index";
import { encodeMatrix, cMatMul, sizeFromKeys, numDims } from "./matrix-utils";
import { applyComplex, COMPLEX_FNS, complexDet, complexDft, c as cx } from "../functions/complex-math";
import { applyComplexLinalg, COMPLEX_LINALG_FNS } from "../functions/complex-linalg";
import { applyComplexStats, COMPLEX_STATS_FNS } from "../functions/complex-stats";
import { applyComplexSpecial, COMPLEX_SPECIAL_FNS } from "../functions/complex-special";
import { secantComplexImpl, ode4ComplexImpl, derivativeComplex, derivativeunComplex } from "../functions/numerical/complex-numerical";
import { ComplexValueError } from "../functions/numerical/eval-with";
import { unitOfResult, UNIT_RULES, hasUnit as ruleHasUnit, type ArgInfo } from "./unit-rules";
import { bisectImpl } from "../functions/numerical/bisect";
import { secantImpl } from "../functions/numerical/secant";
import { nsolveImpl } from "../functions/numerical/nsolve";
import { falsePosImpl } from "../functions/numerical/false-pos";
import { incSearchImpl } from "../functions/numerical/inc-search";
import { ode4Impl, perStateInitialValues } from "../functions/numerical/ode4";
import type { UnitInfo } from "../functions/numerical/eval-with";
import { termsToUnitString } from "../units/parse-compound";

// SI base-unit dimension names (index matches UnitBaseArray position)
const BASE_UNIT_NAMES = ["A", "K", "s", "m", "kg", "cd", "mol", "rad"] as const;

// Build a compound unit string (e.g. "m/s") from an 8-element base-unit exponent array.
function baseArrayToUnitString(base: number[]): string {
  const terms = BASE_UNIT_NAMES
    .map((name, i) => ({ symbol: name, power: base[i] ?? 0 }))
    .filter((t) => t.power !== 0);
  return termsToUnitString(terms);
}

// Encode a Matrix function result as the appropriate token string.
function encodeResult(realResult: Matrix, imagResult: Matrix = {}): string {
  const resultKeys = Object.keys(realResult);
  const imagKeys   = Object.keys(imagResult);
  if (resultKeys.length <= 1 && imagKeys.every((k) => imagResult[k] === 0)) {
    return (realResult["0-0"] ?? 0).toString();
  }
  if (resultKeys.length <= 1) {
    return encodeMatrix({ "0-0": realResult["0-0"] ?? 0 }, "1x1", { "0-0": imagResult["0-0"] ?? 0 });
  }
  return encodeMatrix(realResult, sizeFromKeys(resultKeys), imagKeys.length ? imagResult : undefined);
}

// Parse "functionName(arg1,arg2,...)" into [name, [arg1, arg2, ...]]
function parseFunctionToken(tok: string): { name: string; rawArgs: string[] } | null {
  const parenIdx = tok.indexOf("(");
  if (parenIdx < 0) return null;
  const name = tok.slice(0, parenIdx).toLowerCase();
  if (!BUILTIN_FUNCTIONS.has(name)) return null;
  const inner = tok.slice(parenIdx + 1, tok.lastIndexOf(")"));
  // Split on top-level commas only
  const rawArgs: string[] = [];
  let depth = 0;
  let current = "";
  for (const ch of inner) {
    if (ch === "(" || ch === "[") depth++;
    if (ch === ")" || ch === "]") depth--;
    if (ch === "," && depth === 0) { rawArgs.push(current.trim()); current = ""; }
    else current += ch;
  }
  if (current.trim()) rawArgs.push(current.trim());
  return { name, rawArgs };
}

// Arguments that are not values: the function evaluates them itself, many times, or reads
// them as a name. They are not pre-evaluated strictly.
function isExpressionArg(name: string, idx: number, argc = 0): boolean {
  // nsolve(eq1..eqn, x1, g1, ..., xn, gn): the equations and the unknown names are read, not evaluated; the guesses are values.
  if (name === "nsolve") { const n = Math.floor(argc / 3); return idx < n || (idx >= n && (idx - n) % 2 === 0); }
  if (["bisect", "secant", "falsepos", "incsearch"].includes(name)) return idx === 0;
  if (name === "ode4") return idx === 2;
  if (name === "floor" || name === "ceil") return idx === 1;
  if (name === "ifelse") return idx === 1; // the comparison operator: ==, <, >=, ...
  return false;
}

const hasUnit = (b?: number[]) => !!b && b.some((v) => v !== 0);

// Functions that are linear in their input: for complex values, the same function applied to the
// imaginary parts gives the imaginary part of the result.
const LINEAR_FNS = new Set(["sum", "mean", "cumsum", "diff", "trace"]);

// ── Complex arguments ───────────────────────────────────────────────────────────
// How each built-in function treats an argument with an imaginary part:
//   COMPLEX_FNS (functions/complex-math.ts)  complex version, e.g. abs(3+4i) = 5, ln, exp, sin, power, prod
//   LINEAR_FNS                               the same function on the real and the imaginary parts
//   PER_PART_FNS / STRUCTURAL_FNS            the same function on the real and the imaginary parts; only the
//                                            first argument is split, the others (sizes, counts) stay as they are
//   BILINEAR_FNS                             f(a, b) = f(ar, br) − f(ai, bi) + i·(f(ar, bi) + f(ai, br))
//   ORDERED_FNS                              error: complex numbers cannot be ordered
//   everything else                          error, unless it is listed in COMPLEX_OK below
// A function that is not listed would silently drop the imaginary part, so it is an error instead.
const PER_PART_FNS = new Set(["trunc", "deg2rad", "rad2deg"]);
const STRUCTURAL_FNS = new Set([
  "transpose", "fliplr", "flipud", "reshape", "repmat", "repeat", "flatten", "roll", "tril", "triu", "diag",
  "rotate", "col2mat", "row2mat", "matll", "matur", "squash",
]);
const BILINEAR_FNS = new Set(["dot", "cross", "kron", "conv", "integrate", "newtoncotes"]);
// Numerical methods with their own complex handling below.
const COMPLEX_NUMERICAL = new Set(["nsolve", "secant", "ode4", "derivative", "derivativeun", "ifelse"]);
// These need the sign of f on a real interval, which a complex number does not have.
const REAL_INTERVAL_FNS = new Set(["bisect", "falsepos", "incsearch"]);
// The real function is applied to the magnitudes |z|: the result depends only on how big each element is.
const MAGNITUDE_FNS = new Set(["csnorm", "rsnorm", "hypot", "all", "any", "nonzero", "countnonzero"]);
// Linear in one or more data arguments (the other arguments are real sizes, counts or positions). Index = data argument.
const DATA_LINEAR_FNS: Record<string, number[]> = {
  trapz: [0], cumtrapz: [0], gradient: [0], interpolate: [0], spline: [1], intvec: [1], full: [2], linspace: [0, 1],
};
// 1 where either the real or the imaginary part is NaN / infinite.
const EITHER_PART_FNS = new Set(["isnan", "isinf"]);
const COMPLEX_OK = new Set([
  // handled by their own code below
  "real", "imag", "conj", "root", "round", "floor", "ceil", "append", "det", "matpow", "norm", "where", "fft", "fourier",
  // work on the shape of a value, not its value
  "size", "numel", "length", "isrow", "iscolumn", "ismatrix", "zeros", "ones", "identity", "creatematrix", "numinds",
]);

const hasImag = (a?: { imag?: Matrix }): boolean => !!a && Object.values(a.imag ?? {}).some((v) => v !== 0);
// The imaginary part of an argument, with a 0 wherever it has no entry, so it has the same elements as its real part.
const padImag = (a: { real: Matrix; imag?: Matrix }): Matrix => {
  const m: Matrix = {};
  for (const k of Object.keys(a.real)) m[k] = a.imag?.[k] ?? 0;
  return m;
};

// Functions that need an order between values. Complex numbers have none, so these refuse them.
const ORDERED_FNS = new Set([
  "min", "max", "minu", "maxu", "minind", "maxind", "median", "range",
  "sort", "percentile", "quantile", "cummax", "cummin", "unique", "clip", "argsort", "searchsorted", "firstpos",
  "histogram", "threshold",
]);

// The unit of an argument, if it has one.
function unitOf(arg?: { baseUnits?: number[] }): UnitInfo | undefined {
  return hasUnit(arg?.baseUnits) ? { baseUnits: [...arg!.baseUnits!], units: baseArrayToUnitString(arg!.baseUnits!) } : undefined;
}

// The unit x takes in a root-finding function, from its two bound arguments. A bound with no
// unit (a bare 0) takes the unit of the other. Two bounds with different units are an error.
function boundsUnit(name: string, a?: { baseUnits?: number[] }, b?: { baseUnits?: number[] }): UnitInfo | undefined {
  if (hasUnit(a?.baseUnits) && hasUnit(b?.baseUnits) && a!.baseUnits!.some((v, i) => v !== (b!.baseUnits![i] ?? 0))) {
    throw new Error(`${name}: the two bounds must have the same unit (${baseArrayToUnitString(a!.baseUnits!)} and ${baseArrayToUnitString(b!.baseUnits!)})`);
  }
  return unitOf(a) ?? unitOf(b);
}

interface ComplexResult { real: Matrix; imag: Matrix; units?: string; baseUnits?: number[]; }

// Solve a raw argument string via the full pipeline, returning both real and imag (plus units).
// With `strict`, an argument that fails to evaluate is an error (e.g. "Division by zero").
// Otherwise it is read as a plain number or 0, which is right only for arguments that are not
// values: the expression passed to bisect, a unit name passed to floor, and so on.
async function solveArgComplex(rawArg: string, ctx: SolveContext, strict = false): Promise<ComplexResult> {
  const { runPipeline } = await import("../pipeline");
  const emptyBase: [number,number,number,number,number,number,number,number] = [0,0,0,0,0,0,0,0];
  const subCtx: SolveContext = {
    ...ctx,
    eqId: ctx.eqId + "_inner",
    rawEquation: `_inner_=${rawArg}`,
    workingString: `_inner_=${rawArg}`,
    variableName: "",
    rhsString: "",
    tokens: [],
    keyArray: [],
    variableArray: [],
    postfixArray: [],
    solution: {
      real:       { "0-0": 0 },
      imag:       { "0-0": 0 },
      size:       "1x1",
      units:      "",
      baseUnits:  emptyBase,
      multiplier: 1,
      quantity:   "",
    },
    display: { equation: "", solution: "", numericalModel: "", unitsModel: "", dimensionsModel: "", quantitiesModel: "" },
    errors: [],
  };
  const result = await runPipeline(subCtx);
  if (result.errors.length > 0) {
    if (strict) throw new Error(result.errors[0]);
    const n = parseFloat(rawArg);
    const v = isNaN(n) ? 0 : n;
    return { real: { "0-0": v }, imag: { "0-0": 0 } };
  }

  let units     = result.solution.units || undefined;
  let baseUnits = result.solution.baseUnits ? [...result.solution.baseUnits] : undefined;

  // If the sub-pipeline returned no unit info, check whether the raw arg is a
  // simple variable name whose resolved equation already has unit metadata.
  // This covers the common case where a vector/matrix variable carries units
  // (e.g. y = [0,1,4,9,16] with unit "m") — the unit is on the ResolvedEquation
  // but is not re-injected into the sub-pipeline token stream.
  const noUnits = !baseUnits?.some((v) => v !== 0);
  if (noUnits && /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(rawArg.trim())) {
    const varName = rawArg.trim().toLowerCase();
    const varEq = ctx.documentEquations.find(
      (eq) =>
        eq.variableName?.toLowerCase() === varName &&
        (ctx.currentBlockOrder === 0 || (eq.order ?? Infinity) < ctx.currentBlockOrder)
    );
    if (varEq?.solution?.baseUnits?.some((v) => v !== 0)) {
      baseUnits = [...varEq.solution.baseUnits];
      units     = varEq.solution.units || undefined;
    }
  }

  return { real: result.solution.real, imag: result.solution.imag, units, baseUnits };
}

// Infer size string from a Matrix's keys
function inferSize(mat: Matrix): string {
  return sizeFromKeys(Object.keys(mat));
}

// Functions that give the right answer for a matrix with any number of dimensions, because each one either
// works on every number separately (sin, sqrt, ...), or reduces every number to one value (sum, max, ...), or
// reads the size. Any other function is refused when it is given a matrix with three or more dimensions,
// because it would read only the first two and return a wrong answer without saying so.
export const ANY_DIMENSION_FNS = new Set([
  "sin", "cos", "tan", "asin", "acos", "atan", "sinh", "cosh", "tanh", "asinh", "acosh", "atanh",
  "sec", "csc", "cot", "asec", "acsc", "acot", "asech", "acsch", "acoth",
  "ln", "log10", "log2",
  "abs", "cbrt", "ceil", "floor", "round", "trunc", "sign", "sqrt", "exp", "expm1", "log1p",
  "deg2rad", "rad2deg", "isnan", "isinf", "factorial",
  "erf", "erfc", "gamma", "lgamma", "sinc",
  "max", "min", "sum", "mean", "prod", "median", "stdev", "variance",
  "size", "length", "numel", "num-el",
  // these only move the numbers (squash takes out dimensions of length 1)
  "squash",
]);

// Step 07: Remove_BuiltInEquations (eqSolverOld.js lines 861-877)
// Evaluates merged function tokens like "sin(3.14)" by calling the
// corresponding BuiltinFn and replacing the token with the numeric result.
// Each argument is solved via runPipeline so units are properly converted.
// Special cases:
//   real(z)  → real part of z
//   imag(z)  → imaginary part of z
//   conj(z)  → z with negated imaginary part
//   floor/ceil(expr, unit) → second arg resolved as unit conv_factor
//   bisect(f(x), xl, xu, es?, maxit?)    → root-finding; rawArgs[0] evaluated with sub-pipeline
//   secant(f(x), x1, x2, es?, maxit?)    → root-finding; rawArgs[0] evaluated with sub-pipeline
//   falsepos(f(x), xl, xu, es?, maxit?)  → root-finding; rawArgs[0] evaluated with sub-pipeline
//   incsearch(f(x), xmin, xmax, ns?)     → bracket search; rawArgs[0] evaluated with sub-pipeline
//   ode4(x_vector, y0, expr)             → RK4 integration; rawArgs[2] evaluated at each step with x and y injected
//   fourier(data)                         → complex DFT; encodes both real and imag parts
export const removeBuiltinEquations: StepFn = async (ctx: SolveContext): Promise<SolveContext> => {
  const tokens   = [...ctx.tokens];
  const keyArray = [...ctx.keyArray];
  const errors   = [...ctx.errors];
  // Set when a calculus function propagates derived units to the output solution.
  let derivedSolution: typeof ctx.solution | undefined;
  // True when that was set by root, power or sqrt. It is only right if the call is the whole
  // right-hand side. In `nu / (D * sqrt(...))` the result's unit comes from the postfix step,
  // and a stale sqrt unit would stay on a dimensionless result.
  let derivedFromPower = false;

  for (let i = 0; i < tokens.length; i++) {
    const parsed = parseFunctionToken(tokens[i]);
    if (!parsed) continue;

    const builtin = BUILTIN_FUNCTIONS.get(parsed.name)!;
    // A function that turns numbers into NaN has been given something outside what it accepts (sqrt(-4), ln(-1), asin(2)).
    // Say which function, instead of letting the NaN reach step 26 as "not a number".
    const fn: typeof builtin = async (fnArgs, fnCtx) => {
      const out = await builtin(fnArgs, fnCtx);
      const hasNaN = (m: unknown) => !!m && typeof m === "object" && Object.values(m as Record<string, unknown>).some((v) => typeof v === "number" && Number.isNaN(v));
      if (hasNaN(out) && !fnArgs.some(hasNaN)) {
        throw new Error(`${parsed.name}() has no real answer for this input. The square root or logarithm of a negative number, and asin or acos of a value outside -1 to 1, are examples.`);
      }
      return out;
    };
    // For the unit rules in `finally` below: the token this function replaces, the number of tokens before it ran,
    // and its arguments once they are solved.
    const tokenBefore = tokens[i];
    const tokenCountBefore = tokens.length;
    let solvedArgs: ComplexResult[] = [];

    try {
      // sqrt() has no arguments, though the call text holds one empty one.
      const written = parsed.rawArgs.length === 1 && parsed.rawArgs[0].trim() === "" ? 0 : parsed.rawArgs.length;
      const wrongCount = arityError(parsed.name, written);
      if (wrongCount) throw new Error(wrongCount);

      // Evaluate all args, capturing both real and imag parts
      const complexArgs: ComplexResult[] = await Promise.all(
        parsed.rawArgs.map((a, idx) => solveArgComplex(a, ctx, !isExpressionArg(parsed.name, idx, parsed.rawArgs.length)))
      );
      solvedArgs = complexArgs;

      const manyDims = complexArgs.find((a) => numDims(sizeFromKeys(Object.keys(a.real))) > 2);
      if (manyDims && !ANY_DIMENSION_FNS.has(parsed.name)) {
        throw new Error(`${parsed.name}() works on matrices with one or two dimensions, but was given a matrix that is ${sizeFromKeys(Object.keys(manyDims.real))}. Take out one part of it first, for example M[:][:][0].`);
      }

      if (ORDERED_FNS.has(parsed.name) && complexArgs.some((a) => Object.values(a.imag ?? {}).some((v) => v !== 0))) {
        throw new Error(`complex numbers cannot be ordered; use ${parsed.name}(abs(z)) to compare magnitudes`);
      }

      if (parsed.name === "sign" && complexArgs.length > 1 && hasImag(complexArgs[0])) {
        throw new Error("sign() with a value for each case needs a real number: a complex number has no positive or negative");
      }

      const anyImag = complexArgs.some((a) => hasImag(a));
      if (anyImag) {
        const n = parsed.name;
        const supported =
          COMPLEX_FNS.has(n) || LINEAR_FNS.has(n) || PER_PART_FNS.has(n) || STRUCTURAL_FNS.has(n) ||
          BILINEAR_FNS.has(n) || COMPLEX_OK.has(n) || COMPLEX_LINALG_FNS.has(n) || COMPLEX_STATS_FNS.has(n) || COMPLEX_SPECIAL_FNS.has(n) ||
          MAGNITUDE_FNS.has(n) || n in DATA_LINEAR_FNS || EITHER_PART_FNS.has(n) || COMPLEX_NUMERICAL.has(n);
        if (!supported) {
          if (REAL_INTERVAL_FNS.has(n)) {
            throw new Error(`${n}() needs a real interval: it looks for a sign change of f(x), and a complex number has no sign. Use secant() to find a complex root`);
          }
          throw new Error(`complex arguments are not supported by ${n}()` + (n === "randn" ? ": its arguments are sizes, which must be real numbers" : ""));
        }
      }

      // Functions with a complex version (abs, sqrt, exp, ln, sin, power, prod, ...).
      if (anyImag && COMPLEX_FNS.has(parsed.name)) {
        const res = applyComplex(parsed.name, complexArgs.map((a) => ({ real: a.real, imag: a.imag ?? {} })))!;
        tokens[i] = encodeResult(res.real, res.imag);
        keyArray[i] = 0;
        // Units: abs keeps the unit, sqrt halves it, power multiplies it by the exponent, dotmult/dotdiv add/subtract.
        let outBase: number[] | undefined;
        const b0 = complexArgs[0]?.baseUnits, b1 = complexArgs[1]?.baseUnits;
        if (parsed.name === "abs" || parsed.name === "cumprod") outBase = b0; // cumprod keeps the unit of its argument (see __tests__/stats/cumprod.test.ts)
        else if (parsed.name === "sqrt") outBase = b0?.map((v) => v / 2);
        else if (parsed.name === "power") {
          if (hasImag(complexArgs[0]) && hasUnit(b1)) throw new Error("power(): a unit cannot be raised to a complex exponent");
          outBase = b1?.map((v) => v * (complexArgs[0]?.real?.["0-0"] ?? 1));
        } else if (parsed.name === "dotmult" || parsed.name === "dotdiv") {
          const sgn = parsed.name === "dotdiv" ? -1 : 1;
          if (hasUnit(b0) || hasUnit(b1)) outBase = Array.from({ length: 8 }, (_, idx) => (b0?.[idx] ?? 0) + sgn * (b1?.[idx] ?? 0));
        }
        if (hasUnit(outBase)) {
          const unitStr = baseArrayToUnitString(outBase!);
          tokens.splice(i + 1, 0, unitStr);
          keyArray.splice(i + 1, 0, 1);
          i++;
          if ((parsed.name === "sqrt" || parsed.name === "power") && !ctx.solution.units) {
            derivedSolution = { ...ctx.solution, units: unitStr, baseUnits: outBase as UnitBaseArray };
            derivedFromPower = true;
          }
        }
        continue;
      }

      // Linear algebra on complex matrices (solve, lstsq, qr, svd, eig, pinv, ...). gausse has its own block below for units.
      if (anyImag && COMPLEX_LINALG_FNS.has(parsed.name) && parsed.name !== "gausse") {
        const res = applyComplexLinalg(parsed.name, complexArgs.map((a) => ({ real: a.real, imag: a.imag ?? {} })));
        tokens[i] = encodeResult(res.real, res.imag);
        keyArray[i] = 0;
        continue;
      }

      // Special, number-theoretic, probability and fitting functions of complex arguments (erf, gamma, mod, normcdf, polyfit, ...).
      if (anyImag && COMPLEX_SPECIAL_FNS.has(parsed.name)) {
        const res = await applyComplexSpecial(parsed.name, complexArgs.map((a) => ({ real: a.real, imag: a.imag ?? {} })), ctx);
        if (res.extra) ctx.extraOutputs = res.extra;
        tokens[i] = encodeResult(res.real, res.imag);
        keyArray[i] = 0;
        continue;
      }

      // det(A) of a complex matrix
      if (anyImag && parsed.name === "det") {
        const a = complexArgs[0];
        const n = Math.round(Math.sqrt(Object.keys({ ...a.real, ...a.imag }).length));
        const d = complexDet({ real: a.real, imag: a.imag ?? {} }, n);
        tokens[i] = encodeResult({ "0-0": d.re }, { "0-0": d.im });
        keyArray[i] = 0;
        continue;
      }

      // matpow(A, n) of a complex matrix: repeated complex multiplication
      if (anyImag && parsed.name === "matpow") {
        const a = complexArgs[0];
        const n = complexArgs[1]?.real?.["0-0"] ?? 1;
        if (!Number.isInteger(n) || n < 0) throw new Error("matpow(): a complex matrix needs a whole-number exponent of 0 or more");
        const dim = Math.round(Math.sqrt(Object.keys({ ...a.real, ...a.imag }).length));
        const size = `${dim}x${dim}`;
        const base = { real: a.real, imag: padImag(a), size };
        const idReal: Matrix = {}, idImag: Matrix = {};
        for (let r = 0; r < dim; r++) for (let c = 0; c < dim; c++) { idReal[`${r}-${c}`] = r === c ? 1 : 0; idImag[`${r}-${c}`] = 0; }
        let acc = { real: idReal, imag: idImag, size };
        for (let k = 0; k < n; k++) {
          const next = cMatMul(acc, base);
          if (!next) throw new Error("matpow(): the matrix must be square");
          acc = next;
        }
        tokens[i] = encodeResult(acc.real, acc.imag);
        keyArray[i] = 0;
        continue;
      }

      // norm of a complex vector or matrix: the p-norm of the magnitudes of all the entries (as the real norm does)
      if (anyImag && parsed.name === "norm") {
        const a = complexArgs[0];
        const keys = Object.keys({ ...a.real, ...a.imag });
        const mags: Matrix = {};
        for (const k of keys) mags[k] = Math.hypot(a.real[k] ?? 0, a.imag?.[k] ?? 0);
        const pArg = complexArgs[1]?.real ?? { "0-0": 2 };
        const normResult = await fn([mags, pArg], ctx);
        const aBase = a.baseUnits;
        tokens[i] = encodeMatrix(normResult, "1x1", undefined, hasUnit(aBase) ? [...aBase!] : undefined);
        keyArray[i] = 0;
        continue;
      }

      // ── Special case: real(z) → real part ───────────────────────────────
      if (parsed.name === "real") {
        const r = complexArgs[0]?.real ?? { "0-0": 0 };
        const size = inferSize(r);
        tokens[i] = encodeMatrix(r, size.includes("x") ? size : "1x1");
        keyArray[i] = 0;
        continue;
      }

      // ── Special case: imag(z) → imaginary part ───────────────────────────
      if (parsed.name === "imag") {
        const im = complexArgs[0]?.imag ?? { "0-0": 0 };
        const size = inferSize(im);
        tokens[i] = encodeMatrix(im, Object.keys(im).length > 0 ? size : "1x1");
        keyArray[i] = 0;
        continue;
      }

      // ── Special case: bisect(f(x), xl, xu, es?, maxit?) ─────────────────
      // The function expression (rawArgs[0]) must NOT be pre-evaluated;
      // bisectImpl evaluates it with different x values via sub-pipelines.
      if (parsed.name === "bisect") {
        const xl    = complexArgs[1]?.real["0-0"] ?? 0;
        const xu    = complexArgs[2]?.real["0-0"] ?? 1;
        const es    = parsed.rawArgs.length > 3 ? (complexArgs[3]?.real["0-0"] ?? 0.001) : 0.001;
        const maxit = parsed.rawArgs.length > 4 ? Math.round(complexArgs[4]?.real["0-0"] ?? 50) : 50;
        const xUnit = boundsUnit("bisect", complexArgs[1], complexArgs[2]);
        const res = await bisectImpl(parsed.rawArgs[0], xl, xu, es, maxit, ctx, xUnit);
        const size = `1x${Object.keys(res).length}`;
        tokens[i] = encodeMatrix(res, size, undefined, xUnit?.baseUnits);
        keyArray[i] = 0;
        continue;
      }

      // ── Special case: nsolve(eq1..eqn, x1, g1, ..., xn, gn) ──────────────
      // Coupled nonlinear equations. The first unknown is the result; the others go out through extraOutputs, each with its own unit.
      if (parsed.name === "nsolve") {
        const argc = parsed.rawArgs.length;
        if (argc < 3 || argc % 3 !== 0) throw new Error("nsolve(): give n equations, then each of the n unknowns followed by its starting guess: nsolve(eq1, eq2, x1, guess1, x2, guess2)");
        const n = argc / 3;
        const unknowns = Array.from({ length: n }, (_, j) => {
          const name = parsed.rawArgs[n + 2 * j].trim();
          if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new Error(`nsolve(): "${name}" is not a variable name`);
          const g = complexArgs[n + 2 * j + 1];
          return { name, re: g?.real["0-0"] ?? 0, im: g?.imag?.["0-0"] ?? 0, unit: unitOf(g) };
        });
        const dup = unknowns.find((u, j) => unknowns.findIndex((v) => v.name === u.name) !== j);
        if (dup) throw new Error(`nsolve(): "${dup.name}" is listed twice`);
        const res = await nsolveImpl(parsed.rawArgs.slice(0, n), unknowns, 1e-9, 100, ctx);
        const one = (v: number) => ({ "0-0": v });
        tokens[i] = encodeMatrix(one(res.re[0]), "1x1", res.im[0] !== 0 ? one(res.im[0]) : undefined, unknowns[0].unit?.baseUnits);
        keyArray[i] = 0;
        ctx.extraOutputs = res.re.slice(1).map(one);
        ctx.extraOutputsImag = res.im.slice(1).map(one);
        ctx.extraOutputUnits = unknowns.slice(1).map((u) => u.unit);
        continue;
      }

      // ── Special case: secant(f(x), x1, x2, es?, maxit?) ─────────────────
      if (parsed.name === "secant") {
        const x1    = complexArgs[1]?.real["0-0"] ?? 0;
        const x2    = complexArgs[2]?.real["0-0"] ?? 1;
        const es    = parsed.rawArgs.length > 3 ? (complexArgs[3]?.real["0-0"] ?? 0.0001) : 0.0001;
        const maxit = parsed.rawArgs.length > 4 ? Math.round(complexArgs[4]?.real["0-0"] ?? 50) : 50;
        const xUnit = boundsUnit("secant", complexArgs[1], complexArgs[2]);
        const z1 = hasImag(complexArgs[1]) || hasImag(complexArgs[2]);
        let complexRes: { real: Matrix; imag: Matrix } | undefined;
        let res: Matrix = {};
        if (!z1) {
          try { res = await secantImpl(parsed.rawArgs[0], x1, x2, es, maxit, ctx, xUnit); }
          catch (e) { if (!(e instanceof ComplexValueError)) throw e; }
        }
        if (z1 || Object.keys(res).length === 0) {
          // Complex starting points, or f(x) gave a complex value: the same iteration with complex numbers.
          complexRes = await secantComplexImpl(
            parsed.rawArgs[0],
            { re: x1, im: complexArgs[1]?.imag?.["0-0"] ?? 0 }, { re: x2, im: complexArgs[2]?.imag?.["0-0"] ?? 0 },
            es, maxit, ctx, xUnit,
          );
        }
        if (complexRes) {
          tokens[i] = encodeMatrix(complexRes.real, "1x3", complexRes.imag, xUnit?.baseUnits);
          keyArray[i] = 0;
          continue;
        }
        const size = `1x${Object.keys(res).length}`;
        tokens[i] = encodeMatrix(res, size, undefined, xUnit?.baseUnits);
        keyArray[i] = 0;
        continue;
      }

      // ── Special case: falsepos(f(x), xl, xu, es?, maxit?) ───────────────
      if (parsed.name === "falsepos") {
        const xl    = complexArgs[1]?.real["0-0"] ?? 0;
        const xu    = complexArgs[2]?.real["0-0"] ?? 1;
        const es    = parsed.rawArgs.length > 3 ? (complexArgs[3]?.real["0-0"] ?? 0.001) : 0.001;
        const maxit = parsed.rawArgs.length > 4 ? Math.round(complexArgs[4]?.real["0-0"] ?? 50) : 50;
        const xUnit = boundsUnit("falsepos", complexArgs[1], complexArgs[2]);
        const res = await falsePosImpl(parsed.rawArgs[0], xl, xu, es, maxit, ctx, xUnit);
        const size = `1x${Object.keys(res).length}`;
        tokens[i] = encodeMatrix(res, size, undefined, xUnit?.baseUnits);
        keyArray[i] = 0;
        continue;
      }

      // ── Special case: incsearch(f(x), xmin, xmax, ns?) ──────────────────
      if (parsed.name === "incsearch") {
        const xmin = complexArgs[1]?.real["0-0"] ?? 0;
        const xmax = complexArgs[2]?.real["0-0"] ?? 1;
        const ns   = parsed.rawArgs.length > 3 ? Math.round(complexArgs[3]?.real["0-0"] ?? 50) : 50;
        const xUnit = boundsUnit("incsearch", complexArgs[1], complexArgs[2]);
        const res = await incSearchImpl(parsed.rawArgs[0], xmin, xmax, ns, ctx, xUnit);
        const keys = Object.keys(res);
        let maxRow = 0, maxCol = 0;
        for (const k of keys) {
          const [r, c] = k.split("-").map(Number);
          if (r > maxRow) maxRow = r;
          if (c > maxCol) maxCol = c;
        }
        const size = keys.length > 1 ? `${maxRow + 1}x${maxCol + 1}` : "1x1";
        tokens[i] = encodeMatrix(res, size, undefined, xUnit?.baseUnits);
        keyArray[i] = 0;
        continue;
      }

      // ── Special case: ode4(x, y0, expr) ─────────────────────────────────
      // Matches original Python ODE4(x_vector, y0, derivative_expression).
      // The derivative expression (rawArgs[2]) must NOT be pre-evaluated;
      // ode4Impl re-evaluates it at each step with x and y injected.
      if (parsed.name === "ode4") {
        if (parsed.rawArgs.length < 3) {
          errors.push("ode4: requires 3 arguments — ode4(x_vector, y0, expr)");
          tokens[i] = "0";
          keyArray[i] = 0;
          continue;
        }
        // Starting values with different units, [0m, 0m/s]: each state keeps its own unit, and the result is plain
        // numbers in SI units (a matrix cannot hold two units).
        const perState = await perStateInitialValues(parsed.rawArgs[1] ?? "", ctx);
        const xMat  = complexArgs[0]?.real ?? { "0-0": 0 };
        const y0Mat = perState ? perState.re : (complexArgs[1]?.real ?? { "0-0": 0 });
        const y0Imag = perState ? perState.im : (complexArgs[1]?.imag ?? {});
        const xUnit = unitOf(complexArgs[0]);
        const yUnit = perState ? undefined : unitOf(complexArgs[1]);
        const yUnits = perState?.units;
        let res: Matrix = {};
        let resImag: Matrix | undefined;
        const zIn = hasImag(complexArgs[0]) || (perState ? Object.values(perState.im).some((v) => v !== 0) : hasImag(complexArgs[1]));
        let needComplex = zIn;
        if (!zIn) {
          try { res = await ode4Impl(parsed.rawArgs[2], xMat, y0Mat, ctx, xUnit, yUnit, yUnits); }
          catch (e) { if (!(e instanceof ComplexValueError)) throw e; needComplex = true; }
        }
        if (needComplex) {
          // Complex states (or x): the same Runge-Kutta steps with complex numbers.
          const cr = await ode4ComplexImpl(
            parsed.rawArgs[2], complexArgs[0]?.real ?? { "0-0": 0 }, complexArgs[0]?.imag ?? {},
            y0Mat, y0Imag, ctx, xUnit, yUnit, yUnits,
          );
          res = cr.real; resImag = cr.imag;
        }
        const resKeys = Object.keys(res);
        let maxRow = 0, maxCol = 0;
        for (const k of resKeys) {
          const [r, c] = k.split("-").map(Number);
          if (r > maxRow) maxRow = r;
          if (c > maxCol) maxCol = c;
        }
        const size = resKeys.length > 1 ? `${maxRow + 1}x${maxCol + 1}` : "1x1";
        tokens[i] = encodeMatrix(res, size, resImag, yUnit?.baseUnits);
        keyArray[i] = 0;
        continue;
      }

      // ── Special case: conj(z) → conjugate (negate imag) ─────────────────
      if (parsed.name === "conj") {
        const { real, imag } = complexArgs[0] ?? { real: { "0-0": 0 }, imag: { "0-0": 0 } };
        const negImag: Matrix = {};
        for (const [k, v] of Object.entries(imag)) negImag[k] = -v;
        const size = inferSize(real);
        tokens[i] = encodeMatrix(real, Object.keys(real).length > 0 ? size : "1x1", negImag);
        keyArray[i] = 0;
        continue;
      }

      // ── Special case: root(n, val) — handle negative radicands as complex ──
      // root(2, -4) → 2i  (even root of negative → imaginary)
      // root(3, -8) → -2  (odd root of negative → negative real)
      // root(n, complex) → uses polar form: r^(1/n) * e^(iθ/n)
      if (parsed.name === "root") {
        const n = complexArgs[0]?.real["0-0"] ?? 2;
        const rVal = complexArgs[1]?.real ?? { "0-0": 0 };
        const iVal = complexArgs[1]?.imag ?? {};
        const realOut: Matrix = {};
        const imagOut: Matrix = {};
        const keys = Object.keys(rVal);
        for (const key of keys) {
          const re = rVal[key] ?? 0;
          const im = iVal[key] ?? 0;
          if (im === 0 && re >= 0) {
            // Positive real: simple nth root
            realOut[key] = Math.pow(re, 1 / n);
            imagOut[key] = 0;
          } else if (im === 0 && Number.isInteger(n) && n % 2 === 1) {
            // Odd root of negative real → negative real
            realOut[key] = -Math.pow(-re, 1 / n);
            imagOut[key] = 0;
          } else {
            // Complex or negative-even: use polar form
            const r = Math.sqrt(re * re + im * im);
            const theta = Math.atan2(im, re);
            const mag = Math.pow(r, 1 / n);
            realOut[key] = mag * Math.cos(theta / n);
            imagOut[key] = mag * Math.sin(theta / n);
          }
        }
        const size = keys.length > 0 ? inferSize(realOut) : "1x1";
        const hasImag = Object.values(imagOut).some((v) => v !== 0);
        tokens[i] = encodeMatrix(realOut, size, hasImag ? imagOut : undefined);
        keyArray[i] = 0;

        // Propagate units: output_units = x_units ^ (1/n)
        const xUnits = complexArgs[1]?.baseUnits;
        if (n !== 0 && xUnits?.some((v) => v !== 0)) {
          const outputBase = xUnits.map((v) => v / n);
          if (outputBase.some((v) => v !== 0)) {
            const unitStr = baseArrayToUnitString(outputBase);
            // Always inject a unit token so add/sub compatibility checks see the unit
            tokens.splice(i + 1, 0, unitStr);
            keyArray.splice(i + 1, 0, 1);
            i++;
            // Record in derivedSolution if this equation had no prior units
            if (!ctx.solution.units) {
              derivedSolution = { ...ctx.solution, units: unitStr, baseUnits: outputBase as UnitBaseArray };
              derivedFromPower = true;
            }
          }
        }
        continue;
      }

      // ── Special case: fourier(data) → complex DFT result ────────────────
      // Returns a complex row vector; imag part computed via fourierImag helper.
      if (parsed.name === "fourier") {
        const dataArg = complexArgs[0]?.real ?? { "0-0": 0 };
        const dataImag = complexArgs[0]?.imag ?? {};
        const N = Object.keys(dataArg).length;
        const realOut: Matrix = {};
        const imagOut: Matrix = {};
        if (hasImag(complexArgs[0])) {
          // Complex input: the DFT of x + i·y, with the full spectrum X[k] = Σ x[b]·e^(-2πi·k·b/N).
          const sig = Array.from({ length: N }, (_, b) =>
            cx(dataArg[`0-${b}`] ?? dataArg[`${b}-0`] ?? 0, dataImag[`0-${b}`] ?? dataImag[`${b}-0`] ?? 0));
          complexDft(sig).forEach((z, k) => { realOut[`0-${k}`] = z.re; imagOut[`0-${k}`] = z.im; });
          tokens[i] = encodeMatrix(realOut, N > 0 ? `1x${N}` : "1x1", imagOut);
          keyArray[i] = 0;
          continue;
        }
        for (let k = 0; k < N; k++) {
          const vals: number[] = [];
          for (let b = 0; b < N; b++) vals.push(dataArg[`0-${b}`] ?? dataArg[`${b}-0`] ?? 0);
          let re = 0, im = 0;
          for (let b = 0; b < N; b++) {
            const angle = -2 * Math.PI * k * b / N;
            re += vals[b] * Math.cos(angle);
            im += vals[b] * Math.sin(angle);
          }
          realOut[`0-${k}`] = re;
          imagOut[`0-${k}`] = im;
        }
        const size = N > 0 ? `1x${N}` : "1x1";
        tokens[i] = encodeMatrix(realOut, size, imagOut);
        keyArray[i] = 0;
        continue;
      }

      // ── Special case: norm(a, p) → the length of a vector has the unit of its elements ──
      // Without this norm(r) with r in metres came back unitless, so r/norm(r) kept metres
      // instead of being a unitless direction, and gaussE with it gave kg/s² instead of N.
      if (parsed.name === "norm") {
        const aArg = complexArgs[0] ?? { real: {}, imag: {} };
        const pArg = complexArgs[1]?.real ?? { "0-0": 2 };
        const realResult = await fn([aArg.real, pArg], ctx);
        const aBase = aArg.baseUnits;
        tokens[i] = encodeMatrix(realResult, "1x1", undefined, aBase && aBase.some((v) => v !== 0) ? [...aBase] : undefined);
        keyArray[i] = 0;
        continue;
      }

      // ── Special case: transpose(a) → only rearranges elements, so units pass through ──
      // Without this transpose(xn) with xn in metres came back unitless, which then made
      // Inc*transpose(xn), and every length derived from it, unitless.
      if (parsed.name === "transpose") {
        const aArg = complexArgs[0] ?? { real: {}, imag: {} };
        const realResult = await fn([aArg.real], ctx);
        const imagResult = hasImag(aArg) ? await fn([padImag(aArg)], ctx) : undefined;
        const size = Object.keys(realResult).length > 0 ? inferSize(realResult) : "1x1";
        const aBase = aArg.baseUnits;
        tokens[i] = encodeMatrix(realResult, size, imagResult, aBase && aBase.some((v) => v !== 0) ? [...aBase] : undefined);
        keyArray[i] = 0;
        continue;
      }

      // ── Special case: append(a, b, dim) → result keeps the unit of its parts ──
      // Values are already SI, so only the unit label needs carrying. If both parts have
      // the same unit, that is the result's unit. A unitless part (e.g. zero padding) takes
      // on the other part's unit. Two different units can't share one matrix → error.
      if (parsed.name === "append") {
        const aArg = complexArgs[0] ?? { real: {}, imag: {} };
        const bArg = complexArgs[1] ?? { real: {}, imag: {} };
        const idxArg = complexArgs[2] ?? { real: { "0-0": 0 }, imag: {} };
        const realResult = await fn([aArg.real, bArg.real, idxArg.real], ctx);
        const appendImag = hasImag(aArg) || hasImag(bArg) ? await fn([padImag(aArg), padImag(bArg), idxArg.real], ctx) : undefined;
        const size = Object.keys(realResult).length > 0 ? inferSize(realResult) : "1x1";

        const hasUnits = (b?: number[]) => !!b && b.some((v) => v !== 0);
        const aBase = hasUnits(aArg.baseUnits) ? aArg.baseUnits! : undefined;
        const bBase = hasUnits(bArg.baseUnits) ? bArg.baseUnits! : undefined;
        let outputBase: number[] | undefined = aBase ?? bBase;
        if (aBase && bBase && aBase.some((v, idx) => v !== (bBase[idx] ?? 0))) {
          errors.push(
            `Append: cannot join matrices with different units (${baseArrayToUnitString(aBase)} and ${baseArrayToUnitString(bBase)})`,
          );
          outputBase = undefined;
        }

        tokens[i] = encodeMatrix(realResult, size, appendImag, outputBase ? [...outputBase] : undefined);
        keyArray[i] = 0;
        continue;
      }

      // ── Special case: dotdiv(a, b) / dotmult(a, b) → element-wise unit propagation ──
      // Without this the result came back unitless, so e.g. E*DotDiv(A, L) lost the m²/m
      // and everything downstream (gaussE, force/displacement results) was mislabelled.
      // output_units = a_units - b_units (dotdiv) or a_units + b_units (dotmult)
      if (parsed.name === "dotdiv" || parsed.name === "dotmult") {
        const aArg = complexArgs[0] ?? { real: {}, imag: {} };
        const bArg = complexArgs[1] ?? { real: {}, imag: {} };
        const realResult = await fn([aArg.real, bArg.real], ctx);
        const size = Object.keys(realResult).length > 0 ? inferSize(realResult) : "1x1";

        const aBase = aArg.baseUnits ?? [];
        const bBase = bArg.baseUnits ?? [];
        const sign = parsed.name === "dotdiv" ? -1 : 1;
        const outputBase = Array.from({ length: 8 }, (_, idx) =>
          (aBase[idx] ?? 0) + sign * (bBase[idx] ?? 0)
        );

        tokens[i] = encodeMatrix(realResult, size, undefined, outputBase.some((v) => v !== 0) ? outputBase : undefined);
        keyArray[i] = 0;
        continue;
      }

      // ── Special case: gausse(A, b) → propagate units from b (minus units of A) ──
      // output_units = b_units / a_units (base-unit subtraction)
      // We embed the computed base units into the MATRIX token so step 26
      // propagates them correctly and step 27 can find the named unit.
      if (parsed.name === "gausse") {
        const aArg = complexArgs[0] ?? { real: {}, imag: {} };
        const bArg = complexArgs[1] ?? { real: { "0-0": 0 }, imag: { "0-0": 0 } };
        const gaussComplex = hasImag(aArg) || hasImag(bArg)
          ? applyComplexLinalg("gausse", [{ real: aArg.real, imag: aArg.imag ?? {} }, { real: bArg.real, imag: bArg.imag ?? {} }])
          : null;
        const realResult = gaussComplex ? gaussComplex.real : await fn([aArg.real, bArg.real], ctx);
        const resultKeys = Object.keys(realResult);
        let maxRow = 0, maxCol = 0;
        for (const key of resultKeys) {
          const [r, c] = key.split("-").map(Number);
          if (r > maxRow) maxRow = r;
          if (c > maxCol) maxCol = c;
        }
        const size = resultKeys.length > 0 ? `${maxRow + 1}x${maxCol + 1}` : "1x1";

        // Compute output base units from argument base units
        const bBase = bArg.baseUnits;
        const aBase = aArg.baseUnits;
        let outputBase: number[] | undefined;
        if (bBase && bBase.some((v) => v !== 0)) {
          if (aBase && aBase.some((v) => v !== 0)) {
            outputBase = bBase.map((b, idx) => b - (aBase[idx] ?? 0));
          } else {
            outputBase = [...bBase];
          }
        }

        tokens[i] = encodeMatrix(realResult, size, gaussComplex?.imag, outputBase);
        keyArray[i] = 0;
        continue;
      }

      // ── Special case: derivative(y, h, order, accuracy) ─────────────────
      // Output units = y_units / h_units^order
      if (parsed.name === "derivative") {
        const args: Matrix[] = complexArgs.map((ca) => ca.real);
        if (anyImag) {
          const order = Math.round(complexArgs[2]?.real?.["0-0"] ?? 1);
          const cr = await derivativeComplex(
            fn, complexArgs[0].real, complexArgs[0].imag ?? {},
            { re: complexArgs[1]?.real?.["0-0"] ?? 1, im: complexArgs[1]?.imag?.["0-0"] ?? 0 },
            order, complexArgs[3]?.real, ctx,
          );
          tokens[i] = encodeResult(cr.real, cr.imag);
        } else {
          const realResult = await fn(args, ctx);
          tokens[i] = encodeResult(realResult);
        }
        keyArray[i] = 0;

        if (!ctx.solution.units) {
          const yBase = complexArgs[0]?.baseUnits ?? [];
          const hBase = complexArgs[1]?.baseUnits ?? [];
          const order = Math.round(complexArgs[2]?.real?.["0-0"] ?? 1);
          const outputBase = Array.from({ length: 8 }, (_, idx) =>
            (yBase[idx] ?? 0) - order * (hBase[idx] ?? 0)
          );
          if (outputBase.some((v) => v !== 0)) {
            const unitStr = baseArrayToUnitString(outputBase);
            derivedSolution = { ...ctx.solution, units: unitStr };
          }
        }
        continue;
      }

      // ── Special case: derivativeun(xdata, ydata, newxdata) ──────────────
      // Output units = y_units / x_units  (first-order Lagrange derivative)
      if (parsed.name === "derivativeun") {
        const args: Matrix[] = complexArgs.map((ca) => ca.real);
        if (anyImag) {
          const cv = (a: ComplexResult | undefined) => {
            const m = { ...(a?.real ?? {}), ...(a?.imag ?? {}) };
            return Object.keys(m).sort((p, q) => { const [pr, pc] = p.split("-").map(Number); const [qr, qc] = q.split("-").map(Number); return pr !== qr ? pr - qr : pc - qc; })
              .map((k) => ({ re: a?.real?.[k] ?? 0, im: a?.imag?.[k] ?? 0 }));
          };
          const cr = derivativeunComplex(cv(complexArgs[0]), cv(complexArgs[1]), cv(complexArgs[2]));
          tokens[i] = encodeResult(cr.real, cr.imag);
        } else {
          const realResult = await fn(args, ctx);
          tokens[i] = encodeResult(realResult);
        }
        keyArray[i] = 0;

        if (!ctx.solution.units) {
          const xBase = complexArgs[0]?.baseUnits ?? [];
          const yBase = complexArgs[1]?.baseUnits ?? [];
          const outputBase = Array.from({ length: 8 }, (_, idx) =>
            (yBase[idx] ?? 0) - (xBase[idx] ?? 0)
          );
          if (outputBase.some((v) => v !== 0)) {
            const unitStr = baseArrayToUnitString(outputBase);
            derivedSolution = { ...ctx.solution, units: unitStr };
          }
        }
        continue;
      }

      // ── Special case: integrate(xdata, ydata) ────────────────────────────
      // Output units = x_units * y_units
      if (parsed.name === "integrate") {
        const args: Matrix[] = complexArgs.map((ca) => ca.real);
        if (anyImag) {
          // The trapezoid sum is linear in x and in y: f(xr, yr) - f(xi, yi) + i·(f(xr, yi) + f(xi, yr)).
          const xi = padImag(complexArgs[0]), yi = padImag(complexArgs[1] ?? { real: {} });
          const rr = await fn([args[0], args[1] ?? {}], ctx), ii = await fn([xi, yi], ctx);
          const ri = await fn([args[0], yi], ctx), ir = await fn([xi, args[1] ?? {}], ctx);
          tokens[i] = encodeResult({ "0-0": (rr["0-0"] ?? 0) - (ii["0-0"] ?? 0) }, { "0-0": (ri["0-0"] ?? 0) + (ir["0-0"] ?? 0) });
        } else {
          const realResult = await fn(args, ctx);
          tokens[i] = encodeResult(realResult);
        }
        keyArray[i] = 0;

        if (!ctx.solution.units) {
          const xBase = complexArgs[0]?.baseUnits ?? [];
          const yBase = complexArgs[1]?.baseUnits ?? [];
          const outputBase = Array.from({ length: 8 }, (_, idx) =>
            (xBase[idx] ?? 0) + (yBase[idx] ?? 0)
          );
          if (outputBase.some((v) => v !== 0)) {
            const unitStr = baseArrayToUnitString(outputBase);
            derivedSolution = { ...ctx.solution, units: unitStr };
          }
        }
        continue;
      }

      // ── Special case: power(exp, base) ──────────────────────────────────────
      // Output units = base_units ^ exp
      // e.g. power(2, 3m) → 9 m^2
      if (parsed.name === "power") {
        const args: Matrix[] = complexArgs.map((ca) => ca.real);
        const realResult = await fn(args, ctx);
        tokens[i] = encodeResult(realResult);
        keyArray[i] = 0;

        const exp = complexArgs[0]?.real?.["0-0"] ?? 1; // args[0] = exponent
        const argBase = complexArgs[1]?.baseUnits;      // args[1] = base
        if (Object.keys(complexArgs[0]?.real ?? {}).length > 1 && argBase?.some((v) => v !== 0)) {
          throw new Error("power(): a unit cannot be raised to a vector of different exponents");
        }
        if (argBase?.some((v) => v !== 0)) {
          const outputBase = argBase.map((v) => v * exp);
          if (outputBase.some((v) => v !== 0)) {
            const unitStr = baseArrayToUnitString(outputBase);
            // Always inject a unit token so add/sub compatibility checks see the unit
            tokens.splice(i + 1, 0, unitStr);
            keyArray.splice(i + 1, 0, 1);
            i++;
            // Record in derivedSolution if this equation had no prior units
            if (!ctx.solution.units) {
              derivedSolution = { ...ctx.solution, units: unitStr, baseUnits: outputBase as UnitBaseArray };
              derivedFromPower = true;
            }
          }
        }
        continue;
      }

      // ── Special case: ifElse(testVal, op, compareVal, trueVal[, falseVal]) ─
      // rawArgs[1] is the operator string ("==", "!=", etc.), not an expression.
      if (parsed.name === "ifelse") {
        if (parsed.rawArgs.length < 4 || parsed.rawArgs.length > 5) {
          errors.push(`IfElse: requires 4 or 5 arguments, got ${parsed.rawArgs.length}`);
          tokens[i] = "0";
          keyArray[i] = 0;
          continue;
        }
        const op = parsed.rawArgs[1].trim();
        const [testResult, compareResult, trueResult] = await Promise.all([
          solveArgComplex(parsed.rawArgs[0], ctx),
          solveArgComplex(parsed.rawArgs[2], ctx),
          solveArgComplex(parsed.rawArgs[3], ctx),
        ]);
        const falseResult = parsed.rawArgs[4] !== undefined
          ? await solveArgComplex(parsed.rawArgs[4], ctx)
          : undefined;
        const cplxIf = [testResult, compareResult, trueResult, falseResult].some((a) => a && hasImag(a));
        if (cplxIf) {
          // Complex values can be compared for equality, not for order; either branch can be complex.
          const o = op.replace(/&lt;/g, "<").replace(/&gt;/g, ">").trim();
          if (!["==", "!="].includes(o) && (hasImag(testResult) || hasImag(compareResult))) {
            throw new Error(`ifelse(): complex numbers cannot be ordered with "${o}"; compare abs(z) instead, or use == or !=`);
          }
          const tk = Object.keys({ ...testResult.real, ...testResult.imag }), ck = Object.keys({ ...compareResult.real, ...compareResult.imag });
          const same = tk.length === ck.length && tk.every((k) =>
            (testResult.real[k] ?? 0) === (compareResult.real[k] ?? 0) && (testResult.imag?.[k] ?? 0) === (compareResult.imag?.[k] ?? 0));
          let condTrue: boolean;
          if (o === "==") condTrue = same;
          else if (o === "!=") condTrue = !same;
          else {
            const r = (await import("../functions/utility/if-else")).evaluateIfElse(testResult.real, o, compareResult.real, { "0-0": 1 }, { "0-0": 0 });
            condTrue = r["0-0"] === 1;
          }
          const chosen = condTrue || falseResult === undefined ? trueResult : falseResult;
          if (!condTrue && falseResult === undefined) tokens[i] = "0";
          else tokens[i] = encodeResult(chosen.real, chosen.imag ?? {});
          keyArray[i] = 0;
          if (chosen.units && (condTrue || falseResult !== undefined)) {
            tokens.splice(i + 1, 0, chosen.units);
            keyArray.splice(i + 1, 0, 1);
            i++;
          }
          continue;
        }
        const { evaluateIfElse } = await import("../functions/utility/if-else");
        const result = evaluateIfElse(
          testResult.real, op, compareResult.real, trueResult.real, falseResult?.real,
        );
        tokens[i] = encodeResult(result);
        keyArray[i] = 0;

        // Propagate units from the selected branch.
        // Re-derive which branch was taken to pick the right unit source.
        const testKeys = Object.keys(testResult.real);
        const cmpKeys  = Object.keys(compareResult.real);
        const normOp   = op.replace(/&lt;=/g,"<=").replace(/&gt;=/g,">=").replace(/&lt;/g,"<").replace(/&gt;/g,">").trim();
        let condTrue = false;
        if (normOp === "==")       condTrue = testKeys.length === cmpKeys.length && testKeys.every(k => testResult.real[k] === compareResult.real[k]);
        else if (normOp === "!=")  condTrue = testKeys.length !== cmpKeys.length || testKeys.some(k => testResult.real[k] !== compareResult.real[k]);
        else if (normOp === ">")   condTrue = testKeys.length > 0 && testKeys.every(k => (testResult.real[k]??0) > (compareResult.real[k]??0));
        else if (normOp === "<")   condTrue = testKeys.length > 0 && testKeys.every(k => (testResult.real[k]??0) < (compareResult.real[k]??0));
        else if (normOp === ">=")  condTrue = testKeys.length > 0 && testKeys.every(k => (testResult.real[k]??0) >= (compareResult.real[k]??0));
        else if (normOp === "<=")  condTrue = testKeys.length > 0 && testKeys.every(k => (testResult.real[k]??0) <= (compareResult.real[k]??0));
        const selectedBranch = (condTrue || falseResult === undefined) ? trueResult : falseResult;
        if (selectedBranch.units) {
          tokens.splice(i + 1, 0, selectedBranch.units);
          keyArray.splice(i + 1, 0, 1);
          i++; // skip the injected unit token
        }
        continue;
      }

      // ── Special case: round(expr, unit) — unit-quantized rounding ──────────
      // If the second arg is a unit name, round to the nearest whole unit:
      //   result_in_SI = conv_factor * Math.round(val_in_SI / conv_factor)
      // e.g. round(10235m, km) → 10235/1000=10.235 → round → 10 → *1000 = 10000m
      if (parsed.name === "round" && parsed.rawArgs.length >= 2) {
        const unitName = parsed.rawArgs[1].trim();
        const { SCALE_UNIT_MAP } = await import("../units/scale-unit-data");
        const entry = SCALE_UNIT_MAP.get(unitName);
        if (entry) {
          const mult = entry.conv_factor;
          const realResult: Matrix = {};
          const imagResult: Matrix = {};
          for (const [key, val] of Object.entries(complexArgs[0]?.real ?? {})) {
            realResult[key] = mult * Math.round(val / mult);
          }
          for (const [key, val] of Object.entries(complexArgs[0]?.imag ?? {})) {
            imagResult[key] = mult * Math.round(val / mult);
          }
          const resultKeys = Object.keys(realResult);
          if (resultKeys.length <= 1 && Object.values(imagResult).every((v) => v === 0)) {
            tokens[i] = (realResult["0-0"] ?? 0).toString();
          } else {
            let maxRow = 0, maxCol = 0;
            for (const key of resultKeys) {
              const [r, c] = key.split("-").map(Number);
              if (r > maxRow) maxRow = r;
              if (c > maxCol) maxCol = c;
            }
            const size = `${maxRow + 1}x${maxCol + 1}`;
            tokens[i] = encodeMatrix(realResult, size, Object.keys(imagResult).length ? imagResult : undefined);
          }
          keyArray[i] = 0;
          // Re-inject the input unit — rounding doesn't change dimension
          const roundUnitStr = complexArgs[0]?.units;
          if (roundUnitStr) {
            tokens.splice(i + 1, 0, roundUnitStr);
            keyArray.splice(i + 1, 0, 1);
            i++;
          }
          continue;
        }
      }

      // ── Special case: sqrt(x) — output units = x_units ^ 0.5 ──────────────
      if (parsed.name === "sqrt") {
        const args: Matrix[] = complexArgs.map((ca) => ca.real);
        const realResult = await fn(args, ctx);
        tokens[i] = encodeResult(realResult);
        keyArray[i] = 0;

        const xBase = complexArgs[0]?.baseUnits;
        if (xBase?.some((v) => v !== 0)) {
          const outputBase = xBase.map((v) => v / 2);
          if (outputBase.some((v) => v !== 0)) {
            const unitStr = baseArrayToUnitString(outputBase);
            tokens.splice(i + 1, 0, unitStr);
            keyArray.splice(i + 1, 0, 1);
            i++;
            if (!ctx.solution.units) {
              derivedSolution = { ...ctx.solution, units: unitStr, baseUnits: outputBase as UnitBaseArray };
              derivedFromPower = true;
            }
          }
        }
        continue;
      }

      // ── Standard path: pass real parts as args ───────────────────────────
      const args: Matrix[] = complexArgs.map((ca) =>
        anyImag && MAGNITUDE_FNS.has(parsed.name) && hasImag(ca)
          ? Object.fromEntries(Object.keys({ ...ca.real, ...ca.imag }).map((k) => [k, Math.hypot(ca.real[k] ?? 0, ca.imag?.[k] ?? 0)]))
          : ca.real);

      // floor/ceil: second arg is a unit name, not a numeric expression.
      // Override args[1] with the unit's conv_factor.
      if ((parsed.name === "floor" || parsed.name === "ceil") && parsed.rawArgs.length >= 2) {
        const unitName = parsed.rawArgs[1].trim();
        const { SCALE_UNIT_MAP } = await import("../units/scale-unit-data");
        const entry = SCALE_UNIT_MAP.get(unitName);
        if (entry) {
          args[1] = { "0-0": entry.conv_factor };
        } else {
          throw new Error(`${parsed.name}(): "${unitName}" is not a recognized unit`);
        }
      }

      const realResult = await fn(args, ctx);

      // Apply the same function to the imaginary part for element-wise functions.
      // (floor, ceil, round apply to both; most other functions zero out imag)
      let imagResult: Matrix = {};
      if (parsed.name === "floor" || parsed.name === "ceil" || parsed.name === "round") {
        const imagArgs: Matrix[] = complexArgs.map((ca) => ca.imag);
        if (parsed.name === "floor" || parsed.name === "ceil") {
          // Carry the unit conv_factor arg to imag too (already validated above)
          if (parsed.rawArgs.length >= 2) {
            const unitName = parsed.rawArgs[1].trim();
            const { SCALE_UNIT_MAP } = await import("../units/scale-unit-data");
            const entry = SCALE_UNIT_MAP.get(unitName);
            if (entry) imagArgs[1] = { "0-0": entry.conv_factor };
          }
        }
        imagResult = await fn(imagArgs, ctx);
      } else if (LINEAR_FNS.has(parsed.name)) {
        // Sums and differences of complex values: the imaginary parts add up the same way the
        // real parts do. Each imaginary matrix gets a 0 wherever it has no entry, so it has
        // the same elements as its real part (mean divides by the same count).
        const imagArgs: Matrix[] = complexArgs.map((ca) => {
          const m: Matrix = {};
          for (const k of Object.keys(ca.real)) m[k] = ca.imag?.[k] ?? 0;
          return m;
        });
        imagResult = await fn(imagArgs, ctx);
      } else if (anyImag && (PER_PART_FNS.has(parsed.name) || STRUCTURAL_FNS.has(parsed.name))) {
        // Same function on the imaginary part of the first argument; the other arguments (sizes, counts) are unchanged.
        const imagArgs: Matrix[] = [padImag(complexArgs[0]), ...args.slice(1)];
        imagResult = await fn(imagArgs, ctx);
      } else if (anyImag && parsed.name === "where") {
        // where(cond, a, b) picks between a and b with a real condition: pick the imaginary parts the same way.
        imagResult = await fn([args[0], padImag(complexArgs[1]), padImag(complexArgs[2])], ctx);
      } else if (anyImag && parsed.name in DATA_LINEAR_FNS) {
        // Linear in its data arguments: the same function on the imaginary parts. The other arguments are
        // sizes, counts or positions and must be real.
        const dataIdx = DATA_LINEAR_FNS[parsed.name];
        const imagArgs: Matrix[] = args.map((a, idx) => (dataIdx.includes(idx) ? padImag(complexArgs[idx]) : a));
        complexArgs.forEach((a, idx) => {
          if (!dataIdx.includes(idx) && hasImag(a)) throw new Error(`${parsed.name}(): argument ${idx + 1} must be real`);
        });
        imagResult = await fn(imagArgs, ctx);
      } else if (anyImag && EITHER_PART_FNS.has(parsed.name)) {
        const other = await fn([padImag(complexArgs[0])], ctx);
        for (const k of Object.keys(realResult)) realResult[k] = realResult[k] || other[k] ? 1 : 0;
      } else if (anyImag && COMPLEX_STATS_FNS.has(parsed.name)) {
        const res = applyComplexStats(parsed.name, complexArgs.map((a) => ({ real: a.real, imag: a.imag ?? {} })));
        Object.keys(realResult).forEach((k) => delete realResult[k]);
        Object.assign(realResult, res.real);
        imagResult = res.imag;
      } else if (anyImag && parsed.name === "fft") {
        // Complex signal: all N bins of the spectrum, magnitude scaled by 1/N (a real signal gives the first N/2 bins
        // scaled by 2/N, since its spectrum is mirrored).
        const a = complexArgs[0];
        const len = Object.keys({ ...a.real, ...a.imag }).length;
        let N = 1;
        while (N < len) N <<= 1;
        const sig = Array.from({ length: N }, (_, b) => cx(a.real[`0-${b}`] ?? a.real[`${b}-0`] ?? 0, a.imag?.[`0-${b}`] ?? a.imag?.[`${b}-0`] ?? 0));
        Object.keys(realResult).forEach((k) => delete realResult[k]);
        complexDft(sig).forEach((z, k) => { realResult[`0-${k}`] = Math.hypot(z.re, z.im) / N; });
      } else if (anyImag && BILINEAR_FNS.has(parsed.name)) {
        // f(a, b) is linear in each argument, so (ar + i·ai) and (br + i·bi) combine as
        // f(ar, br) − f(ai, bi) + i·(f(ar, bi) + f(ai, br)).
        const [ar, br] = [complexArgs[0].real, complexArgs[1]?.real ?? {}];
        const [ai, bi] = [padImag(complexArgs[0]), padImag(complexArgs[1] ?? { real: {} })];
        const rest = args.slice(2);
        const rr = await fn([ar, br, ...rest], ctx);
        const ii = await fn([ai, bi, ...rest], ctx);
        const ri = await fn([ar, bi, ...rest], ctx);
        const ir = await fn([ai, br, ...rest], ctx);
        const re: Matrix = {}, im: Matrix = {};
        for (const k of new Set([...Object.keys(rr), ...Object.keys(ii), ...Object.keys(ri), ...Object.keys(ir)])) {
          re[k] = (rr[k] ?? 0) - (ii[k] ?? 0);
          im[k] = (ri[k] ?? 0) + (ir[k] ?? 0);
        }
        Object.keys(realResult).forEach((k) => delete realResult[k]);
        Object.assign(realResult, re);
        imagResult = im;
      }

      // Encode result as complex MATRIX token if result is multi-element,
      // or as a plain number/matrix token for scalar real results.
      const resultKeys = Object.keys(realResult);
      if (resultKeys.length <= 1 && Object.keys(imagResult).every((k) => imagResult[k] === 0)) {
        // Scalar real result
        tokens[i] = (realResult["0-0"] ?? 0).toString();
      } else if (resultKeys.length <= 1) {
        // Scalar complex result
        const rVal = realResult["0-0"] ?? 0;
        const iVal = imagResult["0-0"] ?? 0;
        tokens[i] = encodeMatrix({ "0-0": rVal }, "1x1", { "0-0": iVal });
      } else {
        // Vector/matrix result
        let maxRow = 0, maxCol = 0;
        for (const key of resultKeys) {
          const [r, c] = key.split("-").map(Number);
          if (r > maxRow) maxRow = r;
          if (c > maxCol) maxCol = c;
        }
        const size = `${maxRow + 1}x${maxCol + 1}`;
        tokens[i] = encodeMatrix(realResult, size, Object.keys(imagResult).length ? imagResult : undefined);
      }
      keyArray[i] = 0;

      // ── General unit-transparent function handling ────────────────────────
      // For functions whose output has the same physical dimension as their
      // first argument, re-inject the input base units as a unit token so
      // downstream steps (16/20b) embed them correctly in the result.
      //
      // Note: unit-quantized round/floor/ceil (with a unit second-arg) already
      // `continue`d out of the loop above, so any round/floor/ceil that reaches
      // here is the plain (no-unit-arg) form and should get normal unit injection.
      const UNIT_TRANSPARENT_FNS = new Set([
        "abs", "round", "floor", "ceil", "trunc",
        "min", "max", "minu", "maxu",
        "mean", "median", "mode", "sum", "range", "stdev",
        "cumsum", "cummax", "cummin", "cumprod",
        "sort", "percentile", "quantile", "clip", "diff", "hypot",
        "trace", "csnorm", "rsnorm",
      ]);

      // Functions that take any number of values, spread from scalars, vectors and matrices.
      // Their result has the unit of the arguments. Arguments reach the function already in
      // base units, so mixed units of one dimension (1 m, 4 ft, 24 in) need no conversion; an
      // argument with no unit takes the unit of the others (as in append), but arguments of
      // different dimensions are an error.
      const VARIADIC_FNS = new Set(["min", "max", "minu", "maxu", "mean", "median", "mode", "sum", "range"]);

      if (UNIT_TRANSPARENT_FNS.has(parsed.name)) {
        let inputBaseUnits = complexArgs[0]?.baseUnits;
        if (VARIADIC_FNS.has(parsed.name)) {
          const withUnit = complexArgs.filter((a) => hasUnit(a.baseUnits));
          inputBaseUnits = withUnit[0]?.baseUnits;
          const clash = withUnit.find((a) => a.baseUnits!.some((v, idx) => v !== (inputBaseUnits![idx] ?? 0)));
          if (clash) {
            errors.push(
              `${parsed.name}(): the arguments have different units (${baseArrayToUnitString(inputBaseUnits!)} and ${baseArrayToUnitString(clash.baseUnits!)})`,
            );
            inputBaseUnits = undefined;
          }
        }
        if (inputBaseUnits?.some((v) => v !== 0)) {
          const unitStr = baseArrayToUnitString(inputBaseUnits);
          if (unitStr) {
            tokens.splice(i + 1, 0, unitStr);
            keyArray.splice(i + 1, 0, 1);
            i++;
          }
        }
      }

      // ── Unit-combining function handling ──────────────────────────────────
      // For functions whose output dimension is the product of the two input
      // dimensions (i.e., base exponents are added element-wise).
      // Examples: cross(a, b), dot(a, b)
      const UNIT_COMBINING_FNS = new Set(["cross", "dot"]);
      if (UNIT_COMBINING_FNS.has(parsed.name)) {
        const aBase = complexArgs[0]?.baseUnits;
        const bBase = complexArgs[1]?.baseUnits;
        if (aBase && bBase) {
          const combined = aBase.map((v, idx) => v + (bBase[idx] ?? 0)) as typeof aBase;
          if (combined.some(v => v !== 0)) {
            const unitStr = baseArrayToUnitString(combined);
            if (unitStr) {
              tokens.splice(i + 1, 0, unitStr);
              keyArray.splice(i + 1, 0, 1);
              i++;
            }
          }
        }
      }

    } catch (err) {
      errors.push(`Solve5: Error in ${parsed.name}(): ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      // The unit of the result, for every function that does not set its own above (see unit-rules.ts). This also
      // runs after the `continue` of the complex branches. If the function failed, its token is unchanged: skip.
      if (UNIT_RULES[parsed.name] && tokens[i] !== tokenBefore && tokens.length === tokenCountBefore) {
        try {
          const info: ArgInfo[] = solvedArgs.map((a) => ({
            base: a.baseUnits,
            count: Object.keys({ ...a.real, ...(a.imag ?? {}) }).length,
            scalar: Object.keys(a.real).length === 1 && !hasImag(a) ? a.real["0-0"] : undefined,
          }));
          const base = unitOfResult(parsed.name, info, baseArrayToUnitString);
          if (base !== "none" && ruleHasUnit(base)) {
            const unitStr = baseArrayToUnitString(base);
            if (unitStr) {
              tokens.splice(i + 1, 0, unitStr);
              keyArray.splice(i + 1, 0, 1);
              i++;
            }
          }
        } catch (err) {
          errors.push(`Solve5: Error in ${parsed.name}(): ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    }
  }

  if (derivedFromPower && tokens.filter((_, idx) => keyArray[idx] !== 1).length > 1) derivedSolution = undefined;

  return {
    ...ctx,
    tokens,
    keyArray,
    errors,
    solution: derivedSolution ?? ctx.solution,
  };
};
