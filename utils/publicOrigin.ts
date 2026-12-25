import type { NextRequest } from "next/server";

/** The address the browser used to reach the app, such as https://www.engentic.tech.
 *
 *  Behind Heroku's router, Next.js builds `req.nextUrl.origin` from the port the app itself listens on
 *  (https://localhost:45498), not from the address the visitor typed. An OAuth redirect address built from that
 *  never matches the one registered with the provider, and the provider refuses the sign-in. The router passes the
 *  real host in the Host header (and the scheme in X-Forwarded-Proto), so those are read first. */
export function publicOrigin(req: NextRequest): string {
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  if (!host) return req.nextUrl.origin;
  const forwardedProto = req.headers.get("x-forwarded-proto")?.split(",")[0].trim();
  const local = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host);
  const proto = forwardedProto ?? (local ? "http" : "https");
  return `${proto}://${host}`;
}
