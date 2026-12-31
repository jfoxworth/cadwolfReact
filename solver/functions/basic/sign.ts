import type { BuiltinFn } from "../../types";
import { elementwise } from "../elementwise";

/**
 * sign(x)                      -1, 0 or 1 for each number
 * sign(x, pos, neg, zero)      pos where x > 0, neg where x < 0, zero where x = 0.
 *                              Left out, they are 1, -1 and 0, so sign(x, 1, 0) is 1 for x > 0 and 0 otherwise
 *                              (the old CADWOLF sign). pos, neg and zero are plain numbers.
 */
export const sign: BuiltinFn = async (args) => {
  if (args.length === 1) return elementwise(args[0], Math.sign);
  const value = (m: Record<string, number> | undefined, fallback: number) => (m ? (m["0-0"] ?? fallback) : fallback);
  const pos = value(args[1], 1);
  const neg = value(args[2], -1);
  const zero = value(args[3], 0);
  return elementwise(args[0], (v) => (Number.isNaN(v) ? NaN : v > 0 ? pos : v < 0 ? neg : zero));
};
