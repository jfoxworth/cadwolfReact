// Size limits for what one block may save. A text block holds HTML in `{ text: "<p>...</p>" }`; the limit counts the
// words and letters, not the tags around them.
export const MAX_TEXT_BLOCK_CHARS = 50_000;
export const TEXT_COMPONENT_TYPE_ID = 1;

/** The number of characters of text a text block holds (tags left out). Content that is not the usual JSON counts whole. */
export function textLength(content: string): number {
  let html = content;
  try {
    const parsed = JSON.parse(content);
    if (parsed && typeof parsed === "object" && typeof (parsed as { text?: unknown }).text === "string") html = (parsed as { text: string }).text;
  } catch { /* not JSON: count it as it is */ }
  return html.replace(/<[^>]*>/g, "").length;
}

/** A plain message when this is a text block over the limit, or null. */
export function textBlockTooLong(componentTypeId: number, content: unknown): string | null {
  if (componentTypeId !== TEXT_COMPONENT_TYPE_ID || typeof content !== "string") return null;
  const n = textLength(content);
  if (n <= MAX_TEXT_BLOCK_CHARS) return null;
  return `This text block is too long (${n.toLocaleString("en-US")} characters; the limit is ${MAX_TEXT_BLOCK_CHARS.toLocaleString("en-US")}). Split it into two blocks.`;
}

// ─── Large results ───────────────────────────────────────────────────────────
// A block saves its equation and its last result. A result with more cells than this is not saved: the equation is saved
// with the size, units and display text, and the values are worked out again when someone presses Solve (the page never
// solves by itself on load). The cells of a result are the keys of `real`.
export const MAX_STORED_RESULT_CELLS = 10_000;

type Result = { real?: Record<string, number>; imag?: Record<string, number>; notStored?: boolean; cells?: number };

function dropIfLarge(result: unknown): boolean {
  if (!result || typeof result !== "object") return false;
  const r = result as Result;
  if (!r.real || typeof r.real !== "object") return false;
  const cells = Object.keys(r.real).length;
  if (cells <= MAX_STORED_RESULT_CELLS) return false;
  delete r.real;
  delete r.imag;
  r.notStored = true;
  r.cells = cells;
  return true;
}

/** The block content ready to save: any result over the cell limit has its values taken out (see above). Content that
 *  is not JSON, or has no large result, comes back as it was. */
export function trimLargeResults(content: string): string {
  if (content.length < 100_000) return content;   // a result over 10,000 cells is always longer than this
  let parsed: unknown;
  try { parsed = JSON.parse(content); } catch { return content; }
  if (!parsed || typeof parsed !== "object") return content;
  const solution = (parsed as { solution?: unknown }).solution as { solved?: unknown } | undefined;
  if (!solution || typeof solution !== "object") return content;
  let changed = dropIfLarge(solution);
  if (Array.isArray(solution.solved)) {
    for (const s of solution.solved) if (dropIfLarge((s as { solution?: unknown })?.solution)) changed = true;
  }
  return changed ? JSON.stringify(parsed) : content;
}
