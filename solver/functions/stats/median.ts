import type { BuiltinFn } from "../../types";
import { flattenArgs } from "../flatten-args";

// median(a, b, ...) — the middle value of all values in all arguments (the mean of the two middle
// values when there is an even number). Arguments are spread like sum().
export const median: BuiltinFn = async (args, _ctx) => {
  const v = flattenArgs(args).sort((a, b) => a - b);
  const m = Math.floor(v.length / 2);
  return { "0-0": v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2 };
};
