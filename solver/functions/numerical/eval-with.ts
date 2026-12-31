import type { Matrix, ResolvedEquation, SolveContext, UnitBaseArray } from "../../types";

// Shared by bisect, secant, falsepos, incsearch and ode4. They all evaluate a raw expression
// many times with some variables (x, and for ode4 y0, y1, ...) set to trial values.

/** The unit a variable carries: its SI base-unit exponents and a label for them. */
export interface UnitInfo {
  units: string;
  baseUnits: number[];
}

export interface InjectedVar {
  name: string;
  /** In SI base units, like every value in the solver. */
  value: number;
  /** Imaginary part, for a complex trial value. Omit for a real one. */
  imag?: number;
  /** Omit for a plain number. */
  unit?: UnitInfo;
}

const EMPTY_BASE: UnitBaseArray = [0, 0, 0, 0, 0, 0, 0, 0];

/** Thrown when the expression gives a complex value where a real one is needed. The callers that can work with
 *  complex numbers (secant, ode4) catch it and run their complex version. */
export class ComplexValueError extends Error {}

/** Evaluates `rawExpr` with the given variables set. A variable with a unit is injected with
 *  that unit, so an expression like `zA - x` (zA in metres) is checked the same way it would be
 *  in a block. If the expression fails to evaluate this throws: it is never treated as 0. */
export async function evaluateWith(
  rawExpr: string,
  label: string,
  ctx: SolveContext,
  vars: InjectedVar[],
): Promise<number> {
  const { re, im } = await evaluateWithComplex(rawExpr, label, ctx, vars);
  if (im !== 0) {
    throw new ComplexValueError(`"${rawExpr}" gave a complex value (${re}${im < 0 ? "-" : "+"}${Math.abs(im)}i), but ${label} needs a real one`);
  }
  return re;
}

/** Like evaluateWith, but returns the real and imaginary parts, and accepts complex trial values. */
export async function evaluateWithComplex(
  rawExpr: string,
  label: string,
  ctx: SolveContext,
  vars: InjectedVar[],
): Promise<{ re: number; im: number; units: string; baseUnits: number[] }> {
  const { runPipeline } = await import("../../pipeline");
  const names = vars.map((v) => v.name.toLowerCase());

  const injected = vars.map((v): ResolvedEquation => ({
    blockId: `_${label}_${v.name}_`,
    order: -1,
    variableName: v.name,
    solution: {
      real: { "0-0": v.value },
      imag: { "0-0": v.imag ?? 0 },
      size: "1x1",
      units: v.unit?.units ?? "",
      baseUnits: (v.unit?.baseUnits as UnitBaseArray | undefined) ?? EMPTY_BASE,
      multiplier: 1,
      quantity: "",
    },
    error: null,
  }));

  const subCtx: SolveContext = {
    ...ctx,
    eqId: `${ctx.eqId}_${label}`,
    rawEquation: `_f_=${rawExpr}`,
    workingString: `_f_=${rawExpr}`,
    variableName: "",
    rhsString: "",
    tokens: [],
    keyArray: [],
    variableArray: [],
    postfixArray: [],
    solution: { real: { "0-0": 0 }, imag: { "0-0": 0 }, size: "1x1", units: "", baseUnits: EMPTY_BASE, multiplier: 1, quantity: "" },
    display: { equation: "", solution: "", numericalModel: "", unitsModel: "", dimensionsModel: "", quantitiesModel: "" },
    errors: [],
    documentEquations: [
      ...ctx.documentEquations.filter((e) => !names.includes(e.variableName.toLowerCase())),
      ...injected,
    ],
  };

  const r = await runPipeline(subCtx);
  if (r.errors.length > 0) {
    const at = vars.map((v) => `${v.name} = ${v.value}`).join(", ");
    throw new Error(`"${rawExpr}" could not be evaluated at ${at}: ${r.errors[0]}`);
  }
  const m = r.solution.multiplier;
  return { re: (r.solution.real["0-0"] ?? 0) * m, im: (r.solution.imag?.["0-0"] ?? 0) * m, units: r.solution.units, baseUnits: [...r.solution.baseUnits] };
}

export type { Matrix };
