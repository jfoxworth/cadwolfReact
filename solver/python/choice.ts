// Which solver the user wants, kept for this browser session only. It is never saved on a document.
//   "auto"    - use the Python helper on the user's computer if it is running, otherwise the browser (the default)
//   "python"  - use the helper, and say so when it is not running
//   "browser" - never ask the helper
export type SolverChoice = "auto" | "python" | "browser";

const KEY = "engentic-solver-choice";

export function readSolverChoice(): SolverChoice {
  try {
    const v = typeof window === "undefined" ? null : window.sessionStorage.getItem(KEY);
    return v === "python" || v === "browser" ? v : "auto";
  } catch {
    return "auto";
  }
}

export function writeSolverChoice(choice: SolverChoice): void {
  try {
    window.sessionStorage.setItem(KEY, choice);
  } catch {
    // storage is blocked: the choice lasts until the page is closed
  }
}
