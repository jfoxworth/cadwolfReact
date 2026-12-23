import type { SolveContext, StepFn } from "../types";

// Step 32: Get_Size (eqSolverOld.js)
// Determines the size string (e.g. "1x1", "3x1") of the solution matrix.
export const getSize: StepFn = async (ctx: SolveContext): Promise<SolveContext> => {
  if (ctx.errors.length > 0) return ctx;

  const keys  = Object.keys(ctx.solution.real);
  if (keys.length === 0) {
    return { ...ctx, solution: { ...ctx.solution, size: "1x1" } };
  }

  // One number per dimension: the largest position used in each, plus one. A matrix with more than two
  // dimensions has keys like "1-0-2".
  const largest: number[] = [];
  for (const key of keys) {
    key.split("-").map(Number).forEach((p, d) => {
      if (largest[d] === undefined || p > largest[d]) largest[d] = p;
    });
  }
  const dims = largest.map((m) => m + 1);
  while (dims.length < 2) dims.push(1);

  return {
    ...ctx,
    solution: { ...ctx.solution, size: dims.join("x") },
  };
};
