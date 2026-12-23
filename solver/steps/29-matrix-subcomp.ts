import type { Matrix, SolveContext, StepFn } from "../types";

const emptyBase: [number, number, number, number, number, number, number, number] =
  [0, 0, 0, 0, 0, 0, 0, 0];

// A matrix may be built up to this many numbers by an assignment (guards against M[100000][100000] = 1).
const MAX_ELEMENTS = 1_000_000;

// Step 29: Matrix_SubComp  (port of Equation.prototype.Matrix_SubComp in utils/eqSolverOld.js)
// Handles an assignment to part of an existing matrix, for example
//   M[1][2] = 5          one number
//   M[:][1] = [9;9;9]    a whole column
//   M[0:1][1:2] = [..]   a block
//   M[:][:][1] = N       a new dimension (the 3x3 matrix M becomes 3x3x2)
// Any number of dimensions is supported. All indices are 0-based and the first index is the row.
//
// Each bracket holds a number or an expression ("a+1"), ":" for every position along that dimension, or a
// span "a:b" (both ends included; an empty end means the start or the end of the dimension). The old comma
// form M[0,1] still works.
//
// The numbers on the right must have the same size as the part being set, index by index. One extra index
// is allowed beyond the matrix's dimensions, but only with a length of 1: that adds a dimension. Setting an
// index past the end makes the matrix larger. Any number that is then missing is filled with 0.
//
// This runs AFTER step 26 (postfix evaluation), which has already put the right-hand side in ctx.solution.

/** Splits "M[0][1:2]" into its name and the text inside each bracket (a comma inside one bracket also
 *  separates indices, so M[0,1] is the same as M[0][1]). Returns null if the brackets do not balance. */
function splitIndices(varName: string): { baseName: string; indices: string[] } | null {
  const first = varName.indexOf("[");
  const baseName = varName.slice(0, first).trim();
  const indices: string[] = [];
  let depth = 0;
  let cur = "";
  let inBracket = false;
  for (let i = first; i < varName.length; i++) {
    const ch = varName[i];
    if (ch === "[" || ch === "(") {
      depth++;
      if (depth === 1 && ch === "[") { inBracket = true; cur = ""; continue; }
    } else if (ch === "]" || ch === ")") {
      depth--;
      if (depth === 0 && ch === "]") { indices.push(cur.trim()); inBracket = false; cur = ""; continue; }
      if (depth < 0) return null;
    } else if (ch === "," && depth === 1 && inBracket) {
      indices.push(cur.trim()); cur = ""; continue;
    } else if (depth === 0 && ch.trim() !== "") {
      return null; // text between brackets
    }
    if (inBracket) cur += ch;
  }
  if (depth !== 0) return null;
  return { baseName, indices };
}

/** Splits one index on ":" outside any brackets or parentheses. */
function splitColon(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of text) {
    if (ch === "[" || ch === "(") depth++;
    if (ch === "]" || ch === ")") depth--;
    if (ch === ":" && depth === 0) { parts.push(cur.trim()); cur = ""; } else cur += ch;
  }
  parts.push(cur.trim());
  return parts;
}

/** Evaluates an index written as a number or an expression that may use variables. Null if it fails. */
async function evalIndex(ctx: SolveContext, expr: string): Promise<number | null> {
  const n = Number(expr);
  if (expr !== "" && !isNaN(n)) return n;
  const { runPipeline } = await import("../pipeline");
  const sub: SolveContext = {
    ...ctx,
    eqId: `${ctx.eqId}_idx`,
    rawEquation: `_i_=${expr}`,
    workingString: `_i_=${expr}`,
    variableName: "", rhsString: "",
    tokens: [], keyArray: [], variableArray: [], postfixArray: [],
    solution: { real: { "0-0": 0 }, imag: { "0-0": 0 }, size: "1x1", units: "", baseUnits: emptyBase, multiplier: 1, quantity: "" },
    display: { equation: "", solution: "", numericalModel: "", unitsModel: "", dimensionsModel: "", quantitiesModel: "" },
    errors: [],
  };
  const r = await runPipeline(sub);
  if (r.errors.length > 0) return null;
  return (r.solution.real["0-0"] ?? 0) * r.solution.multiplier;
}

const sizeOf = (size: string): number[] => size.split("x").map((s) => parseInt(s, 10));

export const matrixSubcomp: StepFn = async (ctx: SolveContext): Promise<SolveContext> => {
  const varName = ctx.variableName;
  if (varName.indexOf("[") < 0) return ctx;

  const split = splitIndices(varName);
  if (!split || !split.baseName) return ctx; // "[a,b] = f(...)" and the like are not assignments to an index
  const { baseName, indices } = split;
  const fail = (message: string): SolveContext => ({ ...ctx, errors: [...ctx.errors, message] });

  if (indices.length === 0 || indices.some((s) => s === "")) {
    return fail(`Every index of ${baseName} needs a number, ":", or a span such as 0:2.`);
  }

  // The most recent earlier version of the matrix being changed.
  const baseEq = ctx.documentEquations
    .filter((eq) => eq.order < ctx.currentBlockOrder && eq.solution !== null)
    .sort((a, b) => b.order - a.order)
    .find((eq) => eq.variableName.toLowerCase() === baseName.toLowerCase());
  if (!baseEq?.solution) {
    return fail(`You are setting part of ${baseName}, but no matrix named ${baseName} has been defined above this equation.`);
  }
  const base = baseEq.solution;

  const baseSizes = sizeOf(base.size);
  const numDims = baseSizes.length;
  const n = indices.length;
  if (n !== numDims && n !== numDims + 1) {
    return fail(`${baseName} has ${numDims} dimensions, so ${numDims} indices are needed (for example ${baseName}${"[0]".repeat(numDims)}), but ${n} were given.`);
  }

  // The first and last position of each index, and how many positions it covers.
  const first: number[] = [];
  const last: number[] = [];
  const length: number[] = [];
  for (let d = 0; d < n; d++) {
    const dimSize = d < numDims ? baseSizes[d] : 1;
    const parts = splitColon(indices[d]);
    let a: number | null;
    let b: number | null;
    if (parts.length === 1) {
      a = await evalIndex(ctx, parts[0]);
      b = a;
    } else if (parts.length === 2) {
      a = parts[0] === "" ? 0 : await evalIndex(ctx, parts[0]);
      b = parts[1] === "" ? dimSize - 1 : await evalIndex(ctx, parts[1]);
    } else {
      return fail(`Index ${d} of ${baseName} has ${parts.length} parts. It must be one number, or two numbers separated by a colon (a:b).`);
    }
    if (a === null || b === null) return fail(`Index ${d} of ${baseName} (${indices[d]}) could not be evaluated.`);
    if (!Number.isInteger(a) || !Number.isInteger(b) || a < 0 || b < 0) {
      return fail(`Index ${d} of ${baseName} (${indices[d]}) must be a whole number that is 0 or more.`);
    }
    if (b < a) return fail(`Index ${d} of ${baseName} (${indices[d]}) ends before it starts.`);
    first.push(a); last.push(b); length.push(b - a + 1);
  }

  // The new dimension, if any, may only be one position long.
  if (n === numDims + 1 && length[n - 1] !== 1) {
    return fail(`To add a dimension to ${baseName}, the last index must be a single position, not ${indices[n - 1]}.`);
  }

  // The numbers on the right must fit the part being set, index by index.
  const rhsSizes = sizeOf(ctx.solution.size);
  const rhsAt = (d: number) => (d < rhsSizes.length ? rhsSizes[d] : 1);
  let mismatch = rhsSizes.length > n && rhsSizes.slice(n).some((s) => s !== 1);
  for (let d = 0; d < n && !mismatch; d++) if (length[d] !== rhsAt(d)) mismatch = true;
  if (mismatch) {
    return fail(`You are setting a part of ${baseName} that is ${length.join("x")} to a value that is ${ctx.solution.size}. The two sizes must match.`);
  }

  // Units: a matrix holds one unit, so what is set must have the same one.
  const sameUnits = base.baseUnits.every((v, i) => v === ctx.solution.baseUnits[i]);
  if (!sameUnits) {
    return fail(`You are setting part of ${baseName} to a value with different units than ${baseName} has.`);
  }

  // Size after the change.
  const newSizes: number[] = [];
  for (let d = 0; d < n; d++) newSizes.push(Math.max(d < numDims ? baseSizes[d] : 1, last[d] + 1));
  const total = newSizes.reduce((p, s) => p * s, 1);
  if (total > MAX_ELEMENTS) {
    return fail(`This would make ${baseName} ${newSizes.join("x")}, which is more than ${MAX_ELEMENTS.toLocaleString()} numbers.`);
  }

  // Walks every position of a box with the given sizes, last index fastest, calling visit with the position.
  const forEachPosition = (sizes: number[], visit: (pos: number[]) => void) => {
    const pos = new Array(sizes.length).fill(0);
    for (let count = 0; count < sizes.reduce((p, s) => p * s, 1); count++) {
      visit(pos);
      for (let d = sizes.length - 1; d >= 0; d--) {
        if (++pos[d] < sizes[d]) break;
        pos[d] = 0;
      }
    }
  };

  // Start from the old numbers (in SI, so the matrix's own multiplier is applied), under keys with one
  // number per dimension. A new dimension starts as the old matrix in position 0 of it.
  const newReal: Matrix = {};
  const newImag: Matrix = {};
  const baseImag = base.imag ?? {};
  forEachPosition(newSizes, (pos) => {
    const key = pos.join("-");
    const oldKey = pos.slice(0, numDims).join("-");
    const inOld = pos.every((p, d) => (d < numDims ? p < baseSizes[d] : p === 0));
    newReal[key] = inOld ? (base.real[oldKey] ?? 0) * base.multiplier : 0;
    const im = inOld ? (baseImag[oldKey] ?? 0) * base.multiplier : 0;
    if (im !== 0) newImag[key] = im;
  });

  // Put the new numbers in.
  const rhsImag = ctx.solution.imag ?? {};
  forEachPosition(length, (offset) => {
    const target = offset.map((o, d) => first[d] + o).join("-");
    const source = Array.from({ length: rhsSizes.length }, (_, d) => (d < n ? offset[d] : 0)).join("-");
    newReal[target] = (ctx.solution.real[source] ?? 0) * ctx.solution.multiplier;
    const im = (rhsImag[source] ?? 0) * ctx.solution.multiplier;
    if (im !== 0) newImag[target] = im; else delete newImag[target];
  });

  return {
    ...ctx,
    variableName: baseName, // strip the indices so later equations see just "M"
    solution: {
      ...ctx.solution,
      real: newReal,
      imag: newImag,
      size: newSizes.join("x"),
      units: base.units,
      baseUnits: base.baseUnits,
      multiplier: 1,
    },
  };
};
