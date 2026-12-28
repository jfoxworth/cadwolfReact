import { NextResponse } from "next/server";

/** The longest file name accepted (workspace, folder, document, dataset, part tree). */
export const FILE_NAME_MAX = 200;

/** File types a user may create through POST /api/file. */
export const CREATABLE_FILE_TYPES = new Set(["Workspace", "Folder", "Document", "Dataset", "PartTree", "Part Tree"]);

/** Block type ids that exist (see COMPONENT_TYPE_MAP in utils/transformers.ts). */
export const VALID_COMPONENT_TYPE_IDS = new Set([1, 2, 3, 4, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17]);

export const PERMISSION_MODES = new Set(["everyone", "inherit", "list"]);
export const PERMISSION_LEVELS = new Set(["view", "comment", "edit", "admin"]);

/** The trimmed name when it is a string of 1..FILE_NAME_MAX characters, else null. */
export function validFileName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value.trim();
  return name.length >= 1 && name.length <= FILE_NAME_MAX ? name : null;
}

/** The largest id the database can hold (a 32-bit whole number). */
const MAX_ID = 2_147_483_647;

/** A whole number from 1 up to the largest id the database holds, from a route parameter or body value, else null. */
export function positiveId(value: unknown): number | null {
  const n = typeof value === "string" && /^\d+$/.test(value) ? Number(value) : typeof value === "number" ? value : NaN;
  return Number.isSafeInteger(n) && n >= 1 && n <= MAX_ID ? n : null;
}

/** The JSON object in a request body, with NUL characters removed from its texts. Anything else (broken JSON, null, a list, plain text, no body) counts as an
 *  empty object, so the route's own checks for missing fields answer with a 400 instead of crashing. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function readJson(req: Request): Promise<any> {
  try {
    // The database cannot store the NUL character; it is removed from every text in the body.
    const value = JSON.parse(await req.text(), (_key, v) => (typeof v === "string" ? v.replace(/\u0000/g, "") : v));
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

export function badRequest(message: string) {
  return NextResponse.json({ error: message }, { status: 400 });
}
