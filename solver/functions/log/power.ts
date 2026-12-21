import type { BuiltinFn, Matrix } from "../../types";

// power(exponent, base) — element-wise in both arguments.
//   scalar exponent, matrix base     → every base element raised to the exponent
//   matrix exponent, scalar base     → the base raised to every exponent element (e.g. power(3*x, e))
//   two matrices of the same shape   → pairwise
// The result has the shape of whichever argument is not a scalar.
export const power: BuiltinFn = async (args, _ctx) => {
  const exp: Matrix = args[0] ?? { "0-0": 1 };
  const base: Matrix = args[1] ?? { "0-0": 0 };
  const expKeys = Object.keys(exp);
  const baseKeys = Object.keys(base);
  const expScalar = expKeys.length <= 1;
  const baseScalar = baseKeys.length <= 1;

  const result: Matrix = {};
  if (expScalar) {
    const e = exp["0-0"] ?? exp[expKeys[0]] ?? 1;
    for (const k of baseKeys) result[k] = Math.pow(base[k] ?? 0, e);
    if (baseKeys.length === 0) result["0-0"] = Math.pow(0, e);
  } else if (baseScalar) {
    const b = base["0-0"] ?? base[baseKeys[0]] ?? 0;
    for (const k of expKeys) result[k] = Math.pow(b, exp[k] ?? 0);
  } else {
    const sameShape = expKeys.length === baseKeys.length && expKeys.every((k) => k in base);
    if (!sameShape) throw new Error("power(): the exponent and the base must be the same size, or one of them a single number");
    for (const k of expKeys) result[k] = Math.pow(base[k] ?? 0, exp[k] ?? 0);
  }
  return result;
};
