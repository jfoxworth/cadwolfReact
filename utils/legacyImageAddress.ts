// Images uploaded before uploads became private were saved into documents by their S3 address, for example
// https://cadwolf.s3.us-west-2.amazonaws.com/uploads/7/Ab3dE5gH1j.png. Those addresses are rewritten to the app's own
// (/api/image/uploads/7/Ab3dE5gH1j.png) by scripts/private-old-images.ts.
// Only keys of the shape /api/upload writes are touched; anything else in the bucket (stock/ pictures the site uses) is left alone.

import { imageUrlForKey } from "./imageUrl";

const KEY = "uploads\\/\\d+\\/[A-Za-z0-9_-]{10}\\.(?:jpg|png|gif|webp)";

/** Matches an S3 address of an upload in any of the forms AWS uses: bucket as a subdomain (with or without the region)
 *  or as the first path segment. */
export function legacyUploadAddress(bucket: string): RegExp {
  const b = bucket.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(
    `https?:\\/\\/(?:${b}\\.s3[.\\w-]*\\.amazonaws\\.com|s3[.\\w-]*\\.amazonaws\\.com\\/${b})\\/(${KEY})`,
    "g",
  );
}

/** The text with every S3 address of an upload replaced by the app's address, and how many were replaced. */
export function rewriteLegacyImageAddresses(text: string, bucket: string): { text: string; count: number } {
  let count = 0;
  const out = text.replace(legacyUploadAddress(bucket), (_m, key: string) => { count++; return imageUrlForKey(key); });
  return { text: out, count };
}

/** Any other address in the bucket that is not an upload (stock pictures, older layouts). Reported, never changed. */
export function otherBucketAddresses(text: string, bucket: string): string[] {
  const b = bucket.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const any = new RegExp(`https?:\\/\\/(?:${b}\\.s3[.\\w-]*\\.amazonaws\\.com|s3[.\\w-]*\\.amazonaws\\.com\\/${b})\\/[^\\s"'<>)\\\\]+`, "g");
  const upload = legacyUploadAddress(bucket);
  return (text.match(any) ?? []).filter((a) => !new RegExp(upload.source).test(a));
}
