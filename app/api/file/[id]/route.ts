import { NextRequest, NextResponse } from "next/server";
import { db } from "@/utils/db";
import { fileToItem } from "@/utils/transformers";
import { getSessionUser } from "@/utils/getSessionUser";
import { checkPermission } from "@/utils/checkPermission";
import { decrementStorageUsed } from "@/utils/storage";
import { resolveAncestors } from "@/utils/resolveAncestors";
import { embedPartTree } from "@/utils/embedPartTree";
import { FILE_NAME_MAX, badRequest, positiveId, validFileName, readJson } from "@/utils/inputChecks";
import { removeUnusedUploads } from "@/utils/uploadCleanup";
import { afterDatasetSave } from "@/utils/datasetSave";
const PART_TREE_FILE_TYPES = new Set(["PartTree", "Part Tree"]);

/** The itemData keys that decide who has access. Changed only by app/api/file/[id]/permissions/route.ts. */
const PERMISSION_KEYS = ["viewPerm", "commentPerm", "editPerm", "adminPerm"];

/** Which part tree (if any) `fileId` currently lives under, or is itself. Reflects whatever the
 *  DB says at the moment it's called — callers use this both before and after a mutation that
 *  might change `parentId`, to catch both the old and new enclosing tree on a move. */
async function findEnclosingPartTreeId(fileId: number): Promise<number | null> {
  const chain = await resolveAncestors(fileId);
  return chain.find((a) => PART_TREE_FILE_TYPES.has(a.type))?.id ?? null;
}

/** Fire-and-forget refresh for each given part tree id — part trees have no separate "Save"
 *  step, so every structural mutation already is one. Never awaited, same convention as
 *  embedComponent's own call sites (app/api/component/route.ts), so this never delays the
 *  actual response. */
function refreshPartTreeEmbeddings(ids: (number | null)[]): void {
  for (const id of new Set(ids.filter((id): id is number => id !== null))) {
    embedPartTree(db, id).catch((err) => console.error("Failed to refresh part tree embedding:", err));
  }
}

// PUT /api/file/[id] — update name or itemData (requires edit permission)
export async function PUT(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const { userId } = await getSessionUser();
  const fileId = positiveId(id);
  if (fileId === null) return badRequest("Invalid id");

  const canEdit = await checkPermission(fileId, userId, "edit");
  if (!canEdit) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  // Captured before the update so a move (parentId change) can be detected — compared against
  // the same lookup run again after the update below.
  const oldPartTreeId = await findEnclosingPartTreeId(fileId);

  const body = await readJson(req);
  const { itemData, description, quantity, isAnalysis, parentId, needsUpdate, clearImportNeedsUpdate } = body;
  let name: string | undefined;
  if (body.name !== undefined) {
    const valid = validFileName(body.name);
    if (valid === null) return badRequest(`Name must be 1 to ${FILE_NAME_MAX} characters`);
    name = valid;
  }
  if (parentId !== undefined && positiveId(parentId) === null) return badRequest("Invalid parent");

  // Moving to a new parent requires edit permission on the target
  if (parentId !== undefined) {
    // A file may not be moved into itself or into anything inside it (the tree would loop).
    const chain = await resolveAncestors(Number(parentId));
    if (Number(parentId) === fileId || chain.some((a) => a.id === fileId)) {
      return badRequest("A file cannot be moved into itself or into something inside it");
    }
    const canEditTarget = await checkPermission(Number(parentId), userId, "edit");
    if (!canEditTarget) return NextResponse.json({ error: "No edit permission on destination" }, { status: 403 });
  }

  // Who may view, comment on, edit or administer a file lives in its itemData, but only the permissions
  // route (which needs admin) may change it. Whatever settings an editor sends here, the stored ones stay.
  let safeItemData = itemData;
  if (itemData !== undefined) {
    let incoming: Record<string, unknown>;
    try {
      incoming = typeof itemData === "string" ? JSON.parse(itemData) : itemData;
      if (!incoming || typeof incoming !== "object" || Array.isArray(incoming)) throw new Error("not an object");
    } catch {
      return NextResponse.json({ error: "itemData must be a JSON object" }, { status: 400 });
    }
    const stored = await db.file.findUnique({ where: { id: fileId }, select: { itemData: true } });
    let current: Record<string, unknown> = {};
    try { current = JSON.parse(stored?.itemData ?? "{}"); } catch { /* ignore */ }
    const kept = { ...incoming };
    // The sharing settings, and which storage pool the file is counted in, are not changed through this route.
    for (const key of [...PERMISSION_KEYS, "storageTeamId"]) {
      if (key in current) kept[key] = current[key]; else delete kept[key];
    }
    safeItemData = JSON.stringify(kept);
  }

  // Merge patch fields (description, quantity, isAnalysis) into the existing itemData JSON
  let mergedItemData = safeItemData;
  if ((description !== undefined || quantity !== undefined || isAnalysis !== undefined) && mergedItemData === undefined) {
    const existing = await db.file.findUnique({ where: { id: fileId }, select: { itemData: true } });
    let parsed: Record<string, unknown> = {};
    try { parsed = JSON.parse(existing?.itemData ?? "{}"); } catch { /* ignore */ }
    if (description !== undefined) parsed.description = description;
    if (quantity !== undefined) parsed.systemCount = quantity;
    if (isAnalysis !== undefined) parsed.isAnalysis = isAnalysis;
    mergedItemData = JSON.stringify(parsed);
  }

  // For a dataset: its data before this save, to see whether it changed.
  const beforeItemData = mergedItemData !== undefined
    ? (await db.file.findUnique({ where: { id: fileId }, select: { itemData: true } }))?.itemData ?? null
    : null;

  const file = await db.file.update({
    where: { id: fileId },
    data: {
      ...(name !== undefined && { name }),
      ...(mergedItemData !== undefined && { itemData: mergedItemData }),
      ...(parentId !== undefined && { parentId: Number(parentId) }),
      ...(needsUpdate !== undefined && { needsUpdate }),
    },
  });

  // A dataset whose data was saved: its copies in documents become stale, and its size is counted toward storage.
  if (file.fileTypeId === "Dataset" && mergedItemData !== undefined) await afterDatasetSave(fileId, beforeItemData);

  // When resolving a document, also clear stale flags on its imports.
  if (clearImportNeedsUpdate) {
    await db.fileImport.updateMany({ where: { fileId }, data: { needsUpdate: false } });
  }

  // When quantity changes, upsert a systemCount equation component so the solver can reference it.
  if (quantity !== undefined) {
    const existing = await db.component.findFirst({
      where: { fileId, name: "systemCount", componentTypeId: 3, deletedAt: null },
      select: { id: true, order: true },
    });

    const content = JSON.stringify({
      _v2: true,
      raw: `systemCount = ${quantity ?? 0}`,
      result: quantity ?? 0,
      unit: "",
    });

    if (existing) {
      await db.component.update({
        where: { id: existing.id },
        data: { content },
      });
    } else {
      // Place it at order 0 (top of document)
      await db.component.create({
        data: {
          fileId,
          componentTypeId: 3,
          name: "systemCount",
          content,
          order: 0,
          itemid: crypto.randomUUID(),
          inEdit: 1,
        },
      });
    }
  }

  const newPartTreeId = parentId !== undefined ? await findEnclosingPartTreeId(fileId) : oldPartTreeId;
  refreshPartTreeEmbeddings([oldPartTreeId, newPartTreeId]);

  return NextResponse.json(fileToItem(file));
}

/** The team whose storage an image was counted against when it was uploaded, if any. */
function storageTeamOf(itemData: string | null): number | null {
  try {
    const id = (JSON.parse(itemData ?? "{}") as { storageTeamId?: unknown }).storageTeamId;
    return typeof id === "number" ? id : null;
  } catch {
    return null;
  }
}

// DELETE /api/file/[id] — soft delete (requires admin permission)
export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const { userId } = await getSessionUser();
  const fileId = positiveId(id);
  if (fileId === null) return badRequest("Invalid id");

  const canAdmin = await checkPermission(fileId, userId, "admin");
  if (!canAdmin) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  // Resolved before deleting — deleting the part tree root itself needs no refresh (nothing
  // left to search for), only deleting something *inside* one does.
  const enclosingPartTreeId = await findEnclosingPartTreeId(fileId);

  const file = await db.file.findUnique({
    where: { id: fileId },
    select: { fileTypeId: true, storageBytes: true, userId: true, itemData: true },
  });

  // Collect all descendants for cascade soft-deletion
  const descendantIds: number[] = [];
  let queue = [fileId];
  while (queue.length) {
    const children = await db.file.findMany({
      where: { parentId: { in: queue }, deletedAt: null },
      select: { id: true },
    });
    const childIds = children.map((c) => c.id);
    descendantIds.push(...childIds);
    queue = childIds;
  }

  const allDeletedIds = [fileId, ...descendantIds];

  // Soft-delete the target file and all descendants in one batch
  await db.file.updateMany({
    where: { id: { in: allDeletedIds } },
    data: { deletedAt: new Date() },
  });

  // Soft-deleting a file never removed its embeddings (BlockEmbedding/PartTreeEmbedding rows
  // persisted, keyed by fileId, with no cleanup path — just dead rows search already excludes
  // via its own deletedAt join, but never actually reclaimed). Delete them for real here.
  await db.blockEmbedding.deleteMany({ where: { fileId: { in: allDeletedIds } } });
  await db.partTreeEmbedding.deleteMany({ where: { fileId: { in: allDeletedIds } } });

  // Decrement storage for the root file if it's an Image or a Dataset
  if ((file?.fileTypeId === "Image" || file?.fileTypeId === "Dataset") && file.storageBytes > 0n) {
    await decrementStorageUsed(file.userId, Number(file.storageBytes), storageTeamOf(file.itemData));
  }

  // Decrement storage for any Image or Dataset descendants
  if (descendantIds.length > 0) {
    const imageDescendants = await db.file.findMany({
      where: { id: { in: descendantIds }, fileTypeId: { in: ["Image", "Dataset"] } },
      select: { userId: true, storageBytes: true, itemData: true },
    });
    for (const img of imageDescendants) {
      if (img.storageBytes > 0n) {
        await decrementStorageUsed(img.userId, Number(img.storageBytes), storageTeamOf(img.itemData));
      }
    }
  }

  if (enclosingPartTreeId !== null && enclosingPartTreeId !== fileId) {
    refreshPartTreeEmbeddings([enclosingPartTreeId]);
  }

  // The pictures of the Image files deleted here (this file, or the ones inside a folder or workspace) go from S3.
  // A document's own pictures are not touched. A failure here is logged and does not undo the deletion.
  await removeUnusedUploads(allDeletedIds).catch((err) => console.error(`[file] could not clean up images of file ${fileId}:`, err));

  return NextResponse.json({ deleted: true });
}
