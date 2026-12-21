import type { BuiltinFn } from "../../types";
import { flattenArgs } from "../flatten-args";

// max(a, b, ...) — the largest value over all arguments. A vector or matrix argument is spread
// into its elements, so max([3,1], 2) is max(3, 1, 2).
export const max: BuiltinFn = async (args, _ctx) => {
  let result = -Infinity;
  for (const v of flattenArgs(args)) if (v > result) result = v;
  return { "0-0": result };
};
