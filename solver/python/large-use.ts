import type { SolveResult } from "../types";

// A result the Python solver keeps on the user's computer (too many values to carry, see SolutionState.large) reaches the
// page as its size and a summary only. The loop, while and if/else blocks run in the browser and would otherwise work with
// the few values the page has, giving a wrong answer without saying so. They check first, and say plainly what is wrong.

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The names of the large Python results that any of the texts uses. */
export function largeNamesUsed(results: Map<string, SolveResult> | undefined, texts: string[]): string[] {
  if (!results) return [];
  const names = new Set<string>();
  for (const r of results.values()) if (r.solution?.large && r.variableName) names.add(r.variableName);
  return [...names].filter((name) => {
    const re = new RegExp(`(^|[^A-Za-z0-9_])${escape(name)}([^A-Za-z0-9_]|$)`, "i");
    return texts.some((t) => re.test(t));
  });
}

/** The message for a block that cannot run because it uses large results, or null if it can. */
export function largeResultMessage(results: Map<string, SolveResult> | undefined, texts: string[]): string | null {
  const names = largeNamesUsed(results, texts);
  if (names.length === 0) return null;
  const list = names.join(", ");
  return `This block uses ${list}, which ${names.length === 1 ? "has" : "have"} too many values for the browser. ` +
    `${names.length === 1 ? "It is" : "They are"} kept by the Python solver on your computer, and loop, while and if/else blocks cannot use ${names.length === 1 ? "it" : "them"} yet. ` +
    `Use ${names.length === 1 ? "a smaller result" : "smaller results"} in this block, for example one value taken from ${list}.`;
}
