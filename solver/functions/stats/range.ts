import type { BuiltinFn } from "../../types";
import { flattenArgs } from "../flatten-args";

// range(a, b, ...) — the largest value minus the smallest value over all arguments. Arguments are
// spread like sum().
export const range: BuiltinFn = async (args, _ctx) => {
  let lo = Infinity, hi = -Infinity;
  for (const v of flattenArgs(args)) {
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  return { "0-0": hi - lo };
};
