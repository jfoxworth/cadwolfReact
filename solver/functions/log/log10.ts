import type { BuiltinFn } from "../../types";
import { elementwise } from "../elementwise";

// log10(x) — base-10 logarithm of every element, so a vector or matrix gives a result of the same size.
export const log10: BuiltinFn = async (args, _ctx) => {
  return elementwise(args[0] ?? { "0-0": 1 }, Math.log10);
};
