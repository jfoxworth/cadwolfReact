// Addresses of uploaded images. No server imports, so pages and components may use it too.
// Uploads are private in S3 and are served through /api/image/... (see utils/imageAccess.ts).

/** The only keys that are served: what /api/upload writes. Nothing else in the bucket can be asked for. */
export const UPLOAD_KEY = /^uploads\/(\d+)\/[A-Za-z0-9_-]{10}\.(jpg|png|gif|webp)$/;

export const IMAGE_ROUTE_PREFIX = "/api/image/";

const MIME: Record<string, string> = { jpg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp" };

/** The page address that serves an uploaded image. */
export const imageUrlForKey = (key: string) => `${IMAGE_ROUTE_PREFIX}${key}`;

/** The upload key behind an image address (`/api/image/uploads/...`, with or without a host), or null
 *  if the address is not one of ours. */
export function uploadKeyFromUrl(url: string): string | null {
  const at = url.indexOf(IMAGE_ROUTE_PREFIX);
  if (at < 0) return null;
  const key = url.slice(at + IMAGE_ROUTE_PREFIX.length).split(/[?#]/)[0];
  return UPLOAD_KEY.test(key) ? key : null;
}

export function mimeForKey(key: string): string | null {
  const m = UPLOAD_KEY.exec(key);
  return m ? MIME[m[2]] : null;
}

