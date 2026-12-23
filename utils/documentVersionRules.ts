// Rules for document versions that need no database. See utils/documentVersions.ts.

export const VERSION_FILE_TYPE = "DocumentVersion";

// ── What a version copies ──────────────────────────────────────────────────────
// Every table that points at a document is in exactly one of these two lists. A test
// (utils/__tests__/documentVersions.test.ts) reads prisma/schema.prisma and fails if a table that points at a
// document is in neither, so a table added later cannot be forgotten.

/** Tables copied into a version, by database table name (the document's own row, `files`, is also copied). */
export const COPIED_TABLES = ["components", "bibliographies", "file_imports", "dataset_imports", "connects"] as const;

/** Tables that point at a document and are deliberately not copied, and why. */
export const NOT_COPIED_TABLES: Record<string, string> = {
  block_embeddings: "derived AI search index of the live blocks; a copy would put old versions into AI answers",
  part_tree_embeddings: "only for part trees",
  file_versions: "the old saved-copy system, replaced by this feature",
  file_permissions: "a version inherits the live document's permissions",
  document_versions: "this feature's own table; the version rows are written by createNextVersion",
  ai_usage_log: "a usage record, not part of the document",
};

/** The permission keys in a file's itemData. A version leaves them out so it follows the live document's. */
const PERMISSION_KEYS = ["viewPerm", "editPerm", "adminPerm"];

/** itemData for the copy: everything the live document has except its own permission settings. */
export function itemDataForVersion(itemData: string | null): string {
  let parsed: Record<string, unknown> = {};
  try { parsed = JSON.parse(itemData ?? "{}"); } catch { /* an unreadable blob is copied as empty */ }
  for (const key of PERMISSION_KEYS) delete parsed[key];
  return JSON.stringify(parsed);
}


/** Sorts the rows of one series newest first and marks the highest number as the current version. */
export function markCurrent<T extends { versionNumber: number }>(rows: T[]): (T & { isCurrent: boolean })[] {
  const sorted = [...rows].sort((a, b) => b.versionNumber - a.versionNumber);
  return sorted.map((r, i) => ({ ...r, isCurrent: i === 0 }));
}
