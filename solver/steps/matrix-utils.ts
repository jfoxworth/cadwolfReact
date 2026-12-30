import type { Matrix } from "../types";

// ─── Token encoding ──────────────────────────────────────────────────────────
// Real-only:            MATRIX::{real_json}::{size}
// Complex:              MATRIX::{real_json}::{size}::IMAG::{imag_json}
// With units:           MATRIX::{real_json}::{size}::UNITS::{baseArray_json}
// Complex with units:   MATRIX::{real_json}::{size}::IMAG::{imag_json}::UNITS::{baseArray_json}
// Imaginary scalar:     IMAG::{number}   (produced by step 18, consumed by step 26)

export const MATRIX_TOKEN_PREFIX = "MATRIX::";
export const IMAG_TOKEN_PREFIX   = "IMAG::";

export interface MatrixItem {
  real: Matrix;
  imag: Matrix; // empty {} means all-zero imaginary part
  size: string; // "rowsxcols"
  baseArray?: number[]; // SI unit exponents [A, K, s, m, kg, cd, mol, rad]
}

// JSON has no Infinity or NaN: JSON.stringify wrote them as null, and a null cell was read back as 0, so a result that
// was too large to hold became 0 in the next equation. They are written as the words and read back as numbers.
const NON_FINITE_OUT = (_k: string, v: unknown) =>
  typeof v === "number" && !Number.isFinite(v) ? (Number.isNaN(v) ? "NaN" : v > 0 ? "Infinity" : "-Infinity") : v;
const NON_FINITE_IN = (_k: string, v: unknown) =>
  v === "NaN" ? NaN : v === "Infinity" ? Infinity : v === "-Infinity" ? -Infinity : v;

export function encodeMatrix(real: Matrix, size: string, imag?: Matrix, baseArray?: number[]): string {
  let result = `${MATRIX_TOKEN_PREFIX}${JSON.stringify(real, NON_FINITE_OUT)}::${size}`;
  if (imag && Object.values(imag).some((v) => v !== 0)) {
    result += `::IMAG::${JSON.stringify(imag, NON_FINITE_OUT)}`;
  }
  if (baseArray && baseArray.some((v) => v !== 0)) {
    result += `::UNITS::${JSON.stringify(baseArray)}`;
  }
  return result;
}

export function isMatrixToken(tok: string): boolean {
  return tok.startsWith(MATRIX_TOKEN_PREFIX);
}

export function isImagToken(tok: string): boolean {
  return tok.startsWith(IMAG_TOKEN_PREFIX) && !tok.startsWith(MATRIX_TOKEN_PREFIX);
}

export function decodeMatrix(tok: string): MatrixItem | null {
  if (!isMatrixToken(tok)) return null;

  let working = tok;
  let baseArray: number[] | undefined;
  let imag: Matrix = {};

  // Strip ::UNITS::{json} from the right end first
  const unitsMarker = "::UNITS::";
  const unitsIdx = working.lastIndexOf(unitsMarker);
  if (unitsIdx >= 0) {
    try { baseArray = JSON.parse(working.slice(unitsIdx + unitsMarker.length)) as number[]; } catch { /* ignore */ }
    working = working.slice(0, unitsIdx);
  }

  // Strip ::IMAG::{json}
  const imagMarker = "::IMAG::";
  const imagIdx = working.indexOf(imagMarker, MATRIX_TOKEN_PREFIX.length + 1);
  if (imagIdx >= 0) {
    try { imag = JSON.parse(working.slice(imagIdx + imagMarker.length), NON_FINITE_IN) as Matrix; } catch { /* ignore */ }
    working = working.slice(0, imagIdx);
  }

  // Parse MATRIX::{real}::{size}
  const rest = working.slice(MATRIX_TOKEN_PREFIX.length);
  const lastSep = rest.lastIndexOf("::");
  if (lastSep < 0) return null;
  try {
    const real = JSON.parse(rest.slice(0, lastSep), NON_FINITE_IN) as Matrix;
    const size = rest.slice(lastSep + 2);
    return { real, imag, size, baseArray };
  } catch {
    return null;
  }
}

// ─── Dimension helpers ───────────────────────────────────────────────────────

export function sizeToRowsCols(size: string): [number, number] {
  const parts = size.split("x");
  return [Number(parts[0]) || 1, Number(parts[1]) || 1];
}

/** The number in each dimension of a size string: "2x3x4" -> [2, 3, 4]. */
export function sizeDims(size: string): number[] {
  return size.split("x").map((p) => Number(p) || 1);
}

/** How many dimensions a size string has: 2 for "3x3", 3 for "3x3x2". */
export function numDims(size: string): number {
  return size.split("x").length;
}

/** Every key of a matrix of this size, with the last index changing fastest ("0-0", "0-1", "1-0", ...).
 *  For two dimensions this is the same order as looping over rows and then columns. */
export function allKeys(size: string): string[] {
  const dims = sizeDims(size);
  const keys: string[] = [];
  const pos = new Array(dims.length).fill(0);
  const total = dims.reduce((p, d) => p * d, 1);
  for (let n = 0; n < total; n++) {
    keys.push(pos.join("-"));
    for (let d = dims.length - 1; d >= 0; d--) {
      if (++pos[d] < dims[d]) break;
      pos[d] = 0;
    }
  }
  return keys;
}

/** The size of a matrix from its keys: the largest position in each dimension, plus one. At least two
 *  dimensions, so a lone key "0" is "1x1". */
export function sizeFromKeys(keys: string[]): string {
  const largest: number[] = [];
  for (const key of keys) {
    key.split("-").forEach((part, d) => {
      const p = Number(part);
      if (largest[d] === undefined || p > largest[d]) largest[d] = p;
    });
  }
  const dims = largest.map((m) => m + 1);
  while (dims.length < 2) dims.push(1);
  return dims.join("x");
}

// ─── Real-only matrix arithmetic (kept for callers that don't need complex) ──

export function matAdd(a: Matrix, b: Matrix, size: string): Matrix {
  const [rows, cols] = sizeToRowsCols(size);
  const result: Matrix = {};
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++)
      result[`${r}-${c}`] = (a[`${r}-${c}`] ?? 0) + (b[`${r}-${c}`] ?? 0);
  return result;
}

export function matSub(a: Matrix, b: Matrix, size: string): Matrix {
  const [rows, cols] = sizeToRowsCols(size);
  const result: Matrix = {};
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++)
      result[`${r}-${c}`] = (a[`${r}-${c}`] ?? 0) - (b[`${r}-${c}`] ?? 0);
  return result;
}

export function matScalarMul(mat: Matrix, size: string, scalar: number): Matrix {
  const [rows, cols] = sizeToRowsCols(size);
  const result: Matrix = {};
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++)
      result[`${r}-${c}`] = (mat[`${r}-${c}`] ?? 0) * scalar;
  return result;
}

// Matrix multiplication (real only): (aRows x aCols) * (bRows x bCols)
export function matMul(
  a: Matrix, aSize: string,
  b: Matrix, bSize: string,
): MatrixItem | null {
  const [aRows, aCols] = sizeToRowsCols(aSize);
  const [bRows, bCols] = sizeToRowsCols(bSize);
  if (aCols !== bRows) return null;
  const result: Matrix = {};
  for (let r = 0; r < aRows; r++)
    for (let c = 0; c < bCols; c++) {
      let sum = 0;
      for (let k = 0; k < aCols; k++)
        sum += (a[`${r}-${k}`] ?? 0) * (b[`${k}-${c}`] ?? 0);
      result[`${r}-${c}`] = sum;
    }
  return { real: result, imag: {}, size: `${aRows}x${bCols}` };
}

// ─── Complex matrix arithmetic ───────────────────────────────────────────────

export function cMatAdd(a: MatrixItem, b: MatrixItem): MatrixItem {
  const real: Matrix = {};
  const imag: Matrix = {};
  for (const k of allKeys(a.size)) {
    real[k] = (a.real[k] ?? 0) + (b.real[k] ?? 0);
    imag[k] = (a.imag[k] ?? 0) + (b.imag[k] ?? 0);
  }
  return { real, imag, size: a.size };
}

export function cMatSub(a: MatrixItem, b: MatrixItem): MatrixItem {
  const real: Matrix = {};
  const imag: Matrix = {};
  for (const k of allKeys(a.size)) {
    real[k] = (a.real[k] ?? 0) - (b.real[k] ?? 0);
    imag[k] = (a.imag[k] ?? 0) - (b.imag[k] ?? 0);
  }
  return { real, imag, size: a.size };
}

// Complex scalar + matrix element-wise: adds (sr + si·i) to each element
export function cMatScalarAdd(mat: MatrixItem, sr: number, si: number): MatrixItem {
  const real: Matrix = {};
  const imag: Matrix = {};
  for (const k of allKeys(mat.size)) {
    real[k] = (mat.real[k] ?? 0) + sr;
    imag[k] = (mat.imag[k] ?? 0) + si;
  }
  return { real, imag, size: mat.size };
}

// Complex scalar - matrix element-wise: (sr + si·i) - each element
export function cMatScalarSub(scalar: { real: number; imag: number }, mat: MatrixItem): MatrixItem {
  const real: Matrix = {};
  const imag: Matrix = {};
  for (const k of allKeys(mat.size)) {
    real[k] = scalar.real - (mat.real[k] ?? 0);
    imag[k] = scalar.imag - (mat.imag[k] ?? 0);
  }
  return { real, imag, size: mat.size };
}

// Complex scalar * matrix element-wise: (sr + si·i) × each element (mr + mi·i)
export function cMatScalarMul(mat: MatrixItem, sr: number, si: number): MatrixItem {
  const real: Matrix = {};
  const imag: Matrix = {};
  for (const k of allKeys(mat.size)) {
    const mr = mat.real[k] ?? 0;
    const mi = mat.imag[k] ?? 0;
    if (si === 0 && mi === 0) { real[k] = sr * mr; imag[k] = 0; continue; }   // real times real: no 0 * Infinity in the imaginary part
    real[k] = sr * mr - si * mi;
    imag[k] = sr * mi + si * mr;
  }
  return { real, imag, size: mat.size };
}

// Element-wise multiplication of two same-size matrices (the .* operator): C[i,j] = A[i,j] × B[i,j] (complex ×).
// Returns null if the sizes differ.
export function cMatElemMul(a: MatrixItem, b: MatrixItem): MatrixItem | null {
  if (a.size !== b.size) return null;
  const real: Matrix = {};
  const imag: Matrix = {};
  for (const k of allKeys(a.size)) {
    const ar = a.real[k] ?? 0, ai = a.imag[k] ?? 0;
    const br = b.real[k] ?? 0, bi = b.imag[k] ?? 0;
    if (ai === 0 && bi === 0) { real[k] = ar * br; imag[k] = 0; continue; }
    real[k] = ar * br - ai * bi;
    imag[k] = ar * bi + ai * br;
  }
  return { real, imag, size: a.size };
}

// Element-wise division of two same-size matrices: C[r,c] = A[r,c] / B[r,c]
// Returns null if sizes differ.
export function cMatElemDiv(a: MatrixItem, b: MatrixItem): MatrixItem | null {
  if (a.size !== b.size) return null;
  const real: Matrix = {};
  const imag: Matrix = {};
  for (const k of allKeys(a.size)) {
    const ar = a.real[k] ?? 0, ai = a.imag[k] ?? 0;
    const br = b.real[k] ?? 0, bi = b.imag[k] ?? 0;
    if (ai === 0 && bi === 0) { real[k] = br === 0 ? NaN : ar / br; imag[k] = 0; continue; }   // 1 / Infinity is 0, not NaN
    const denom = br * br + bi * bi;
    if (denom === 0) { real[k] = NaN; imag[k] = 0; }
    else { real[k] = (ar * br + ai * bi) / denom; imag[k] = (ai * br - ar * bi) / denom; }
  }
  return { real, imag, size: a.size };
}

// Complex scalar / matrix element-wise: (sr + si·i) ÷ each element (mr + mi·i) — the
// broadcast counterpart to cMatElemDiv, for when the numerator is a bare scalar rather
// than a same-size matrix. NaN on a zero element, matching cMatElemDiv's own convention.
export function cScalarMatDiv(sr: number, si: number, mat: MatrixItem): MatrixItem {
  const real: Matrix = {};
  const imag: Matrix = {};
  for (const k of allKeys(mat.size)) {
    const mr = mat.real[k] ?? 0, mi = mat.imag[k] ?? 0;
    if (si === 0 && mi === 0) { real[k] = mr === 0 ? NaN : sr / mr; imag[k] = 0; continue; }
    const denom = mr * mr + mi * mi;
    if (denom === 0) { real[k] = NaN; imag[k] = 0; }
    else { real[k] = (sr * mr + si * mi) / denom; imag[k] = (si * mr - sr * mi) / denom; }
  }
  return { real, imag, size: mat.size };
}

// Complex matrix multiplication: C[r,c] = Σ_k A[r,k] × B[k,c]  (complex ×)
export function cMatMul(a: MatrixItem, b: MatrixItem): MatrixItem | null {
  const [aRows, aCols] = sizeToRowsCols(a.size);
  const [bRows, bCols] = sizeToRowsCols(b.size);
  if (aCols !== bRows) return null;
  const real: Matrix = {};
  const imag: Matrix = {};
  for (let r = 0; r < aRows; r++)
    for (let c = 0; c < bCols; c++) {
      let rSum = 0, iSum = 0;
      for (let k = 0; k < aCols; k++) {
        const ar = a.real[`${r}-${k}`] ?? 0, ai = a.imag[`${r}-${k}`] ?? 0;
        const br = b.real[`${k}-${c}`] ?? 0, bi = b.imag[`${k}-${c}`] ?? 0;
        if (ai === 0 && bi === 0) { rSum += ar * br; continue; }
        rSum += ar * br - ai * bi;
        iSum += ar * bi + ai * br;
      }
      real[`${r}-${c}`] = rSum;
      imag[`${r}-${c}`] = iSum;
    }
  return { real, imag, size: `${aRows}x${bCols}` };
}
