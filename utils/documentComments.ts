import { db } from "@/utils/db";

// Comments on documents. See prisma/schema.prisma (DocumentComment) and utils/documentVersions.ts for how
// comments follow a document into its stored versions.

export const MAX_COMMENT_LENGTH = 5000;
/** Most comments one person can make on one document. */
export const MAX_COMMENTS_PER_USER_PER_FILE = 500;

export interface CommentDto {
  id: number;
  componentId: number | null;
  parentId: number | null;
  authorId: number;
  authorName: string;
  body: string;
  createdAt: string;
  editedAt: string | null;
  resolved: boolean;
  resolvedByName: string | null;
}

/** Cleans a comment body: trims, rejects empty or too long. Returns null if it cannot be used. */
export function cleanBody(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const body = raw.trim();
  if (body.length === 0 || body.length > MAX_COMMENT_LENGTH) return null;
  return body;
}

/** All non-deleted comments of one file with author names, oldest first. */
export async function listComments(fileId: number): Promise<CommentDto[]> {
  const rows = await db.documentComment.findMany({ where: { fileId, deletedAt: null }, orderBy: { id: "asc" } });
  const ids = [...new Set(rows.flatMap((r) => [r.authorId, ...(r.resolvedBy ? [r.resolvedBy] : [])]))];
  const users = ids.length ? await db.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }) : [];
  const names = new Map(users.map((u) => [u.id, u.name]));
  return rows.map((r) => ({
    id: r.id,
    componentId: r.componentId,
    parentId: r.parentId,
    authorId: r.authorId,
    authorName: names.get(r.authorId) ?? "Unknown",
    body: r.body,
    createdAt: r.createdAt.toISOString(),
    editedAt: r.editedAt?.toISOString() ?? null,
    resolved: r.resolvedAt !== null,
    resolvedByName: r.resolvedBy ? names.get(r.resolvedBy) ?? null : null,
  }));
}
