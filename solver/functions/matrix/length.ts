import type { BuiltinFn } from "../../types";

// length(mat)
// Returns the size of the largest dimension (the largest of rows, columns, and any further dimensions).
//
// Matches legacy: answer = max of all size dimensions.
export const length: BuiltinFn = async (args, _ctx) => {
  const mat = args[0] ?? {};

  let longest = 1;
  for (const key of Object.keys(mat)) {
    for (const part of key.split("-")) {
      if (Number(part) + 1 > longest) longest = Number(part) + 1;
    }
  }

  return { "0-0": longest };
};
