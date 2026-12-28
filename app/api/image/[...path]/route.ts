import { NextRequest, NextResponse } from "next/server";
import { readUpload } from "@/utils/imageAccess";
import { mimeForKey } from "@/utils/imageUrl";
import { publicOrigin } from "@/utils/publicOrigin";

/** True when the request comes from one of our own pages (an <img> in a document, workspace and so on).
 *  Browsers say so themselves: `Sec-Fetch-Site: same-origin`. An address typed into the bar says `none`, and
 *  a page on another website says `cross-site`. Older browsers that do not send it are judged by Referer. */
function fromOurPages(req: NextRequest): boolean {
  const site = req.headers.get("sec-fetch-site");
  if (site) return site === "same-origin";
  const referer = req.headers.get("referer");
  if (!referer) return false;
  try { return new URL(referer).origin === publicOrigin(req); } catch { return false; }
}

// GET /api/image/uploads/<userId>/<id>.<ext>
// Uploaded images are private in S3, so the only way to see one is through this route. It serves the image to
// our own pages (whoever can open the document sees its images, a public document works signed out) and
// to nothing else: a link opened on its own, or used from another website, gets 404.
export async function GET(req: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params;
  const key = path.join("/");
  const mime = mimeForKey(key);
  const notFound = () => NextResponse.json({ error: "Not found" }, { status: 404 });
  if (!mime || !fromOurPages(req)) return notFound();

  let bytes: Uint8Array;
  try {
    bytes = await readUpload(key);
  } catch {
    return notFound();
  }
  return new NextResponse(Buffer.from(bytes), {
    headers: {
      "Content-Type": mime,
      "Cache-Control": "private, max-age=300",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
    },
  });
}
