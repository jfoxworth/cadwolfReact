import type { BuiltinFn, Matrix } from "../../types";

// squash(A)
// Takes out every dimension of length 1 from a matrix with three or more dimensions, so a 1x3x4 matrix becomes
// 3x4 and a 2x1x3 matrix becomes 2x3. The numbers keep their order. A matrix with one or two dimensions is
// returned as it is (a row stays a row). If only one dimension is left it becomes a column, and if none is left
// the result is the single number.
//
//   args[0] = A — a matrix with any number of dimensions
export const squash: BuiltinFn = async (args, _ctx) => {
  const A: Matrix = args[0] ?? {};
  const keys = Object.keys(A);
  if (keys.length === 0) return { "0-0": 0 };

  const positions = keys.map((k) => k.split("-").map(Number));
  const dimCount = Math.max(...positions.map((p) => p.length));
  if (dimCount <= 2) return { ...A };

  // The length of each dimension: the largest position used in it, plus one.
  const lengths = Array.from({ length: dimCount }, (_, d) => Math.max(...positions.map((p) => p[d] ?? 0)) + 1);
  const kept = lengths.map((n, d) => (n > 1 ? d : -1)).filter((d) => d >= 0);

  const out: Matrix = {};
  keys.forEach((k, i) => {
    const p = positions[i];
    const next = kept.map((d) => p[d] ?? 0);
    while (next.length < 2) next.push(0);
    out[next.join("-")] = A[k];
  });
  return out;
};
