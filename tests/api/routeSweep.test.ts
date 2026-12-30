// ROUTE-90 / PERM-60 / SEC-01: every API route, called with no login, must refuse (or be on the short
// list of routes that are public on purpose). A new route cannot be added without showing up here.
import { describe, it, expect } from "vitest";
import { actAsAnon } from "../helpers/session";
import { req, run } from "../helpers/call";
import { readFileSync, readdirSync, statSync } from "fs";
import path from "path";

const modules = import.meta.glob("/app/api/**/route.ts") as Record<string, () => Promise<Record<string, unknown>>>;
const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;

/** Public on purpose: sign-in and sign-up flows, the payment webhook (checked by signature), looking up an invite link, and images (opened signed out only when a public file holds them; see images.test.ts). */
const PUBLIC = new Set([
  "auth/login", "auth/register", "auth/logout", "auth/me", "auth/forgot-password", "auth/reset-password",
  "auth/verify-email", "auth/confirm-email-change", "auth/username-check",
  "auth/google", "auth/google/callback", "auth/facebook", "auth/facebook/callback",
  "webhook", "invites/[token]", "image/[...path]",
  // Public files work signed out, so these check permission themselves and answer for public files (see SEC-20, 21 and file tests).
  "breadcrumb", "file/[id]/series", "cad-connection", "file-import/batch", "cad-connection/batch",
  // Only start the provider's sign-in (a redirect) or finish it with a code the provider issued.
  "auth/onshape", "auth/onshape/callback", "auth/fusion", "auth/fusion/callback",
]);

/** Use the caller's own CAD login, so signed out they fail with an error. Checked to refuse, not to answer with data. */
const CAD_OWN_LOGIN = /^(onshape|fusion)\//;

const rel = (p: string) => p.replace("/app/api/", "").replace("/route.ts", "");
const routes = Object.keys(modules).sort();

describe("route list", () => {
  it("ROUTE-90 every API route is named in TEST_PLAN.md (a new route needs a test line)", () => {
    const plan = readFileSync(path.resolve(__dirname, "../../TEST_PLAN.md"), "utf8");
    const missing = routes.map(rel).filter((r) => {
      const shortName = r.replace(/\/\[[^\]]+\]/g, "").replace(/\[[^\]]+\]\/?/g, "");
      return !plan.includes(r) && !plan.includes("`" + shortName + "`") && !plan.includes(shortName.split("/")[0] + "/*") && !plan.includes("`" + shortName.split("/")[0] + "`");
    });
    expect(missing).toEqual([]);
  });
});

const root = path.resolve(__dirname, "../..");
const walk = (dir: string): string[] => readdirSync(dir).flatMap((f) => {
  const p = path.join(dir, f);
  return statSync(p).isDirectory() ? walk(p) : [p];
});

describe("coverage guards (ROUTE-91)", () => {
  it("ROUTE-91 every API route is called by at least one test file of its own, not only by this sweep", () => {
    const tests = walk(__dirname).filter((f) => f.endsWith(".test.ts") && !f.endsWith("routeSweep.test.ts")).map((f) => readFileSync(f, "utf8")).join("\n");
    const untested = routes.map(rel).filter((r) => !tests.includes(`app/api/${r}/route`));
    expect(untested).toEqual([]);
  });

  it("ROUTE-91b every page (page.tsx) is named in TEST_PLAN.md, so a new page needs a test line", () => {
    const plan = readFileSync(path.resolve(root, "TEST_PLAN.md"), "utf8");
    const pages = walk(path.join(root, "app")).filter((f) => f.endsWith("/page.tsx")).map((f) => {
      const p = path.relative(path.join(root, "app"), path.dirname(f)).replace(/\(app\)\/?/g, "").replace(/\/?\[\.\.\.slug\]/, "");
      return "/" + p;
    });
    expect(pages.filter((p) => !plan.includes("`" + p + "`") && !plan.includes(p + "`") && !plan.includes(p + ",") && !plan.includes(p + " ") && !plan.includes(p + "/"))).toEqual([]);
  });

  it("ROUTE-91c every database table (Prisma model) is named in TEST_PLAN.md, so a new table needs a test line", () => {
    const plan = readFileSync(path.resolve(root, "TEST_PLAN.md"), "utf8");
    const models = [...readFileSync(path.resolve(root, "prisma/schema.prisma"), "utf8").matchAll(/^model (\w+)/gm)].map((m) => m[1]);
    expect(models.filter((m) => !plan.includes("`" + m + "`"))).toEqual([]);
  });
});

describe("no login: every route refuses", () => {
  const cases = routes.flatMap((file) => METHODS.map((m) => [rel(file), m, file] as const));
  it.each(cases)("SEC-01 %s %s", async (name, method, file) => {
    const mod = await modules[file]();
    const handler = mod[method] as ((r: Request, c: unknown) => Promise<Response>) | undefined;
    if (!handler) return; // the route does not offer this method
    if (PUBLIC.has(name)) return;
    await actAsAnon();
    const params = Promise.resolve(Object.fromEntries((name.match(/\[([^\]]+)\]/g) ?? []).map((p) => [p.slice(1, -1), "1"])));
    const request = req(`/api/${name.replace(/\[[^\]]+\]/g, "1")}`, { method, ...(method === "GET" || method === "DELETE" ? {} : { json: {} }) });
    const result = await run(() => handler(request, { params }) as Promise<Response>);
    const refused = result.status === 401 || (CAD_OWN_LOGIN.test(name) && result.status >= 400);
    expect({ route: name, method, status: result.status, threw: result.threw }).toMatchObject({ status: refused ? result.status : 401 });
  });
});
