import type { SolveContext, StepFn } from "../types";
import { SCALE_UNIT_MAP } from "../units/scale-unit-data";
import { resolveBaseArray } from "../units/resolve-base-array";
import { parseCompound } from "../units/parse-compound";
import { encodeMatrix, isMatrixToken, decodeMatrix } from "./matrix-utils";

/** Compound-aware SI scale factor for a unit string — a flat SCALE_UNIT_MAP.get(unitStr)
 *  lookup (the previous approach here) only ever matches a simple single-symbol unit like
 *  "in"; a compound/inverse unit like "1/in" or "kg*m/s^2" isn't a key in that map at all,
 *  so it silently resolved to no scaling. Mirrors the per-term accumulation
 *  solver/steps/22-scale-units.ts's scaleUnits step already does correctly. */
function computeScaleFactor(unitStr: string): number {
  let multiplier = 1;
  for (const { symbol, power } of parseCompound(unitStr)) {
    const entry = SCALE_UNIT_MAP.get(symbol);
    if (entry) multiplier *= Math.pow(entry.conv_factor, power);
  }
  return multiplier;
}

// Step 16: Replace_Numbers
// For each inline "number unit" pair (e.g. "3 m/s"):
//   1. Scale the number to SI using SCALE_UNIT_MAP
//   2. Resolve the unit's base-dimension exponent array
//   3. Encode the pair as a single MATRIX token with the baseArray embedded
//   4. Remove the unit token
//
// Unit algebra is then handled by step 26 which propagates baseArrays through
// each postfix operation. This correctly handles nested expressions like
// (m_A*v_A + m_B*v_B)/(m_A+m_B) → m/s.

function getPrecedingOp(tokens: string[], i: number): string | null {
  let j = i;
  while (j >= 0) {
    const tok = tokens[j];
    if (tok === "(" || tok === ")") { j--; continue; }
    if (tok === "*" || tok === "/" || tok === "+" || tok === "-") return tok;
    return null;
  }
  return null;
}

function isPlainNumber(tok: string | undefined): boolean {
  return !!tok && tok.length > 0 && !isNaN(Number(tok));
}

// +1 or -1: whether the groups enclosing tokens[i] (counting from s) leave it multiplied or
// divided. A group that opens right after "/" flips the sign of everything inside it.
function groupSign(tokens: string[], s: number, i: number): number {
  const stack: number[] = [];
  let current = 1;
  for (let j = s; j < i; j++) {
    if (tokens[j] === "(") {
      stack.push(current);
      if (j > 0 && tokens[j - 1] === "/") current = -current;
    } else if (tokens[j] === ")") {
      current = stack.pop() ?? 1;
    }
  }
  return current;
}

// Validates that top-level addition/subtraction of inline literal units is compatible.
// Bails out (defers entirely to step 26's real evaluator) if a "^" appears anywhere —
// this is a simple per-segment linear scan that sums unit exponents by the */÷ operator
// immediately preceding each unit-bearing token; it has no notion of an exponent
// reshaping a whole sub-expression's dimension (e.g. "(area)^0.5" → length), so for any
// equation containing "^" this pre-check cannot be trusted and must not short-circuit.
function checkAddCompat(tokens: string[], keyArray: (number | string)[]): string | null {
  if (tokens.includes("^")) return null;

  const addOpIdxs: number[] = [];
  let depth = 0;
  const UNARY_PREV = new Set(["+", "-", "*", "/", "^", "(", "["]);
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t === "(" || t === "[") depth++;
    else if (t === ")" || t === "]") depth--;
    else if (depth === 0 && (t === "+" || t === "-")) {
      const prev = i > 0 ? tokens[i - 1] : null;
      if (prev === null || UNARY_PREV.has(prev)) continue;
      addOpIdxs.push(i);
    }
  }
  if (addOpIdxs.length === 0) return null;

  const segs: Array<[number, number]> = [];
  let start = 0;
  for (const opIdx of addOpIdxs) { segs.push([start, opIdx]); start = opIdx + 1; }
  segs.push([start, tokens.length]);

  // A term that holds a sum inside brackets, such as (a + v*t), cannot be tallied by multiplying its pieces: the
  // pieces of the inner sum are alternatives, not factors. Such a term is left out of this quick check, and step 26
  // checks it as it evaluates.
  const hasInnerSum = (s: number, e: number): boolean => {
    let d = 0;
    for (let i = s; i < e; i++) {
      const t = tokens[i];
      if (t === "(" || t === "[") d++;
      else if (t === ")" || t === "]") d--;
      else if (d > 0 && (t === "+" || t === "-")) {
        const prev = i > s ? tokens[i - 1] : null;
        if (prev !== null && !UNARY_PREV.has(prev)) return true;
      }
    }
    return false;
  };

  type SegBase = number[] | "dimensionless" | "unknown";
  const segBases: SegBase[] = segs.map(([s, e]) => {
    if (hasInnerSum(s, e)) return "unknown";
    const segBase = [0, 0, 0, 0, 0, 0, 0, 0];
    let hasUnit = false;
    for (let i = s; i < e; i++) {
      let base: number[] | null = null;
      if (keyArray[i] === 1 || (keyArray[i] as unknown as string) === "1") {
        // Raw unit symbol
        base = resolveBaseArray(tokens[i]);
      } else if (isMatrixToken(tokens[i])) {
        // Already-encoded MATRIX token (e.g. variable substituted by step 10)
        const mat = decodeMatrix(tokens[i]);
        if (mat?.baseArray?.some((v) => v !== 0)) base = mat.baseArray!;
      }
      if (base) {
        // A raw unit token follows its own number, so the operator that applies to it is the
        // one before that number.
        const isRawUnit = keyArray[i] === 1 || (keyArray[i] as unknown as string) === "1";
        const prevIdx = isRawUnit && i >= 2 && isPlainNumber(tokens[i - 1]) ? i - 2 : i - 1;
        const op = i > 0 ? getPrecedingOp(tokens, prevIdx) : null;
        if (op === "+" || op === "-") {
          if (!hasUnit) { for (let j = 0; j < 8; j++) segBase[j] += base[j]; hasUnit = true; }
        } else {
          // Divides if the operator right before it is "/" (not when it opens a group), or if
          // it sits inside a group that follows a "/": a / (b * c) divides b and c both.
          const prevTok = prevIdx >= 0 ? tokens[prevIdx] : null;
          const local = prevTok === "/" ? -1 : 1;
          const sign = local * groupSign(tokens, s, i);
          for (let j = 0; j < 8; j++) segBase[j] += sign < 0 ? -base[j] : base[j];
          hasUnit = true;
        }
      }
    }
    // Units that cancel (5 m / (2 m)) leave a dimensionless term.
    return hasUnit && segBase.some((v) => v !== 0) ? segBase : "dimensionless";
  });

  const dimSegs = segBases.filter((b): b is number[] => b !== "dimensionless" && b !== "unknown");
  const dimlessCount = segBases.filter((b) => b === "dimensionless").length;
  if (dimSegs.length > 0 && dimlessCount > 0) {
    return "Cannot add/subtract values with different units (mix of dimensioned and dimensionless)";
  }
  if (dimSegs.length > 1) {
    const ref = dimSegs[0];
    for (let k = 1; k < dimSegs.length; k++) {
      if (!ref.every((v, idx) => v === dimSegs[k][idx])) {
        return "Cannot add/subtract values with incompatible units";
      }
    }
  }
  return null;
}

function hasUnresolvedVariables(tokens: string[], keyArray: (number | string)[]): boolean {
  return tokens.some((tok, i) => {
    if (keyArray[i] === 1 || (keyArray[i] as unknown as string) === "1") return false; // unit token
    if (isMatrixToken(tok)) return false;
    if (["+", "-", "*", "/", "^", "(", ")", "[", "]", ","].includes(tok)) return false;
    if (tok.length > 0 && !isNaN(Number(tok))) return false;
    return true; // bare variable name — unresolved
  });
}

export const replaceNumbers: StepFn = async (ctx: SolveContext): Promise<SolveContext> => {
  const errors   = [...ctx.errors];
  const tokens   = [...ctx.tokens];
  const keyArray = [...ctx.keyArray];

  // Only run the static unit-compatibility pre-check when all variables have
  // been resolved (MATRIX tokens). If any bare variable token remains, skip
  // the check — step 26 will catch real mismatches at runtime with full info.
  if (!hasUnresolvedVariables(tokens, keyArray)) {
    const addError = checkAddCompat(tokens, keyArray);
    if (addError) {
      errors.push(addError);
      return { ...ctx, errors };
    }
  }

  function isNum(s: string): boolean {
    return s.length > 0 && !isNaN(Number(s));
  }

  for (let i = 0; i < tokens.length; i++) {
    if (!isNum(tokens[i])) continue; // skips MATRIX tokens, operators, parens

    const nextIsUnit =
      i + 1 < tokens.length &&
      (keyArray[i + 1] === 1 || keyArray[i + 1] === ("1" as unknown as number));
    if (!nextIsUnit) continue;

    const unitSym   = tokens[i + 1];
    const entry     = SCALE_UNIT_MAP.get(unitSym);
    const scaled    = Number(tokens[i]) * computeScaleFactor(unitSym);
    const canonical = entry ? entry.conv_unit : unitSym;
    const unitBase  = resolveBaseArray(canonical) ?? undefined;

    // Encode as MATRIX token with embedded baseArray; step 26 propagates units.
    tokens[i]   = encodeMatrix({ "0-0": scaled }, "1x1", {}, unitBase);
    keyArray[i] = 0;

    // Remove the unit token (now embedded in the MATRIX token)
    tokens.splice(i + 1, 1);
    keyArray.splice(i + 1, 1);
  }

  return { ...ctx, tokens, keyArray, errors };
};
