import type { BuiltinFn } from "../../types";
import { flattenArgs } from "../flatten-args";

// mode(a, b, ...) — the most frequent value among all values in all arguments. Arguments are
// spread like sum(). When several values tie, the largest of them is returned.
export const mode: BuiltinFn = async (args, _ctx) => {
  const freq: Record<number, number> = {};
  for (const x of flattenArgs(args)) freq[x] = (freq[x] || 0) + 1;
  return { "0-0": +Object.keys(freq).reduce((a, b) => (freq[+a] > freq[+b] ? a : b)) };
};
