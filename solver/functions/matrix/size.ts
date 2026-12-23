import type { BuiltinFn } from "../../types";

// size(mat, dim)
// Returns the size of the matrix along the given dimension (1-indexed).
//
//   args[0] = mat — any matrix, vector, or scalar, with any number of dimensions
//   args[1] = dim — scalar: 1 = number of rows, 2 = number of columns, 3 = size of the third dimension, ...
//
// Returns 0 if dim is out of range.
export const size: BuiltinFn = async (args, _ctx) => {
  const mat = args[0] ?? {};
  const dim = Math.round(args[1]?.["0-0"] ?? 1);

  // The largest position used in each dimension, plus one. Every matrix has at least rows and columns.
  const dims = [0, 0];
  for (const key of Object.keys(mat)) {
    key.split("-").forEach((part, d) => {
      const p = Number(part) + 1;
      if (dims[d] === undefined || p > dims[d]) dims[d] = p;
    });
  }

  return { "0-0": dim >= 1 && dim <= dims.length ? dims[dim - 1] : 0 };
};
