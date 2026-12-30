import type { SolveContext, StepFn } from "../types";
import { isMatrixToken, decodeMatrix, encodeMatrix, sizeDims, type MatrixItem } from "./matrix-utils";

const emptyBase: [number, number, number, number, number, number, number, number] =
  [0, 0, 0, 0, 0, 0, 0, 0];

// Step 13: Replace_Matrix_Pieces
// Handles element/slice access on previously-resolved matrices.
// By the time this step runs, step 10 has already replaced known matrix
// variable names with MATRIX:: encoded tokens.
//
// Supported forms (all indices are 0-based):
//   M[j]       — 2-D: column j as a column vector
//                row vector: element j  |  col vector: element j
//   M[i][j]    — row i then column j → scalar (chained bracket-per-dimension)
//   M[:][j]    — all rows, column j → column vector
//   M[i:k][j]  — rows i–k, column j → column vector
//   M[i:j]     — range on a 1-D vector
//   M[i,j]     — element at row i, column j → scalar (comma form, still supported)
//   M[i,j:k]   — column range within row i
//   M[i:j,k]   — row range within column k
//
// A matrix with more than two dimensions, or any index list with more than two entries, is read by
// readSlice below instead: one index per dimension, each a number, ":" (every position) or a span a:b.
// A number drops its dimension from the result and a span keeps it, so A[0][0][1] is one number and
// A[:][:][1] is the 2-D layer. A single leftover dimension comes back as a column if it was the first
// dimension and as a row otherwise, the same as M[:][j] and M[i][:] on a 2-D matrix.
//
// Indices are evaluated as sub-expressions via runPipeline so variables work.
export const replaceMatrixPieces: StepFn = async (ctx: SolveContext): Promise<SolveContext> => {
  if (ctx.errors.length > 0) return ctx;

  const tokens   = [...ctx.tokens];
  const keyArray = [...ctx.keyArray];
  const errors   = [...ctx.errors];

  // ── helpers ──────────────────────────────────────────────────────────────

  // The first wrong index found (a fraction, a negative number or one past the end). It stops the equation with this
  // message instead of answering 0 or the next cell.
  let indexError: string | null = null;
  const whole = (n: number): number => {
    if (!Number.isInteger(n) && indexError === null) indexError = `An index must be a whole number, but ${n} was given.`;
    return Math.round(n);
  };
  const inRange = (idx: number, count: number): boolean => {
    if (idx >= 0 && idx < count) return true;
    if (indexError === null) indexError = `Index ${idx} is outside the matrix: it has positions 0 to ${count - 1}.`;
    return false;
  };

  async function evalIndex(exprTokens: string[]): Promise<number | null> {
    // Step 10 has already replaced each variable in the index with its value as a MATRIX token (a = 1 became
    // MATRIX::{"0-0":1}::1x1), so turn those back into plain numbers. A variable that is not a single number
    // cannot be an index.
    const plain: string[] = [];
    for (const t of exprTokens) {
      if (!isMatrixToken(t)) { plain.push(t); continue; }
      const m = decodeMatrix(t);
      if (!m || m.size !== "1x1") return null;
      const v = m.real["0-0"] ?? 0;
      plain.push(v < 0 ? `(${v})` : String(v));
    }
    const expr = plain.join(" ").trim();
    if (!expr) return null;

    // A plain number is used as it is. (parseFloat would read "1 - 1" as 1, so an expression must not go through it.)
    const n = Number(expr);
    if (!isNaN(n)) return whole(n);

    const { runPipeline } = await import("../pipeline");
    const subCtx: SolveContext = {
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
    const r = await runPipeline(subCtx);
    if (r.errors.length > 0) return null;
    return whole((r.solution.real["0-0"] ?? 0) * r.solution.multiplier);
  }

  // Split a flat token array by ":" at depth 0, returning the groups.
  function splitByColon(toks: string[]): string[][] {
    const parts: string[][] = [];
    let cur: string[] = [];
    let depth = 0;
    for (const t of toks) {
      if (t === "(" || t === "[") { depth++; cur.push(t); }
      else if (t === ")" || t === "]") { depth--; cur.push(t); }
      else if (t === ":" && depth === 0) { parts.push(cur); cur = []; }
      else { cur.push(t); }
    }
    parts.push(cur);
    return parts;
  }

  // Split a flat token array by "," at depth 0, returning the groups.
  function splitByComma(toks: string[]): string[][] {
    const parts: string[][] = [];
    let cur: string[] = [];
    let depth = 0;
    for (const t of toks) {
      if (t === "(" || t === "[") { depth++; cur.push(t); }
      else if (t === ")" || t === "]") { depth--; cur.push(t); }
      else if (t === "," && depth === 0) { parts.push(cur); cur = []; }
      else { cur.push(t); }
    }
    parts.push(cur);
    return parts;
  }

  // Reads part of a matrix that has more than two dimensions (or is indexed with more than two numbers).
  // Returns the replacement token, or an error message.
  async function readSlice(mat: MatrixItem, dimParts: string[][]): Promise<{ replacement: string } | { error: string }> {
    const dims = sizeDims(mat.size);
    if (dimParts.length !== dims.length) {
      return { error: `This matrix is ${mat.size}, so ${dims.length} indices are needed (for example ${"[0]".repeat(dims.length)}), but ${dimParts.length} were given.` };
    }

    const first: number[] = [];
    const last: number[] = [];
    const isNumber: boolean[] = [];
    for (let d = 0; d < dims.length; d++) {
      const parts = splitByColon(dimParts[d]);
      let a: number | null;
      let b: number | null;
      if (parts.length === 1) {
        a = await evalIndex(parts[0]);
        b = a;
        isNumber.push(true);
      } else if (parts.length === 2) {
        a = parts[0].length === 0 ? 0 : await evalIndex(parts[0]);
        b = parts[1].length === 0 ? dims[d] - 1 : await evalIndex(parts[1]);
        isNumber.push(false);
      } else {
        return { error: `Index ${d} has ${parts.length} parts. It must be one number, ":", or two numbers separated by a colon (a:b).` };
      }
      if (a === null || b === null) return { error: `Index ${d} could not be evaluated.` };
      if (a < 0 || b >= dims[d] || b < a) {
        return { error: `Index ${d} (${a === b ? a : `${a}:${b}`}) is outside the matrix: that dimension has positions 0 to ${dims[d] - 1}.` };
      }
      first.push(a);
      last.push(b);
    }

    // The dimensions that remain in the result are the ones indexed with a span.
    const kept = dims.map((_, d) => d).filter((d) => !isNumber[d]);
    const keptLengths = kept.map((d) => last[d] - first[d] + 1);
    let size: string;
    if (kept.length === 0) size = "1x1";
    else if (kept.length === 1) size = kept[0] === 0 ? `${keptLengths[0]}x1` : `1x${keptLengths[0]}`;
    else size = keptLengths.join("x");

    const real: Record<string, number> = {};
    const imag: Record<string, number> = {};
    const lengths = dims.map((_, d) => last[d] - first[d] + 1);
    const pos = new Array(dims.length).fill(0);
    const total = lengths.reduce((p, n) => p * n, 1);
    // Position in the result: one number per remaining dimension (or "0-0" for one number, "0-j" / "i-0" for a vector).
    const resultKey = (): string => {
      if (kept.length === 0) return "0-0";
      const p = kept.map((d) => pos[d]);
      if (kept.length === 1) return kept[0] === 0 ? `${p[0]}-0` : `0-${p[0]}`;
      return p.join("-");
    };
    for (let n = 0; n < total; n++) {
      const sourceKey = pos.map((o, d) => first[d] + o).join("-");
      const key = resultKey();
      real[key] = mat.real[sourceKey] ?? 0;
      const im = mat.imag?.[sourceKey] ?? 0;
      if (im !== 0) imag[key] = im;
      for (let d = dims.length - 1; d >= 0; d--) {
        if (++pos[d] < lengths[d]) break;
        pos[d] = 0;
      }
    }

    const hasImag = Object.keys(imag).length > 0;
    if (size === "1x1" && !hasImag && !mat.baseArray) return { replacement: String(real["0-0"]) };
    return { replacement: encodeMatrix(real, size, hasImag ? imag : undefined, mat.baseArray) };
  }

  // ── main scan ─────────────────────────────────────────────────────────────

  let i = 0;
  while (i < tokens.length) {
    if (indexError) { errors.push(`Solve6: ${indexError}`); return { ...ctx, tokens, keyArray, errors }; }
    // Look for a MATRIX:: token followed by "["
    if (!isMatrixToken(tokens[i]) || tokens[i + 1] !== "[") { i++; continue; }

    const mat = decodeMatrix(tokens[i]);
    if (!mat) { i++; continue; }

    const [rowsStr, colsStr] = mat.size.split("x");
    const numRows = parseInt(rowsStr, 10);
    const numCols = parseInt(colsStr, 10);

    // Find matching "]"
    let depth = 1;
    let j = i + 2;
    while (j < tokens.length && depth > 0) {
      if (tokens[j] === "[") depth++;
      else if (tokens[j] === "]") depth--;
      j++;
    }
    if (depth !== 0) { i++; continue; }

    // inner tokens: tokens[i+2 .. j-2]
    const inner = tokens.slice(i + 2, j - 1).filter((t) => t !== "");

    // Split by "," to get dimension specs (row spec, col spec)
    const dimParts = splitByComma(inner); // 1 or 2 entries

    let replacement: string;

    if (sizeDims(mat.size).length > 2 || dimParts.length > 2) {
      const out = await readSlice(mat, dimParts);
      if ("error" in out) {
        errors.push(`Solve6: ${out.error}`);
        return { ...ctx, tokens, keyArray, errors };
      }
      replacement = out.replacement;
    } else if (dimParts.length === 1) {
      // M[i] or M[i:j]  — single-dimension index
      const rowParts = splitByColon(dimParts[0]);

      if (rowParts.length === 1) {
        // M[i] — single element or column (0-based)
        const idx = await evalIndex(rowParts[0]);
        if (idx === null) { i++; continue; }
        const ri = idx; // 0-based directly
        if (!inRange(ri, numRows === 1 || numCols !== 1 ? numCols : numRows)) continue;

        if (numRows === 1) {
          // Row vector: return element at column ri
          const val = mat.real[`0-${ri}`] ?? 0;
          replacement = mat.baseArray
            ? encodeMatrix({ "0-0": val }, "1x1", undefined, mat.baseArray)
            : String(val);
        } else if (numCols === 1) {
          // Column vector: return element at row ri
          const val = mat.real[`${ri}-0`] ?? 0;
          replacement = mat.baseArray
            ? encodeMatrix({ "0-0": val }, "1x1", undefined, mat.baseArray)
            : String(val);
        } else {
          // 2-D matrix: bracket-per-dimension — M[j] selects column j
          const colReal: Record<string, number> = {};
          for (let r = 0; r < numRows; r++) colReal[`${r}-0`] = mat.real[`${r}-${ri}`] ?? 0;
          replacement = encodeMatrix(colReal, `${numRows}x1`, undefined, mat.baseArray);
        }

      } else if (rowParts.length === 2) {
        // M[i:j], M[:], M[i:], M[:j] — range or full-slice (empty part = full extent)
        // All indices are 0-based; default start = 0, default stop = last valid index.
        const startIdx = rowParts[0].length === 0 ? 0 : await evalIndex(rowParts[0]);
        const defaultStop = numRows === 1 ? numCols - 1 : numRows - 1;
        const stopIdx  = rowParts[1].length === 0 ? defaultStop : await evalIndex(rowParts[1]);
        if (startIdx === null || stopIdx === null) { i++; continue; }
        const startC = startIdx;
        const stopC  = stopIdx;

        if (numRows === 1) {
          // Row vector: slice columns
          const sliceReal: Record<string, number> = {};
          let col = 0;
          for (let c = startC; c <= stopC; c++) sliceReal[`0-${col++}`] = mat.real[`0-${c}`] ?? 0;
          replacement = col > 0 ? encodeMatrix(sliceReal, `1x${col}`, undefined, mat.baseArray) : "0";
        } else if (numCols === 1) {
          // Column vector: slice rows
          const sliceReal: Record<string, number> = {};
          let row = 0;
          for (let r = startC; r <= stopC; r++) sliceReal[`${row++}-0`] = mat.real[`${r}-0`] ?? 0;
          replacement = row > 0 ? encodeMatrix(sliceReal, `${row}x1`, undefined, mat.baseArray) : "0";
        } else {
          // 2-D matrix: slice rows, return sub-matrix with all columns
          const sliceReal: Record<string, number> = {};
          let row = 0;
          for (let r = startC; r <= stopC; r++) {
            for (let c = 0; c < numCols; c++) sliceReal[`${row}-${c}`] = mat.real[`${r}-${c}`] ?? 0;
            row++;
          }
          replacement = row > 0 ? encodeMatrix(sliceReal, `${row}x${numCols}`, undefined, mat.baseArray) : "0";
        }

      } else {
        i++; continue;
      }

    } else if (dimParts.length === 2) {
      // M[i, j]  or  M[i:j, k]  or  M[i, j:k]  — all indices 0-based
      const rowSpec = splitByColon(dimParts[0]);
      const colSpec = splitByColon(dimParts[1]);

      if (rowSpec.length === 1 && colSpec.length === 1) {
        // M[i, j] — scalar element (0-based)
        const ri = (await evalIndex(rowSpec[0]));
        const ci = (await evalIndex(colSpec[0]));
        if (ri === null || ci === null) { i++; continue; }
        if (!inRange(ri, numRows) || !inRange(ci, numCols)) continue;
        const val = mat.real[`${ri}-${ci}`] ?? 0;
        replacement = mat.baseArray
          ? encodeMatrix({ "0-0": val }, "1x1", undefined, mat.baseArray)
          : String(val);

      } else if (rowSpec.length === 1 && colSpec.length === 2) {
        // M[i, j:k] — row slice within a single row (empty bound = full extent, 0-based)
        const ri     = await evalIndex(rowSpec[0]);
        const startC = colSpec[0].length === 0 ? 0           : await evalIndex(colSpec[0]);
        const stopC  = colSpec[1].length === 0 ? numCols - 1 : await evalIndex(colSpec[1]);
        if (ri === null || startC === null || stopC === null) { i++; continue; }
        const sliceReal: Record<string, number> = {};
        let col = 0;
        for (let c = startC; c <= stopC; c++) sliceReal[`0-${col++}`] = mat.real[`${ri}-${c}`] ?? 0;
        replacement = col > 0 ? encodeMatrix(sliceReal, `1x${col}`, undefined, mat.baseArray) : "0";

      } else if (rowSpec.length === 2 && colSpec.length === 1) {
        // M[i:j, k] or M[:, k] — column slice (empty row range = all rows, 0-based)
        const startR = rowSpec[0].length === 0 ? 0           : await evalIndex(rowSpec[0]);
        const stopR  = rowSpec[1].length === 0 ? numRows - 1 : await evalIndex(rowSpec[1]);
        const ci     = await evalIndex(colSpec[0]);
        if (startR === null || stopR === null || ci === null) { i++; continue; }
        const sliceReal: Record<string, number> = {};
        let row = 0;
        for (let r = startR; r <= stopR; r++) sliceReal[`${row++}-0`] = mat.real[`${r}-${ci}`] ?? 0;
        replacement = row > 0 ? encodeMatrix(sliceReal, `${row}x1`, undefined, mat.baseArray) : "0";

      } else if (rowSpec.length === 2 && colSpec.length === 2) {
        // M[i:j, k:l] — 2D submatrix slice
        const startR = rowSpec[0].length === 0 ? 0           : await evalIndex(rowSpec[0]);
        const stopR  = rowSpec[1].length === 0 ? numRows - 1 : await evalIndex(rowSpec[1]);
        const startC = colSpec[0].length === 0 ? 0           : await evalIndex(colSpec[0]);
        const stopC  = colSpec[1].length === 0 ? numCols - 1 : await evalIndex(colSpec[1]);
        if (startR === null || stopR === null || startC === null || stopC === null) { i++; continue; }
        const sliceReal: Record<string, number> = {};
        let row = 0;
        for (let r = startR; r <= stopR; r++) {
          let col = 0;
          for (let c = startC; c <= stopC; c++) sliceReal[`${row}-${col++}`] = mat.real[`${r}-${c}`] ?? 0;
          row++;
        }
        const sliceRows = row;
        const sliceCols = startC <= stopC ? stopC - startC + 1 : 0;
        replacement = sliceRows > 0 && sliceCols > 0 ? encodeMatrix(sliceReal, `${sliceRows}x${sliceCols}`, undefined, mat.baseArray) : "0";

      } else {
        i++; continue;
      }

    } else {
      i++; continue;
    }

    // Replace MATRIX::token + "[" + inner + "]" with the result
    tokens.splice(i, j - i, replacement);
    keyArray.splice(i, j - i, 0);
    // Don't increment — re-check same position
  }

  if (indexError) errors.push(`Solve6: ${indexError}`);
  return { ...ctx, tokens, keyArray, errors };
};
