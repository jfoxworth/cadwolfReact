import type { SolveContext, StepFn } from "../types";
import { rawToLatex } from "../../utils/rawToLatex";
import { displayUnitFactor } from "../units/display-units";

function formatNumber(n: number): string {
  if (!isFinite(n)) return n.toString();
  return parseFloat(n.toPrecision(6)).toString();
}

function formatMatrix(real: Record<string, number>, size: string, multiplier = 1): string {
  const [rowsStr, colsStr] = size.split("x");
  const rows = parseInt(rowsStr, 10);
  const cols = parseInt(colsStr, 10);

  const rowStrings: string[] = [];
  for (let r = 0; r < rows; r++) {
    const cells: string[] = [];
    for (let c = 0; c < cols; c++) {
      cells.push(formatNumber((real[`${r}-${c}`] ?? 0) * multiplier));
    }
    rowStrings.push(cells.join(" & "));
  }

  return `\\begin{bmatrix}${rowStrings.join(" \\\\ ")}\\end{bmatrix}`;
}

// Step 33: Show_Solution
// Builds the LaTeX string for just the numeric result + units.
//
// Auto-display threshold: show full matrix/vector values if total elements ≤ 10,
// regardless of shape; beyond that, show size only, e.g. \text{[12x5]}.
//
// `matrixSize` is always set in display for non-scalar results so the
// equation block can apply a user-level show/hide override.
function autoShowMatrix(size: string): boolean {
  const dims = size.split("x").map(Number);
  if (dims.length > 2) return false; // more than two dimensions cannot be laid out as rows and columns: show the size
  return dims[0] * dims[1] <= 10;
}

export const showSolution: StepFn = async (ctx: SolveContext): Promise<SolveContext> => {
  if (ctx.errors.length > 0) return ctx;

  const hasImag = ctx.solution.imag && Object.values(ctx.solution.imag).some((v) => v !== 0);

  let solution: string;
  let matrixSize: string | undefined;
  let matrixUnits: string | undefined;
  // A display unit rescales the numbers and relabels them; the stored values stay in SI. It is ignored if its
  // dimensions do not match the result (for example after the equation changed).
  const shown = displayUnitFactor(ctx.solution.baseUnits, ctx.displayUnit);

  if (ctx.solution.size !== "1x1") {
    matrixSize = ctx.solution.size;
    const matUnits = shown !== null ? ` \\, ${rawToLatex(ctx.displayUnit!)}` : ctx.solution.units ? ` \\, ${rawToLatex(ctx.solution.units)}` : "";
    // Exposed so the UI can append the units when it shows only the size, e.g. [12x5] m
    matrixUnits = matUnits;

    if (autoShowMatrix(matrixSize)) {
      const matMultiplier = ctx.solution.multiplier;

      solution = formatMatrix(ctx.solution.real, ctx.solution.size, shown !== null ? 1 / shown : 1);
      if (hasImag) {
        solution += ` + ${formatMatrix(ctx.solution.imag, ctx.solution.size, shown !== null ? 1 / shown : 1)}i`;
      }
      solution += matUnits;
    } else {
      solution = `\\text{[${matrixSize}]}${matUnits}`;
    }
  } else {
    // solution.multiplier holds the conversion factor from the input unit to the SI
    // canonical unit (set by step 22). Always apply it so the displayed value and unit
    // are both in consistent SI base units (e.g. 0.002 in → 0.0000508 m).
    const multiplier = ctx.solution.multiplier;
    const scale = multiplier / (shown ?? 1);
    const rVal  = (ctx.solution.real["0-0"] ?? 0) * scale;
    const iVal  = hasImag ? (ctx.solution.imag["0-0"] ?? 0) * scale : 0;
    const units = shown !== null ? ` \\, ${rawToLatex(ctx.displayUnit!)}` : ctx.solution.units ? ` \\, ${rawToLatex(ctx.solution.units)}` : "";

    if (iVal === 0) {
      solution = `${formatNumber(rVal)}${units}`;
    } else if (rVal === 0) {
      solution = `${formatNumber(iVal)}i${units}`;
    } else if (iVal < 0) {
      solution = `${formatNumber(rVal)} - ${formatNumber(-iVal)}i${units}`;
    } else {
      solution = `${formatNumber(rVal)} + ${formatNumber(iVal)}i${units}`;
    }
  }

  return {
    ...ctx,
    display: { ...ctx.display, solution, matrixSize, matrixUnits },
  };
};
