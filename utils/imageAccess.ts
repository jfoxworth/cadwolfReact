// Uploaded images are private in S3 and are served only through /api/image/... (app/api/image/[...path]/route.ts),
// to our own pages. This file reads them for that route and for the AI.

import { GetObjectCommand } from "@aws-sdk/client-s3";
import { s3, S3_BUCKET } from "@/utils/s3";
import { mimeForKey, uploadKeyFromUrl } from "@/utils/imageUrl";

const MAX_AI_IMAGE_BYTES = 5 * 1024 * 1024;

/** The page's images for the AI: a private upload becomes a `data:` address holding the picture (the AI
 *  company cannot fetch it); one that is missing or too large is left out; any other address is passed on. */
export async function imagesForAi(urls: string[]): Promise<string[]> {
  const out: string[] = [];
  for (const url of urls) {
    const key = uploadKeyFromUrl(url);
    if (!key) { out.push(url); continue; }
    try {
      const bytes = await readUpload(key);
      if (bytes.byteLength <= MAX_AI_IMAGE_BYTES) out.push(`data:${mimeForKey(key)};base64,${Buffer.from(bytes).toString("base64")}`);
    } catch { /* missing: leave it out */ }
  }
  return out;
}

/** The bytes of an uploaded image. */
export async function readUpload(key: string): Promise<Uint8Array> {
  const res = await s3.send(new GetObjectCommand({ Bucket: S3_BUCKET, Key: key }));
  if (!res.Body) throw new Error("Image not found");
  return res.Body.transformToByteArray();
}
