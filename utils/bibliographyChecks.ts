// What a reference (bibliography entry) may hold. Used by the create and update routes so a bad value is
// refused with a plain message instead of failing in the database or storing a link that runs script.
const TEXT_LIMITS = { authors: 1000, title: 500, source: 500, doi: 200, note: 5000 } as const;
const URL_LIMIT = 2000;
export const MAX_REFERENCES_PER_DOCUMENT = 1000;

export type ReferenceFields = Partial<{
  authors: string; title: string; source: string | null; doi: string | null; note: string | null;
  url: string | null; year: number | null;
}>;

/** The fields to store from a request body, or a message saying what is wrong. A field left out stays out. */
export function checkReference(body: Record<string, unknown>): { ok: true; data: ReferenceFields } | { ok: false; error: string } {
  const data: ReferenceFields = {};
  for (const [key, limit] of Object.entries(TEXT_LIMITS)) {
    const v = body[key];
    if (v === undefined) continue;
    if (v === null && key !== "authors" && key !== "title") { (data as Record<string, unknown>)[key] = null; continue; }
    if (typeof v !== "string") return { ok: false, error: `${key} must be text` };
    if (v.length > limit) return { ok: false, error: `${key} must be at most ${limit} characters` };
    (data as Record<string, unknown>)[key] = v;
  }
  if (body.url !== undefined) {
    const v = body.url;
    if (v === null || v === "") data.url = null;
    else if (typeof v !== "string" || v.length > URL_LIMIT) return { ok: false, error: `url must be a web address of at most ${URL_LIMIT} characters` };
    else {
      let parsed: URL | null = null;
      try { parsed = new URL(v); } catch { /* not a web address */ }
      if (!parsed || (parsed.protocol !== "http:" && parsed.protocol !== "https:")) return { ok: false, error: "url must start with http:// or https://" };
      data.url = v;
    }
  }
  if (body.year !== undefined) {
    const v = body.year;
    if (v === null || v === "") data.year = null;
    else if (typeof v !== "number" || !Number.isInteger(v) || v < 0 || v > 3000) return { ok: false, error: "year must be a whole number between 0 and 3000" };
    else data.year = v;
  }
  return { ok: true, data };
}
