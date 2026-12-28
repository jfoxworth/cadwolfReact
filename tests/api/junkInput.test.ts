// SEC-13: every API route, called by a signed-in person with ids and bodies that make no sense (letters, negatives,
// fractions, huge numbers, broken JSON, wrong types), must answer with a normal error (4xx) or succeed, and never
// with a server error (5xx) or by crashing. A new route cannot be added without being covered here.
import { describe, it, expect } from "vitest";
import { makeUser, makeFile } from "../helpers/factories";
import { actAs } from "../helpers/session";
import { req, run } from "../helpers/call";
import { resetRateLimits } from "@/utils/rateLimit";

const modules = import.meta.glob("/app/api/**/route.ts") as Record<string, () => Promise<Record<string, unknown>>>;
const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;
const rel = (p: string) => p.replace("/app/api/", "").replace("/route.ts", "");

/** Not swept here, and why. */
const SKIPPED: Record<string, string> = {
  "chat": "calls an AI model (covered with fake models in chatRoute.test.ts)",
  "part-tree/build": "calls AI models",
  "part-tree/generate-document": "calls AI models",
  "webhook": "needs a signed Stripe event (covered in billing.test.ts)",
};
/** Talk to Onshape / Fusion / the sign-in providers over the network: no fake exists for them yet. */
const OUTSIDE_WORLD = /^(onshape|fusion|auth\/(onshape|fusion|google|facebook)|cad-connection\/\[id\]\/push|file\/\[id\]\/refresh-cad-properties)/;

const SQL = "'; DROP TABLE users; -- ' OR '1'='1";
const JUNK_ID = ["abc", "-1", "1.5", "99999999999999999999", "1 OR 1=1", "1; DROP TABLE users", "' OR '1'='1", "../../etc/passwd"];
const JUNK_BODY: { label: string; init: { json?: unknown; text?: string } }[] = [
  { label: "broken json", init: { text: "{not json" } },
  { label: "null", init: { json: null } },
  { label: "array", init: { json: [] } },
  { label: "text", init: { json: "text" } },
  { label: "NUL characters", init: { json: { name: "a\u0000b", description: "a\u0000b", content: "a\u0000b", body: "a\u0000b", email: "a\u0000b@x.com", password: "a\u0000b", token: "a\u0000b", slug: "a\u0000b", title: "a\u0000b", bio: "a\u0000b" } } },
  { label: "SQL text", init: { json: { name: SQL, description: SQL, content: SQL, body: SQL, email: `${SQL}@x.com`, password: SQL, token: SQL, slug: SQL, title: SQL, bio: SQL, username: SQL, role: SQL, level: SQL, direction: SQL } } },
  { label: "wrong types", init: { json: { id: "abc", fileId: -1, parentId: 1.5, name: 5, content: 5, order: "x", componentTypeId: "x", role: 7, email: 7, level: 7, direction: 7, token: 7, password: 7 } } },
];
const JUNK_QUERY = `?q=${encodeURIComponent(SQL)}&slug=${encodeURIComponent(SQL)}&id=abc&fileId=abc&parentId=1.5&datasetId=-1&sourceFileId=1.5&teamId=abc&limit=abc&offset=-5&path=abc`;

const JUNK_QUERY_NUL = "?q=%00&slug=%00&path=%00&id=%00&name=%00";

const routes = Object.keys(modules).sort().filter((f) => !(rel(f) in SKIPPED) && !OUTSIDE_WORLD.test(rel(f)));
const cases = routes.flatMap((file) => METHODS.map((m) => [rel(file), m, file] as const));

describe("junk input: no route answers with a server error", () => {
  it("SEC-13a the skipped routes are named and the list has not grown without a reason", () => {
    expect(Object.keys(SKIPPED).sort()).toEqual(["chat", "part-tree/build", "part-tree/generate-document", "webhook"]);
  });

  it.each(cases)("SEC-13 %s %s", async (name, method, file) => {
    const mod = await modules[file]();
    const handler = mod[method] as ((r: Request, c: unknown) => Promise<Response>) | undefined;
    if (!handler) return;

    const user = await makeUser({ tier: "pro" });
    await makeFile(user);
    await actAs(user);

    // A [...name] segment is given to the route as a list, a [name] segment as text.
    const params = (value: string) => Promise.resolve(Object.fromEntries((name.match(/\[[^\]]+\]/g) ?? []).map((p) => [p.replace(/\[\.{0,3}|\]/g, ""), p.startsWith("[...") ? [value] : value])));
    const url = (value: string) => `/api/${name.replace(/\[\.{0,3}[^\]]+\]/g, value)}`;
    const failures: string[] = [];
    const attempt = async (label: string, request: Request, value: string) => {
      resetRateLimits(); // sign-in style routes allow a few tries, and a "too many attempts" answer would hide a crash
      const r = await run(() => handler(request, { params: params(value) }) as Promise<Response>);
      if (r.status >= 500) failures.push(`${label} -> ${r.status}${r.threw ? ` (${r.threw.slice(0, 120)})` : ""}`);
    };

    const hasBody = method !== "GET" && method !== "DELETE";
    for (const id of JUNK_ID) await attempt(`id "${id}"`, req(url(id), { method, ...(hasBody ? { json: {} } : {}) }), id);
    await attempt("junk query", req(url("1") + JUNK_QUERY, { method, ...(hasBody ? { json: {} } : {}) }), "1");
    await attempt("NUL in query", req(url("1") + JUNK_QUERY_NUL, { method, ...(hasBody ? { json: {} } : {}) }), "1");
    if (hasBody) for (const b of JUNK_BODY) await attempt(`body: ${b.label}`, req(url("1"), { method, ...b.init }), "1");

    if (process.env.JUNK_REPORT && failures.length) (await import("fs")).appendFileSync(process.env.JUNK_REPORT, JSON.stringify({ route: `${name} ${method}`, failures }) + "\n");
    expect(failures).toEqual([]);
  }, 120_000);
});
