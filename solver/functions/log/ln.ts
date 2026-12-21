import type { BuiltinFn } from "../../types";
import { elementwise } from "../elementwise";

// ln(x) — natural logarithm of every element, so a vector or matrix gives a result of the same size.
export const ln: BuiltinFn = async (args, _ctx) => {
  return elementwise(args[0] ?? { "0-0": 1 }, Math.log);
};
