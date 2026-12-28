import { NextRequest, NextResponse } from "next/server";

// Auth is handled per-page using getSessionUser().
// Content routes (/workspace, /document, /dataset, /part-tree) allow public
// access when viewPerm = "everyone"; the page redirects to /login only when
// the content is restricted and the visitor is not authenticated.
//
// The one thing done here, for every API call: a request that announces a body larger than the limit is refused
// (413) before any route reads it. An upload may be a little larger than other requests (a 10 MB picture plus its form).
const MAX_API_BODY_BYTES = 10 * 1024 * 1024;
const MAX_UPLOAD_BODY_BYTES = 11 * 1024 * 1024;

export function middleware(req: NextRequest) {
  const announced = Number(req.headers.get("content-length") ?? 0);
  const limit = req.nextUrl.pathname === "/api/upload" ? MAX_UPLOAD_BODY_BYTES : MAX_API_BODY_BYTES;
  if (announced > limit) {
    return NextResponse.json({ error: "Request too large" }, { status: 413 });
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/api/:path*"],
};
