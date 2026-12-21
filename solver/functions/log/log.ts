import type { BuiltinFn } from "../../types";
import { elementwise } from "../elementwise";

// log(x, base) — logarithm of every element of x in the given base (10 when omitted), so a vector
// or matrix gives a result of the same size.
export const log: BuiltinFn = async (args, _ctx) => {
  const b = args[1]?.["0-0"] ?? 10;
  const lnb = Math.log(b);
  return elementwise(args[0] ?? { "0-0": 1 }, (v) => Math.log(v) / lnb);
};
