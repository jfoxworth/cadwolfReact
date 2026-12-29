import { db } from "@/utils/db";
import { INCLUDED_STORAGE_BYTES } from "@/lib/billing/storageOverage";

/** What a group of users stores, in bytes, split the way storage is billed:
 *  - imageBytes: uploaded pictures (stored in S3), from the size saved on each image file.
 *  - contentBytes: documents, datasets and saved versions (stored in our database): the size of every
 *    block of their documents, the saved data of every dataset, plus every saved version snapshot. Deleted files and blocks are not counted.
 *  Our own search index (block_embeddings) is never counted. */
export interface StorageMeasure {
  imageBytes: bigint;
  contentBytes: bigint;
}

export async function measureStorage(userIds: number[]): Promise<StorageMeasure> {
  if (userIds.length === 0) return { imageBytes: BigInt(0), contentBytes: BigInt(0) };

  const [images, blocks, datasets, versions] = await Promise.all([
    db.$queryRaw<{ n: bigint | null }[]>`
      SELECT SUM(storage_bytes)::bigint AS n FROM files
      WHERE user_id = ANY(${userIds}) AND file_type_id = 'Image' AND deleted_at IS NULL`,
    db.$queryRaw<{ n: bigint | null }[]>`
      SELECT SUM(octet_length(c.content))::bigint AS n FROM components c
      JOIN files f ON f.id = c.file_id
      WHERE f.user_id = ANY(${userIds}) AND f.deleted_at IS NULL AND c.deleted_at IS NULL`,
    db.$queryRaw<{ n: bigint | null }[]>`
      SELECT SUM(octet_length(item_data))::bigint AS n FROM files
      WHERE user_id = ANY(${userIds}) AND file_type_id = 'Dataset' AND deleted_at IS NULL`,
    db.$queryRaw<{ n: bigint | null }[]>`
      SELECT SUM(octet_length(v.snapshot_data))::bigint AS n FROM file_versions v
      JOIN files f ON f.id = v.file_id
      WHERE f.user_id = ANY(${userIds}) AND f.deleted_at IS NULL`,
  ]);

  return {
    imageBytes: images[0]?.n ?? BigInt(0),
    contentBytes: (blocks[0]?.n ?? BigInt(0)) + (datasets[0]?.n ?? BigInt(0)) + (versions[0]?.n ?? BigInt(0)),
  };
}

/** Everyone whose files count toward a Business team's storage: the owner and every member. */
export async function teamPoolUserIds(teamId: number): Promise<number[]> {
  const team = await db.team.findUnique({
    where: { id: teamId },
    select: { ownerId: true, members: { select: { userId: true } } },
  });
  if (!team) return [];
  return [...new Set([team.ownerId, ...team.members.map((m) => m.userId)])];
}

/** How much a paying user's storage is using against what is included, for the "at your limit" banner.
 *  Null for an account that is not paid. Same pool rule as uploads: a Business team if they are on one,
 *  otherwise their own Pro account. */
export async function storageStatus(userId: number): Promise<{ used: bigint; included: bigint } | null> {
  const teams = await db.team.findMany({
    where: { tier: "business", OR: [{ ownerId: userId }, { members: { some: { userId } } }] },
    select: { id: true },
    orderBy: { id: "asc" },
  });
  let userIds: number[];
  let included: bigint;
  if (teams.length > 0) {
    userIds = await teamPoolUserIds(teams[0].id);
    included = INCLUDED_STORAGE_BYTES.business;
  } else {
    const user = await db.user.findUnique({ where: { id: userId }, select: { tier: true } });
    if (user?.tier !== "pro") return null;
    userIds = [userId];
    included = INCLUDED_STORAGE_BYTES.pro;
  }
  const m = await measureStorage(userIds);
  return { used: m.imageBytes + m.contentBytes, included };
}
