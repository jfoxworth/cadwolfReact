import type { SolveResult } from "../types";
import type { SolveDocumentMessage } from "../worker/worker-types";
import { finishDocument, type PyBlockResult } from "./display";

// The page's side of the local Python helper (pysolver/engentic_solver/server.py).
//
// The helper listens on 127.0.0.1. The page asks it who it is (GET /hello), which gives a token to a page of an
// allowed site, and sends the same SOLVE_DOCUMENT message the browser's worker gets (POST /solve). The user does
// nothing but start the helper once and choose "Python on Your Computer" in the document's properties.

export const HELPER_PORT = 8765;
export const HELPER_URL = `http://127.0.0.1:${HELPER_PORT}`;

export interface Helper {
  url: string;
  token: string;
  version: string;
}

export type PythonAnswer =
  | { kind: "results"; results: SolveResult[] }
  | { kind: "browser"; reason: string };   // solve it in the browser, and why

/** Looks for the helper. Returns null if it is not running or does not answer in time. */
export async function findHelper(url = HELPER_URL, timeoutMs = 1500, fetchFn: typeof fetch = fetch): Promise<Helper | null> {
  try {
    // The page path is sent only so the helper can show the user which page connected.
    const page = typeof window === "undefined" ? "" : window.location.pathname;
    const res = await fetchFn(`${url}/hello?page=${encodeURIComponent(page)}`, { signal: AbortSignal.timeout(timeoutMs), cache: "no-store" });
    if (!res.ok) return null;
    const body = (await res.json()) as { name?: string; token?: string; version?: string };
    if (body.name !== "engentic-solver" || !body.token) return null;
    return { url, token: body.token, version: body.version ?? "" };
  } catch {
    return null;
  }
}

/** Sends a SOLVE_DOCUMENT message to the helper. Anything that goes wrong, or that the helper cannot do yet,
 *  comes back as `browser` with the reason, so the page can solve it with its own solver instead. */
export async function solveWithHelper(
  helper: Helper,
  msg: SolveDocumentMessage,
  session: string,
  fetchFn: typeof fetch = fetch,
): Promise<PythonAnswer> {
  let body: { type?: string; results?: PyBlockResult[]; unsupported?: string | boolean; message?: string };
  try {
    const res = await fetchFn(`${helper.url}/solve`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Engentic-Token": helper.token },
      body: JSON.stringify({ ...msg, session, datasets: undefined }),
    });
    if (!res.ok) return { kind: "browser", reason: `The helper refused the request (${res.status}).` };
    body = await res.json();
  } catch {
    return { kind: "browser", reason: "The helper stopped answering." };
  }
  if (body.type === "ERROR") return { kind: "browser", reason: body.message ?? "The helper reported an error." };
  if (body.unsupported) return { kind: "browser", reason: typeof body.unsupported === "string" ? body.unsupported : "Not done by the Python solver yet." };
  const results = await finishDocument(msg.blocks, body.results ?? [], msg.resolvedMap, msg.energyUnit);
  return { kind: "results", results };
}
