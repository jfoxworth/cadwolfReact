import { db } from "@/utils/db";
import { checkStorageQuota, incrementStorageUsed, decrementStorageUsed } from "@/utils/storage";
import { VERSION_FILE_TYPE } from "@/utils/documentVersionRules";

/** Keys of itemData that are not the dataset's own data: who may access it, and which storage pool it is counted in. */
const NOT_DATA = new Set(["viewPerm", "commentPerm", "editPerm", "adminPerm", "storageTeamId"]);

/** JSON text with keys in a fixed order, so two saves of the same data compare equal. */
function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") {
    const o = value as Record<string, unknown>;
    return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${stable(o[k])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function dataOf(itemData: string | null | undefined): string {
  try {
    const parsed = JSON.parse(itemData ?? "{}") as Record<string, unknown>;
    return stable(Object.fromEntries(Object.entries(parsed).filter(([k]) => !NOT_DATA.has(k))));
  } catch {
    return String(itemData ?? "");
  }
}

/**
 * Called after a dataset's data was saved. Does two things:
 *  - if the data changed, marks every live document's copy of it as stale (locked versions keep their values);
 *  - counts the data's size toward storage: for the person who made the dataset (as pictures count for who uploaded them), in the team pool if they are on a Business
 *    team (the pool is remembered on the file, as it is for pictures), otherwise their own.
 */
export async function afterDatasetSave(fileId: number, beforeItemData: string | null): Promise<void> {
  const file = await db.file.findUnique({
    where: { id: fileId },
    select: { id: true, userId: true, itemData: true, storageBytes: true, fileTypeId: true },
  });
  if (!file || file.fileTypeId !== "Dataset") return;

  if (dataOf(beforeItemData) !== dataOf(file.itemData)) {
    await db.datasetImport.updateMany({
      where: { datasetId: file.id, file: { fileTypeId: { not: VERSION_FILE_TYPE }, deletedAt: null } },
      data: { needsUpdate: true },
    });
  }

  const newBytes = BigInt(Buffer.byteLength(file.itemData ?? "", "utf8"));
  const delta = newBytes - file.storageBytes;
  if (delta === 0n) return;

  let data: Record<string, unknown> = {};
  try { data = JSON.parse(file.itemData ?? "{}"); } catch { /* ignore */ }
  // Once counted, the bytes stay in the pool they went into; a first count picks the pool now.
  const teamId = file.storageBytes > 0n && typeof data.storageTeamId === "number"
    ? data.storageTeamId
    : (await checkStorageQuota(file.userId)).teamId ?? null;

  if (delta > 0n) await incrementStorageUsed(file.userId, Number(delta), teamId);
  else await decrementStorageUsed(file.userId, Number(-delta), teamId);

  if (teamId) data.storageTeamId = teamId; else delete data.storageTeamId;
  await db.file.update({ where: { id: file.id }, data: { storageBytes: newBytes, itemData: JSON.stringify(data) } });
}
