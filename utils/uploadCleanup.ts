// Removing uploaded images from S3 when their Image files are deleted.
//
// Only Image files (the pictures in a workspace, recorded in itemData.imageSource) are handled. Deleting an Image
// file removes its picture from S3, and so does deleting a folder or workspace with Image files in it. Deleting a
// document never touches S3: a picture shown in a document block stays where it is.
import { DeleteObjectsCommand } from "@aws-sdk/client-s3";
import { db } from "@/utils/db";
import { s3, S3_BUCKET } from "@/utils/s3";
import { UPLOAD_KEY } from "@/utils/imageUrl";

/** The S3 keys of the Image files among these files. Read before the files are deleted. */
export async function uploadKeysIn(fileIds: number[]): Promise<string[]> {
  if (fileIds.length === 0) return [];
  const keys = new Set<string>();
  for (const f of await db.file.findMany({ where: { id: { in: fileIds }, fileTypeId: "Image" }, select: { itemData: true } })) {
    let key: unknown;
    try { key = JSON.parse(f.itemData ?? "{}").imageSource; } catch { continue; }
    if (typeof key === "string" && UPLOAD_KEY.test(key)) keys.add(key);
  }
  return [...keys];
}

/** Of these keys, the ones no other live Image file (outside `leavingFileIds`) also names. Two Image files can
 *  name the same picture, and the one that stays must keep working. */
export async function unusedUploadKeys(keys: string[], leavingFileIds: number[]): Promise<string[]> {
  if (keys.length === 0) return [];
  const others = await db.file.findMany({
    where: { id: { notIn: leavingFileIds }, deletedAt: null, fileTypeId: "Image", OR: keys.map((k) => ({ itemData: { contains: k } })) },
    select: { itemData: true },
  });
  return keys.filter((k) => !others.some((f) => f.itemData?.includes(k)));
}

/** Removes the pictures from S3. A failure is logged and never undoes the deletion that called this. */
export async function deleteUploads(keys: string[]): Promise<void> {
  for (let i = 0; i < keys.length; i += 1000) {
    const batch = keys.slice(i, i + 1000);
    try {
      const res = await s3.send(new DeleteObjectsCommand({ Bucket: S3_BUCKET, Delete: { Objects: batch.map((Key) => ({ Key })), Quiet: true } }));
      if (res?.Errors?.length) console.error(`[uploadCleanup] S3 would not delete ${res.Errors.length} image(s), first: ${res.Errors[0].Key} ${res.Errors[0].Code}`);
    } catch (err) {
      console.error(`[uploadCleanup] could not delete ${batch.length} image(s) from S3:`, err);
    }
  }
}

/** For a deletion: the pictures of the Image files among these files are removed from S3. */
export async function removeUnusedUploads(leavingFileIds: number[], onlyUnderUser?: number): Promise<void> {
  let keys = await uploadKeysIn(leavingFileIds);
  if (onlyUnderUser !== undefined) keys = keys.filter((k) => k.startsWith(`uploads/${onlyUnderUser}/`));
  await deleteUploads(await unusedUploadKeys(keys, leavingFileIds));
}
