import type { BuiltinFn } from "../../types";
import { flattenArgs } from "../flatten-args";

// sum(a, b, ...) — the total of all arguments. A vector or matrix argument is spread into its
// elements, so sum([1,2,3], 4, 5) is sum(1, 2, 3, 4, 5).
export const sum: BuiltinFn = async (args, _ctx) => {
  let total = 0;
  for (const v of flattenArgs(args)) total += v;
  return { "0-0": total };
};
