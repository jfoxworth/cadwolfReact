import { nanoid } from "nanoid";
import type { Prisma } from "@prisma/client";
import { db } from "@/utils/db";
import { VERSION_FILE_TYPE, itemDataForVersion, markCurrent, remapComponentId } from "@/utils/documentVersionRules";

// Versions of a document.
//
// Each version is its own document. The document the user works in (the live document, always the highest
// version number) keeps its ID, address, folder, permissions and everything that links to it. Making the next
// version stores the previous state as a new file of type "DocumentVersion" that is a child of the live
// document, so it inherits the live document's view permissions and is deleted with it. A version can never be
// edited: utils/checkPermission.ts refuses every level above "view" for this file type.
//
// The table document_versions ties the versions together: one row per version, with the version number, the
// document ID of that version, and a series ID that every version of the same document shares.

export { VERSION_FILE_TYPE, COPIED_TABLES, NOT_COPIED_TABLES, itemDataForVersion, markCurrent } from "@/utils/documentVersionRules";

/** Same rule as the checkout route: a lock this old no longer counts. */
const LOCK_TIMEOUT_MS = 24 * 60 * 60 * 1000;

// ── Reading a series ───────────────────────────────────────────────────────────

export interface VersionEntry {
  versionNumber: number;
  fileId: number;
  slug: string;
  createdAt: string | null;
  createdByName: string | null;
  isCurrent: boolean;
}

/** All versions of the document that fileId belongs to (as the live document or as a stored version).
 *  A document with no versions yet gives a list of just itself. */
export async function getSeries(fileId: number): Promise<{
  seriesId: string | null;
  thisVersion: number;
  currentFileId: number;
  currentSlug: string;
  versions: VersionEntry[];
} | null> {
  const file = await db.file.findUnique({
    where: { id: fileId },
    select: { id: true, slug: true, version: true, createdAt: true },
  });
  if (!file) return null;

  const mine = await db.documentVersion.findUnique({ where: { fileId } });
  if (!mine) {
    const n = file.version ?? 1;
    return {
      seriesId: null,
      thisVersion: n,
      currentFileId: file.id,
      currentSlug: file.slug,
      versions: [{ versionNumber: n, fileId: file.id, slug: file.slug, createdAt: file.createdAt?.toISOString() ?? null, createdByName: null, isCurrent: true }],
    };
  }

  const rows = await db.documentVersion.findMany({
    where: { seriesId: mine.seriesId },
    include: { file: { select: { slug: true } } },
  });
  const users = await db.user.findMany({
    where: { id: { in: [...new Set(rows.map((r) => r.createdBy))] } },
    select: { id: true, name: true },
  });
  const names = new Map(users.map((u) => [u.id, u.name]));

  const versions: VersionEntry[] = markCurrent(rows.map((r) => ({
    versionNumber: r.versionNumber,
    fileId: r.fileId,
    slug: r.file.slug,
    createdAt: r.createdAt.toISOString(),
    createdByName: names.get(r.createdBy) ?? null,
  })));
  const current = versions[0];
  return { seriesId: mine.seriesId, thisVersion: mine.versionNumber, currentFileId: current.fileId, currentSlug: current.slug, versions };
}

// ── Copying a document ─────────────────────────────────────────────────────────

/** Copies everything that belongs to a document (its blocks, bibliography, imports from other documents,
 *  dataset inputs, CAD connections and comments) from one file to another. The two files must already exist. */
export async function copyDocumentContents(tx: Prisma.TransactionClient, fromFileId: number, toFileId: number): Promise<void> {
  // Blocks. Only the ones the page shows (not deleted, in the editing state), with new item ids.
  const components = await tx.component.findMany({
    where: { fileId: fromFileId, inEdit: 1, deletedAt: null },
    orderBy: { order: "asc" },
  });
  const newItemIds = components.map(() => crypto.randomUUID());
  if (components.length > 0) {
    await tx.component.createMany({
      data: components.map((c, i) => ({
        itemid: newItemIds[i],
        name: c.name,
        fileId: toFileId,
        componentTypeId: c.componentTypeId,
        content: c.content,
        dependentId: c.dependentId,
        dependentFile: c.dependentFile,
        order: c.order,
        inEdit: c.inEdit,
        version: c.version,
        isRequirement: c.isRequirement,
        createdAt: new Date(),
        updatedAt: new Date(),
      })),
    });
  }

  // Which new block stands for which original block, so comments can follow their blocks.
  const idMap = new Map<number, number>();
  if (components.length > 0) {
    const created = await tx.component.findMany({ where: { fileId: toFileId, itemid: { in: newItemIds } }, select: { id: true, itemid: true } });
    const byItemId = new Map(created.map((c) => [c.itemid, c.id]));
    components.forEach((c, i) => {
      const newId = byItemId.get(newItemIds[i]);
      if (newId !== undefined) idMap.set(c.id, newId);
    });
  }

  const bibliography = await tx.bibliography.findMany({ where: { fileId: fromFileId }, orderBy: { order: "asc" } });
  if (bibliography.length > 0) {
    await tx.bibliography.createMany({
      data: bibliography.map((b) => ({
        fileId: toFileId, authors: b.authors, title: b.title, year: b.year, source: b.source,
        url: b.url, doi: b.doi, note: b.note, order: b.order,
      })),
    });
  }

  const fileImports = await tx.fileImport.findMany({ where: { fileId: fromFileId }, orderBy: { order: "asc" } });
  if (fileImports.length > 0) {
    await tx.fileImport.createMany({
      data: fileImports.map((i) => ({
        fileId: toFileId, sourceFileId: i.sourceFileId, sourceFileName: i.sourceFileName,
        sourceVariableName: i.sourceVariableName, localAlias: i.localAlias, value: i.value, units: i.units,
        needsUpdate: false, order: i.order,
      })),
    });
  }

  const datasetImports = await tx.datasetImport.findMany({ where: { fileId: fromFileId }, orderBy: { order: "asc" } });
  if (datasetImports.length > 0) {
    await tx.datasetImport.createMany({
      data: datasetImports.map((d) => ({
        fileId: toFileId, datasetId: d.datasetId, datasetName: d.datasetName, localAlias: d.localAlias,
        cachedValues: d.cachedValues, datapointCount: d.datapointCount, matrixSize: d.matrixSize,
        needsUpdate: false, order: d.order,
      })),
    });
  }

  // Comments, with each one pointing at the copy of its block. Top-level comments first so replies can
  // point at the new copy of the comment they answer.
  const comments = await tx.documentComment.findMany({ where: { fileId: fromFileId, deletedAt: null }, orderBy: { id: "asc" } });
  const commentMap = new Map<number, number>();
  for (const c of comments.filter((x) => x.parentId === null)) {
    const made = await tx.documentComment.create({
      data: {
        fileId: toFileId, componentId: remapComponentId(c.componentId, idMap), parentId: null, authorId: c.authorId,
        body: c.body, createdAt: c.createdAt, editedAt: c.editedAt, resolvedAt: c.resolvedAt, resolvedBy: c.resolvedBy,
      },
    });
    commentMap.set(c.id, made.id);
  }
  for (const c of comments.filter((x) => x.parentId !== null)) {
    const parent = commentMap.get(c.parentId!);
    if (parent === undefined) continue; // its parent was deleted
    await tx.documentComment.create({
      data: {
        fileId: toFileId, componentId: remapComponentId(c.componentId, idMap), parentId: parent, authorId: c.authorId,
        body: c.body, createdAt: c.createdAt, editedAt: c.editedAt,
      },
    });
  }

  // CAD connections are keyed by the document ID written as text.
  const connections = await tx.cadConnection.findMany({ where: { documentId: String(fromFileId), deletedAt: null } });
  if (connections.length > 0) {
    await tx.cadConnection.createMany({
      data: connections.map((c) => ({
        documentId: String(toFileId), cadId: c.cadId, cadType: c.cadType, info: c.info,
        createdAt: new Date(), updatedAt: new Date(),
      })),
    });
  }
}

// ── Making the next version ────────────────────────────────────────────────────

export class VersionError extends Error {
  constructor(public code: "not-found" | "not-document" | "is-version" | "checked-out", message: string) {
    super(message);
  }
}

/** Stores the live document's current state as a locked version and moves the live document to the next
 *  number. Everything happens in one transaction. Returns the new current number and the stored version. */
export async function createNextVersion(liveFileId: number, userId: number): Promise<{
  currentVersion: number;
  storedVersion: number;
  storedFileId: number;
  storedSlug: string;
  seriesId: string;
}> {
  return db.$transaction(async (tx) => {
    const live = await tx.file.findUnique({
      where: { id: liveFileId },
      select: { id: true, fileTypeId: true, name: true, userId: true, teamId: true, itemData: true, version: true, lockedBy: true, lockedAt: true },
    });
    if (!live) throw new VersionError("not-found", "Document not found.");
    if (live.fileTypeId === VERSION_FILE_TYPE) throw new VersionError("is-version", "Only the current version can get a next version.");
    if (live.fileTypeId !== "Document") throw new VersionError("not-document", "Only documents have versions.");

    // Someone else's unsaved work would be missing from the copy.
    if (live.lockedBy !== null && live.lockedBy !== userId) {
      const stale = live.lockedAt && Date.now() - live.lockedAt.getTime() > LOCK_TIMEOUT_MS;
      if (!stale) {
        const who = await tx.user.findUnique({ where: { id: live.lockedBy }, select: { name: true } });
        throw new VersionError("checked-out", `This document is checked out by ${who?.name ?? "another user"}. A new version can be made once they check it in.`);
      }
    }

    const existing = await tx.documentVersion.findUnique({ where: { fileId: liveFileId } });
    const seriesId = existing?.seriesId ?? nanoid(12);
    const storedNumber = existing?.versionNumber ?? live.version ?? 1;
    const newCurrent = storedNumber + 1;

    const now = new Date();
    const stored = await tx.file.create({
      data: {
        fileTypeId: VERSION_FILE_TYPE,
        name: live.name,
        parentId: liveFileId,
        userId: live.userId,
        teamId: live.teamId,
        order: 0,
        slug: nanoid(10),
        itemData: itemDataForVersion(live.itemData),
        version: storedNumber,
        lft: 0,
        rgt: 0,
        createdAt: now,
        updatedAt: now,
      },
    });
    await copyDocumentContents(tx, liveFileId, stored.id);

    // The live document's row moves up first, so the stored version can take the number it leaves.
    if (existing) {
      await tx.documentVersion.update({ where: { id: existing.id }, data: { versionNumber: newCurrent } });
    } else {
      await tx.documentVersion.create({ data: { seriesId, fileId: liveFileId, versionNumber: newCurrent, createdBy: userId } });
    }
    await tx.documentVersion.create({ data: { seriesId, fileId: stored.id, versionNumber: storedNumber, createdBy: userId } });
    await tx.file.update({ where: { id: liveFileId }, data: { version: newCurrent } });

    return { currentVersion: newCurrent, storedVersion: storedNumber, storedFileId: stored.id, storedSlug: stored.slug, seriesId };
  });
}
