import { NextRequest, NextResponse } from "next/server";
import { PutObjectCommand } from "@aws-sdk/client-s3";
import { nanoid } from "nanoid";
import { db } from "@/utils/db";
import { getSessionUser } from "@/utils/getSessionUser";
import { s3, S3_BUCKET } from "@/utils/s3";
import { imageUrlForKey } from "@/utils/imageUrl";
import { checkStorageQuota, incrementStorageUsed } from "@/utils/storage";
import { fileToItem } from "@/utils/transformers";
import { checkPermission } from "@/utils/checkPermission";
import { positiveId } from "@/utils/inputChecks";
import { tooManyRequests } from "@/utils/rateLimit";

const ALLOWED_TYPES = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"]);
const MAX_BYTES = 10 * 1024 * 1024; // 10 MB

/** True when the first bytes of the file are those of the image type it claims to be. */
function looksLikeImage(mime: string, b: Uint8Array): boolean {
  const at = (i: number, s: string) => [...s].every((c, k) => b[i + k] === c.charCodeAt(0));
  switch (mime) {
    case "image/jpeg": return b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
    case "image/png": return b[0] === 0x89 && at(1, "PNG");
    case "image/gif": return at(0, "GIF8");
    case "image/webp": return at(0, "RIFF") && at(8, "WEBP");
    default: return false;
  }
}

function extFromMime(mime: string): string {
  return { "image/jpeg": "jpg", "image/png": "png", "image/gif": "gif", "image/webp": "webp" }[mime] ?? "jpg";
}

// POST /api/upload
// multipart/form-data: file (Blob), parentId? (string → number)
export async function POST(req: NextRequest) {
  const { userId } = await getSessionUser();
  // Every upload costs storage and bandwidth: 30 a minute per person.
  const limited = tooManyRequests(`upload:${userId}`, { limit: 30, windowMs: 60 * 1000 });
  if (limited) return limited;

  let formData: FormData;
  try {
    formData = await req.formData();
  } catch {
    return NextResponse.json({ error: "Invalid form data" }, { status: 400 });
  }

  const file = formData.get("file") as File | null;
  if (!file) return NextResponse.json({ error: "No file provided" }, { status: 400 });

  if (!ALLOWED_TYPES.has(file.type)) {
    return NextResponse.json({ error: "Only JPEG, PNG, GIF, and WebP images are allowed." }, { status: 415 });
  }

  if (file.size > MAX_BYTES) {
    return NextResponse.json({ error: "File too large. Maximum size is 10 MB." }, { status: 413 });
  }

  const bytes = await file.arrayBuffer();
  if (!looksLikeImage(file.type, new Uint8Array(bytes, 0, Math.min(12, bytes.byteLength)))) {
    return NextResponse.json({ error: "That file is not a valid image." }, { status: 415 });
  }

  // Putting the image into a workspace or folder needs edit permission there.
  const rawParent = formData.get("parentId");
  if (rawParent) {
    const target = positiveId(String(rawParent));
    if (target === null) return NextResponse.json({ error: "Invalid parent" }, { status: 400 });
    if (!(await checkPermission(target, userId, "edit"))) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  // Tier + quota check
  const quota = await checkStorageQuota(userId);
  if (!quota.allowed) {
    const status = quota.reason?.includes("quota") ? 402 : 403;
    return NextResponse.json({ error: quota.reason }, { status });
  }

  // Upload to S3
  const ext = extFromMime(file.type);
  const key = `uploads/${userId}/${nanoid(10)}.${ext}`;

  await s3.send(
    new PutObjectCommand({
      Bucket: S3_BUCKET,
      Key: key,
      Body: Buffer.from(bytes),
      ContentType: file.type,
    }),
  );

  // The object is private in S3; this address serves it to whoever may see it (utils/imageAccess.ts).
  const url = imageUrlForKey(key);

  // Optionally create a File record in the workspace
  const rawParentId = formData.get("parentId");
  const parentId = rawParentId ? Number(rawParentId) : null;

  let newItem: ReturnType<typeof fileToItem> | null = null;
  if (parentId) {
    const newFile = await db.file.create({
      data: {
        fileTypeId: "Image",
        name: file.name,
        parentId,
        userId,
        storageBytes: BigInt(file.size),
        itemData: JSON.stringify({ imageSource: key, ...(quota.teamId ? { storageTeamId: quota.teamId } : {}) }),
        slug: nanoid(10),
        lft: 0,
        rgt: 0,
        order: 0,
      },
    });
    newItem = fileToItem(newFile);
  }

  // Track storage
  await incrementStorageUsed(userId, file.size, quota.teamId);

  return NextResponse.json({ url, item: newItem });
}
