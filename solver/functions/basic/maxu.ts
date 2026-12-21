import type { BuiltinFn } from "../../types";
import { flattenArgs } from "../flatten-args";

// maxu(a, b, ...) — the largest value over all arguments, compared in base units (arguments reach
// the function already converted, so 50 in is compared as 1.27 m). Arguments are spread like max().
export const maxu: BuiltinFn = async (args, _ctx) => {
  let result = -Infinity;
  for (const v of flattenArgs(args)) if (v > result) result = v;
  return { "0-0": result };
};
