import type { SolveContext, StepFn } from "../types";

// Splits a string into tokens on all math operators, brackets, and whitespace.
// Matches the legacy SplitText() helper from eqSolverOld.js (lines 619-651).
export function splitText(text: string): string[] {
  let t = text.toString().trim();
  // The sign in a number's exponent (1.004e-6, 2.5e+3) is part of the number, not an operator.
  // Hide it from the operator splitting below and put it back on the tokens at the end.
  t = t.replace(
    /(^|[^A-Za-z_\d.])((?:\d+\.?\d*|\.\d+)[eE])([+-])(?=\d)/g,
    (_m, before: string, num: string, sign: string) => `${before}${num}${sign === "-" ? "\u0001" : "\u0002"}`,
  );
  t = t.replace(/\s+[+]\s+/g, "?+?");
  t = t.replace(/\s+[-]\s+/g, "?-?");
  t = t.replace(/\s+[*]\s+/g, "?*?");
  t = t.replace(/\.\*/g, "?#?");
  t = t.replace(/\+/g, "?+?");
  t = t.replace(/-/g, "?-?");
  t = t.replace(/\*/g, "?*?");
  t = t.replace(/,/g, "?,?");
  t = t.replace(/;/g, "?;?");
  t = t.replace(/:/g, "?:?");
  t = t.replace(/\s/g, "?");
  t = t.replace(/\]/g, "?]?");
  t = t.replace(/\[/g, "?[?");
  t = t.replace(/\(/g, "?(?");
  t = t.replace(/\)/g, "?)?");
  t = t.replace(/\\/g, "? \\?");
  t = t.replace(/\//g, "?/?");
  t = t.replace(/,+$/, "");
  t = t.replace(/\^/g, "?^?");
  t = t.replace(/\?{2,100}/g, "?");
  t = t.replace(/^\?\-\?/, "-?");
  t = t.trim();
  t = t.replace(/^\?+|\?+$/g, "");
  return t
    .split("?")
    .filter((s) => s !== "")
    .map((s) => s.replace(/\u0001/g, "-").replace(/\u0002/g, "+"));
}

// Step 01: Get_Variables (eqSolverOld.js lines 604-618)
// Splits the raw equation "name = rhs" into parts and tokenises the RHS.
// Also separates run-together "number+unit" tokens like "6m" → ["6", "m"].
export const getVariables: StepFn = async (ctx: SolveContext): Promise<SolveContext> => {
  const raw = ctx.rawEquation.trim();

  const eqIdx = raw.indexOf("=");
  if (eqIdx < 0) {
    return { ...ctx, errors: [...ctx.errors, "Format6: No '=' found in equation."] };
  }

  const variableName = raw.slice(0, eqIdx).trim();
  // Collapse chained bracket indexing M[a][b] → M[a,b] so step 13 can handle
  // both "time[0][1:67]" and "time[0,1:67]" identically.
  const rhsString = raw.slice(eqIdx + 1).trim().replace(/\]\[/g, ",");   // only ][ with nothing between; [1, 2] [3, 4] (a space) is two values side by side, which step 20 refuses

  // Tokenise the RHS
  let tokens = splitText(rhsString);

  // Split tokens of the form "6m" or "12.5kN" → separate number and unit tokens
  for (let a = 0; a < tokens.length; a++) {
    const token = tokens[a];
    // The number may carry an exponent (250e6Pa, 1.5e-3m): the e and its digits belong to the number.
    const split = token.match(/^([0-9,.]+(?:[eE][+-]?\d+)?)([a-zA-Z/*-]+)$/);
    if (split) {
      tokens[a] = split[1];
      tokens.splice(a + 1, 0, split[2]);
    }
  }

  // Initialise keyArray to all-0 (no tokens are units yet; step 03 marks them)
  const keyArray = new Array(tokens.length).fill(0) as number[];

  return {
    ...ctx,
    variableName,
    rhsString,
    workingString: rhsString,
    tokens,
    keyArray,
  };
};
