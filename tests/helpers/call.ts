// Calls a route handler the way Next would, and gives back a plain { status, body } to assert on.
import { NextRequest } from "next/server";

export interface Result { status: number; body: any; threw?: string; headers: Headers }

export function req(path: string, init: { method?: string; json?: unknown; headers?: Record<string, string>; text?: string } = {}) {
  const url = path.startsWith("http") ? path : `http://localhost:3000${path}`;
  const headers = new Headers(init.headers);
  let body: string | undefined = init.text;
  if (init.json !== undefined) { body = JSON.stringify(init.json); headers.set("content-type", "application/json"); }
  return new NextRequest(url, { method: init.method ?? (body !== undefined ? "POST" : "GET"), headers, body });
}

/** Run a handler. If it throws, that is reported in `threw`, with status 500, as the real server would answer; a signed-out stop (`unauthorized()`) answers 401. */
export async function run(fn: () => Promise<Response>): Promise<Result> {
  try {
    const res = await fn();
    const text = await res.text();
    let body: any = text;
    try { body = JSON.parse(text); } catch { /* not json */ }
    return { status: res.status, body, headers: res.headers };
  } catch (err) {
    // `unauthorized()` stops a request with this marker; Next turns it into a 401 answer.
    if ((err as { digest?: string })?.digest === "NEXT_HTTP_ERROR_FALLBACK;401") return { status: 401, body: null, headers: new Headers() };
    return { status: 500, body: null, threw: err instanceof Error ? err.message : String(err), headers: new Headers() };
  }
}

/** Route context for dynamic routes: ctx({ id: 5 }) */
export const ctx = (params: Record<string, string | number>) => ({ params: Promise.resolve(Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)]))) });

/** True when the route refused the request: 401/403/404, as a signed-out call now answers 401 (AUTH-68). */
export const refused = (r: Result) => [401, 403, 404].includes(r.status) ;
