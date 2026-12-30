import type { SolveContext, StepFn } from "../types";

// Step 20: Check_Equation (eqSolverOld.js)
// After all substitutions, verifies the equation is in a solvable state.
// Stops the pipeline early if there are pre-existing errors.
export const checkEquation: StepFn = async (ctx: SolveContext): Promise<SolveContext> => {
  // If earlier steps already found errors, don't add noise
  if (ctx.errors.length > 0) return ctx;

  const { tokens } = ctx;

  // Must have at least one token to solve
  if (tokens.length === 0) {
    return { ...ctx, errors: [...ctx.errors, "Solve1: Empty equation after substitution."] };
  }

  // Two values next to each other with no operator between them, such as [1, 2] [3, 4], used to be joined into one
  // row. There is no implicit multiplication, so it is a mistake.
  for (let i = 1; i < tokens.length; i++) {
    if (tokens[i].startsWith("MATRIX::") && tokens[i - 1].startsWith("MATRIX::")) {
      return { ...ctx, errors: [...ctx.errors, "Solve1: Two values are next to each other with no operator between them. Put +, -, * or / between them."] };
    }
  }

  return ctx;
};
