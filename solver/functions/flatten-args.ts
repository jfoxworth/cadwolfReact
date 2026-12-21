import type { Matrix } from "../types";

/**
 * Spread every argument of a variadic function into one flat list of numbers.
 * Matrices and vectors contribute all of their elements, so
 * sum([1,2,3], 4, 5) is the same as sum(1, 2, 3, 4, 5).
 * Elements are taken in row-major order (row by row), argument by argument.
 */
export function flattenArgs(args: Matrix[]): number[] {
  const out: number[] = [];
  for (const arg of args) {
    const keys = Object.keys(arg ?? {})
      .map((k) => {
        const [r, c] = k.split("-").map(Number);
        return { k, r, c };
      })
      .sort((a, b) => a.r - b.r || a.c - b.c);
    for (const { k } of keys) out.push(arg[k]);
  }
  return out;
}
