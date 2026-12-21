import type { ResolvedEquation, SolveResult } from "./types";

// The Solve block (Given / Find): a list of equations and a list of unknowns with starting guesses. This turns what is
// typed into the block into the one equation the solver runs: [D, V] = nsolve(eq1, eq2, D, guess, V, guess).
// Kept apart from the React block so it can be tested on its own.

export interface SolveBlockDef {
  mode?: "find";
  equations?: string[];
  unknowns?: { name: string; guess: string }[];
}

export interface SolveBlockPlan {
  /** The equation to solve, when the block is complete. */
  raw?: string;
  /** What is wrong, when the block is partly filled in. An empty block has neither raw nor problem. */
  problem?: string;
  /** The unknowns' names, in order. */
  names: string[];
}

const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** A lone top-level "=" means "equals" in an equation line; the solver reads "==". */
function normalizeEquation(line: string): string {
  let depth = 0;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === "(" || ch === "[") depth++;
    else if (ch === ")" || ch === "]") depth--;
    else if (ch === "=" && depth === 0) {
      const prev = line[i - 1], next = line[i + 1];
      if (next === "=") return line;                       // already ==
      if (prev === "<" || prev === ">" || prev === "!") continue;
      return `${line.slice(0, i)}==${line.slice(i + 1)}`;
    }
  }
  return line;
}

function hasTopLevelComma(line: string): boolean {
  let depth = 0;
  for (const ch of line) {
    if (ch === "(" || ch === "[") depth++;
    else if (ch === ")" || ch === "]") depth--;
    else if (ch === "," && depth === 0) return true;
  }
  return false;
}

export function planSolveBlock(def: SolveBlockDef): SolveBlockPlan {
  const equations = (def.equations ?? []).map((e) => e.trim()).filter(Boolean);
  const rows = (def.unknowns ?? []).map((u) => ({ name: (u.name ?? "").trim(), guess: (u.guess ?? "").trim() })).filter((u) => u.name || u.guess);
  const names = rows.map((u) => u.name);
  if (equations.length === 0 && rows.length === 0) return { names };

  for (const u of rows) {
    if (!u.name) return { names, problem: `A starting guess (${u.guess}) needs the name of its unknown.` };
    if (!NAME.test(u.name)) return { names, problem: `"${u.name}" is not a valid variable name.` };
    if (!u.guess) return { names, problem: `Give a starting guess for ${u.name}.` };
  }
  const dup = names.find((n, i) => names.indexOf(n) !== i);
  if (dup) return { names, problem: `${dup} is listed twice.` };
  const bad = equations.find(hasTopLevelComma);
  if (bad) return { names, problem: `The equation "${bad}" has a comma outside brackets. Write one equation per line.` };
  if (equations.length !== rows.length) {
    const eqs = `${equations.length} equation${equations.length === 1 ? "" : "s"}`;
    const unk = `${rows.length} unknown${rows.length === 1 ? "" : "s"}`;
    return { names, problem: `${eqs} but ${unk}. There must be one equation for each unknown.` };
  }

  const args = [...equations.map(normalizeEquation), ...rows.flatMap((u) => [u.name, u.guess])].join(", ");
  const lhs = names.length === 1 ? names[0] : `[${names.join(", ")}]`;
  return { names, raw: `${lhs} = nsolve(${args})` };
}

/** Puts solved results into the list of resolved equations the next solve starts from. A result can carry extra outputs
 *  (the other unknowns of a solve block, R² of a fit); without them a block solved later would not find those names. */
export function mergeResults(map: ResolvedEquation[], results: SolveResult[]): ResolvedEquation[] {
  const next = [...map];
  const put = (eq: ResolvedEquation) => {
    const idx = next.findIndex((e) => e.blockId === eq.blockId);
    if (idx >= 0) next[idx] = eq;
    else next.push(eq);
  };
  for (const r of results) {
    // Outputs this block gave last time but no longer gives (an unknown that was removed) must not stay defined.
    const keep = new Set((r.outputs ?? []).map((o) => o.blockId));
    for (let i = next.length - 1; i >= 0; i--) {
      if (next[i].blockId.startsWith(`${r.blockId}:out`) && !keep.has(next[i].blockId)) next.splice(i, 1);
    }
    // A block that names several results ("[D, V] = ...") defines its first name; the others come from outputs.
    const first = r.variableName.startsWith("[") && r.variableName.endsWith("]") ? r.variableName.slice(1, -1).split(",")[0].trim() : r.variableName;
    put({ blockId: r.blockId, order: r.order, variableName: first, solution: r.solution, error: r.errors[0] ?? null });
    for (const o of r.outputs ?? []) put(o);
  }
  return next;
}
