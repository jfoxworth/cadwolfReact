import type { BuiltinFn } from "../../types";
import { flattenArgs } from "../flatten-args";

// mean(a, b, ...) — the average of all values in all arguments. Arguments are spread like sum().
export const mean: BuiltinFn = async (args, _ctx) => {
  const v = flattenArgs(args);
  let total = 0;
  for (const x of v) total += x;
  return { "0-0": total / v.length };
};
