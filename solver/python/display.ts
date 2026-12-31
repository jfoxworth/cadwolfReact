import type { LargeSummary, Matrix, OrderedBlock, ResolvedEquation, SolutionState, SolveContext, SolveResult, UnitBaseArray } from "../types";
import type { EnergyUnit } from "../units/energy-form";
import { makeContext } from "../make-context";
import { mergeResults } from "../solve-block";
import { recomposeUnits } from "../steps/27-recompose-units";
import { formatFractions } from "../steps/28-format-fractions";
import { getMyBaseString } from "../steps/30-get-my-base-string";
import { showEquation } from "../steps/31-show-equation";
import { showSolution } from "../steps/33-show-solution";
import { models } from "../steps/34-models";
import { equationCleanup } from "../steps/35-equation-cleanup";
import { returnEquation } from "../steps/36-return-equation";

// What the local Python solver sends for one block, and how the page turns it into a SolveResult.
//
// Python sends numbers, size and unit exponents only. The unit text and the displayed equation, result and models
// are made here by the same steps the browser solver ends with (27 to 36), so a result looks the same whichever
// solver made it. The steps for assignment to part of a matrix (29) and for the size (32) are not run: Python has
// already done the first, and says the second itself.

/** A number as the helper sends it: JSON has no NaN or Infinity, so those are words. */
export type PyNumber = number | "NaN" | "Infinity" | "-Infinity" | null;

export interface PySolution {
  real: Record<string, PyNumber> | null;
  imag?: Record<string, PyNumber> | null;
  size: string;
  base: number[];
  large?: boolean;
  cells?: number;
  summary?: {
    min: PyNumber;
    max: PyNumber;
    head: PyNumber[];
    sampleStep: number;
    sample: PyNumber[];
    complex: boolean;
  };
}

/** The other results of a line like [C, R] = polyfit(...): one for each name after the first. */
export interface PyOutput {
  blockId: string;
  order: number;
  variableName: string;
  solution: PySolution | null;
  error: string | null;
}

export interface PyBlockResult {
  blockId: string;
  order: number;
  variableName: string;
  /** What is wrong with the line. A line that gave its main result but no value for one of its other names has both a
   *  solution and an error here, as in the browser solver. */
  errors: string[];
  solution: PySolution | null;
  outputs?: PyOutput[];
}

export function pyNumber(v: PyNumber | undefined): number {
  if (v === null || v === undefined) return NaN;
  if (v === "NaN") return NaN;
  if (v === "Infinity") return Infinity;
  if (v === "-Infinity") return -Infinity;
  return v;
}

function numbers(map: Record<string, PyNumber> | null | undefined): Matrix {
  const out: Matrix = {};
  for (const [k, v] of Object.entries(map ?? {})) out[k] = pyNumber(v);
  return out;
}

/** The key of the n-th value in storage order (last index varies fastest) of an array of this size. */
function keyOfIndex(n: number, dims: number[]): string {
  const idx: number[] = new Array(dims.length).fill(0);
  for (let d = dims.length - 1; d >= 0; d--) {
    idx[d] = n % dims[d];
    n = Math.floor(n / dims[d]);
  }
  return idx.join("-");
}

function largeOf(py: PySolution): LargeSummary {
  const s = py.summary!;
  return {
    cells: py.cells ?? 0,
    min: pyNumber(s.min),
    max: pyNumber(s.max),
    sample: s.sample.map(pyNumber),
    sampleStep: s.sampleStep,
    complex: s.complex,
  };
}

export function solutionOf(py: PySolution): SolutionState {
  const base = (py.base.length === 8 ? py.base : [0, 0, 0, 0, 0, 0, 0, 0]) as UnitBaseArray;
  let real: Matrix;
  let large: LargeSummary | undefined;
  if (py.large && py.summary) {
    // Only the first values are kept as numbers; the rest of the data stays in the solver.
    const dims = py.size.split("x").map(Number);
    real = {};
    py.summary.head.forEach((v, i) => { real[keyOfIndex(i, dims)] = pyNumber(v); });
    large = largeOf(py);
  } else {
    real = numbers(py.real);
  }
  return {
    real,
    imag: numbers(py.imag),
    size: py.size,
    units: "",
    baseUnits: base,
    multiplier: 1,
    // Left as the browser solver mostly leaves it: the number as text for a single value, the size otherwise. Step 27
    // replaces it with the quantity's name (energy, pressure) when the units have one. Nothing shown depends on it
    // except the quantities model of a block further down, which reads the saved blocks above it and not this.
    quantity: py.size === "1x1" ? String(real["0-0"] ?? 0) : py.size,
    ...(large ? { large } : {}),
  };
}

const FINISHING_STEPS = [recomposeUnits, formatFractions, getMyBaseString, showEquation, showSolution, models, equationCleanup, returnEquation];

/** The other results of a block as the resolved equations later blocks read, with their unit text made. */
async function finishOutputs(block: OrderedBlock, py: PyBlockResult, energyUnit?: EnergyUnit): Promise<ResolvedEquation[]> {
  const out: ResolvedEquation[] = [];
  for (const o of py.outputs ?? []) {
    let solution: ResolvedEquation["solution"] = null;
    if (o.solution) {
      const base = makeContext(block, [], {}, [], undefined, undefined, energyUnit);
      const done = await recomposeUnits({ ...base, solution: solutionOf(o.solution) });
      const s = done.solution;
      solution = { real: s.real, imag: s.imag, size: s.size, units: s.units, baseUnits: s.baseUnits, multiplier: 1 };
    }
    out.push({ blockId: o.blockId, order: o.order, variableName: o.variableName, solution, error: o.error });
  }
  return out;
}

/** One block's answer from Python as the SolveResult the page shows. `map` holds the blocks above it, as resolved. */
export async function finishBlock(
  block: OrderedBlock,
  py: PyBlockResult,
  map: ResolvedEquation[],
  energyUnit?: EnergyUnit,
): Promise<SolveResult> {
  let ctx: SolveContext = makeContext(block, map, {}, [], undefined, undefined, energyUnit);
  ctx.variableName = py.variableName;
  if (!py.solution) {
    return { blockId: block.id, order: block.order, variableName: py.variableName, solution: null, display: ctx.display, errors: py.errors };
  }
  ctx = { ...ctx, solution: solutionOf(py.solution) };
  for (const step of FINISHING_STEPS) ctx = await step(ctx);
  const outputs = py.outputs?.length ? await finishOutputs(block, py, energyUnit) : undefined;
  return {
    blockId: block.id, order: block.order, variableName: py.variableName, solution: ctx.solution, display: ctx.display,
    errors: [...ctx.errors, ...py.errors], ...(outputs ? { outputs } : {}),
  };
}

/** All of the helper's block results for one SOLVE_DOCUMENT, finished in order so each block's models can see the
 *  blocks above it. */
export async function finishDocument(
  blocks: OrderedBlock[],
  results: PyBlockResult[],
  resolvedMap: ResolvedEquation[],
  energyUnit?: EnergyUnit,
): Promise<SolveResult[]> {
  const byId = new Map(blocks.map((b) => [b.id, b]));
  let map = resolvedMap;
  const out: SolveResult[] = [];
  for (const py of results) {
    const block = byId.get(py.blockId);
    if (!block) continue;
    const done = await finishBlock(block, py, map, energyUnit);
    out.push(done);
    // The browser solver keeps no `quantity` of the blocks above while it solves one document: the models show NA.
    const { quantity: _quantity, ...kept } = done.solution ?? ({} as NonNullable<SolveResult["solution"]>);
    void _quantity;
    map = mergeResults(map, [{ ...done, solution: done.solution ? (kept as SolveResult["solution"]) : null }]);
  }
  return out;
}
