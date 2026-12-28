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

/** A whole number >= 1 from a route parameter or body value, else null. */
export function positiveId(value: unknown): number | null {
  const n = typeof value === "string" && /^\d+$/.test(value) ? Number(value) : typeof value === "number" ? value : NaN;
  return Number.isSafeInteger(n) && n >= 1 ? n : null;
}

export function badRequest(message: string) {
  return NextResponse.json({ error: message }, { status: 400 });
}
