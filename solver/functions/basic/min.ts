import type { BuiltinFn } from "../../types";
import { flattenArgs } from "../flatten-args";

// min(a, b, ...) — the smallest value over all arguments. A vector or matrix argument is spread
// into its elements, so min([3,1], 2) is min(3, 1, 2).
export const min: BuiltinFn = async (args, _ctx) => {
  let result = Infinity;
  for (const v of flattenArgs(args)) if (v < result) result = v;
  return { "0-0": result };
};
