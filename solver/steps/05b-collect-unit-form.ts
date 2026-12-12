import type { SolveContext, StepFn } from "../types";
import { mergeForms, unitForm } from "../units/energy-form";

// Step 05b: Collect_Unit_Form
// Notes whether the inputs of this equation were forces or energies, from the units
// typed in it and the variables it references. It runs here because later steps
// replace both with bare numbers and base-unit exponents. Step 27 reads the result.
export const collectUnitForm: StepFn = async (ctx: SolveContext): Promise<SolveContext> => {
  const available = ctx.documentEquations
    .filter((eq) => eq.order < ctx.currentBlockOrder && eq.solution !== null)
    .sort((a, b) => b.order - a.order);

  const forms = ctx.tokens.map((token, i) => {
    if (ctx.keyArray[i] === 1) return unitForm(token);
    const name = token.replace(/^-/, "").toLowerCase();
    const solution = available.find((eq) => eq.variableName.toLowerCase() === name)?.solution;
    return solution ? (solution.unitForm ?? unitForm(solution.units)) : undefined;
  });

  return { ...ctx, unitForm: mergeForms(forms) };
};
