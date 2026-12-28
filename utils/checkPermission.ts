import { db } from "@/utils/db";

export type PermLevel = "view" | "comment" | "edit" | "admin";
export type PermMode = "everyone" | "inherit" | "list";

// Level hierarchy — having a higher level implies lower levels
const LEVEL_RANK: Record<PermLevel, number> = { view: 1, comment: 2, edit: 3, admin: 4 };

/**
 * Returns true if userId has at least `level` access to the file with fileId.
 * Walks up the parent chain for inherited permissions.
 * Owners always have admin access.
 */
export async function checkPermission(
  fileId: number,
  userId: number,
  level: PermLevel,
): Promise<boolean> {
  // An id that cannot be a file (missing, a fraction, negative, too large for the database) gives no access.
  if (!Number.isInteger(fileId) || fileId < 1 || fileId > 2_147_483_647) return false;
  return _check(fileId, userId, level, new Set());
}

/**
 * Whether userId may add comments to the file: the "comment" level, or edit (which includes it). Checked in
 * two steps because the comment setting of a file can differ from its edit setting, and "inherit" on one
 * does not reach the other's grants.
 */
export async function canComment(fileId: number, userId: number): Promise<boolean> {
  if (!userId) return false;
  return (await checkPermission(fileId, userId, "comment")) || (await checkPermission(fileId, userId, "edit"));
}

async function _check(
  fileId: number,
  userId: number,
  level: PermLevel,
  visited: Set<number>,
): Promise<boolean> {
  if (visited.has(fileId)) return false;
  visited.add(fileId);

  const file = await db.file.findUnique({
    where: { id: fileId },
    select: { userId: true, parentId: true, itemData: true, fileTypeId: true, deletedAt: true },
  });
  if (!file) return false;

  // A deleted file gives nobody any access, its owner included: it cannot be opened or saved into.
  if (file.deletedAt) return false;

  // A stored version of a document is locked: it can be viewed (by the same people who can view the live
  // document, which it is a child of) and nothing else, whoever owns it. See utils/documentVersions.ts.
  // Commenting is allowed on a version: it does not change the document.
  if (file.fileTypeId === "DocumentVersion" && (level === "edit" || level === "admin")) return false;

  // Owner always has full access
  if (file.userId === userId) return true;

  let itemData: Record<string, unknown> = {};
  try { itemData = JSON.parse(file.itemData ?? "{}"); } catch { /* ignore */ }

  const modeKey =
    level === "view" ? "viewPerm" : level === "comment" ? "commentPerm" : level === "edit" ? "editPerm" : "adminPerm";
  const mode = (itemData[modeKey] as PermMode | undefined) ?? "inherit";

  if (mode === "everyone" && level === "view") return true;

  if (mode === "list") {
    return _hasExplicitGrant(fileId, userId, level);
  }

  // "inherit" or absent — walk up
  if (file.parentId == null) return false;
  return _check(file.parentId, userId, level, visited);
}

async function _hasExplicitGrant(
  fileId: number,
  userId: number,
  level: PermLevel,
): Promise<boolean> {
  const requiredRank = LEVEL_RANK[level];

  // Get teams the user belongs to
  const memberships = await db.teamMember.findMany({
    where: { userId },
    select: { teamId: true },
  });
  const teamIds = memberships.map((m) => m.teamId);

  // The highest level among every grant that applies (the user's own and each of their teams'), so an
  // admin grant through a team is not hidden by a lower grant to the user directly.
  const matches = await db.filePermission.findMany({
    where: {
      fileId,
      OR: [
        { subjectType: "user", subjectId: userId },
        ...(teamIds.length > 0 ? [{ subjectType: "team", subjectId: { in: teamIds } }] : []),
      ],
    },
    select: { level: true },
  });

  return matches.some((m) => (LEVEL_RANK[m.level as PermLevel] ?? 0) >= requiredRank);
}

/**
 * Helper: set default permissions for a new root workspace.
 * viewPerm = "everyone", editPerm = "list", adminPerm = "list"
 * + inserts an admin grant for the owner.
 */
export async function initRootWorkspacePermissions(
  fileId: number,
  ownerId: number,
): Promise<void> {
  const file = await db.file.findUnique({ where: { id: fileId }, select: { itemData: true } });
  let parsed: Record<string, unknown> = {};
  try { parsed = JSON.parse(file?.itemData ?? "{}"); } catch { /* ignore */ }
  parsed.viewPerm = "everyone";
  parsed.editPerm = "list";
  parsed.adminPerm = "list";

  await Promise.all([
    db.file.update({ where: { id: fileId }, data: { itemData: JSON.stringify(parsed) } }),
    db.filePermission.create({
      data: { fileId, subjectId: ownerId, subjectType: "user", level: "admin" },
    }),
  ]);
}
