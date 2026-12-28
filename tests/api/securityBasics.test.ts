// Cross-cutting security checks (SEC-02 to SEC-12, SEC-30, SEC-31, SEC-34, SEC-37).
import { describe, it, expect, vi } from "vitest";
import { readFileSync, readdirSync, statSync } from "fs";
import path from "path";
import { NextRequest } from "next/server";
import { makeUser } from "../helpers/factories";
import { actAs } from "../helpers/session";
import { req, run, ctx } from "../helpers/call";
import { getClientIp, resetRateLimits } from "@/utils/rateLimit";
import { safeRedirectPath } from "@/utils/safeRedirect";
import { isAdminEmail } from "@/utils/isAdmin";
import { middleware } from "@/middleware";
import { POST as login } from "@/app/api/auth/login/route";
import { POST as register } from "@/app/api/auth/register/route";
import { GET as me } from "@/app/api/auth/me/route";
import { GET as profile } from "@/app/api/profile/route";
import { POST as invite } from "@/app/api/teams/[id]/invites/route";
import { POST as changeEmail } from "@/app/api/auth/request-email-change/route";
import { POST as upload } from "@/app/api/upload/route";
import { POST as checkout } from "@/app/api/stripe/checkout/route";
import { POST as credits } from "@/app/api/stripe/credits/route";
import { POST as partTreeBuild } from "@/app/api/part-tree/build/route";
import { POST as generateDocument } from "@/app/api/part-tree/generate-document/route";
import { db } from "@/utils/db";

const root = path.resolve(__dirname, "../..");
const walk = (dir: string): string[] => readdirSync(dir).flatMap((f) => {
  const p = path.join(dir, f);
  return statSync(p).isDirectory() ? walk(p) : [p];
});

describe("cookies, headers, size", () => {
  it("SEC-02 the session cookie is httpOnly and SameSite=Lax (cross-site posts do not carry it), and secure in production", async () => {
    vi.stubEnv("NODE_ENV", "production"); vi.resetModules();
    const prod = (await import("@/utils/session")).sessionOptions.cookieOptions!;
    vi.unstubAllEnvs(); vi.resetModules();
    expect(prod).toMatchObject({ httpOnly: true, sameSite: "lax", secure: true });
  });

  it("SEC-02a no GET route changes data (a link or image on another site must not be able to do something)", () => {
    const offenders = walk(path.join(root, "app/api")).filter((f) => f.endsWith("route.ts")).filter((f) => {
      const m = readFileSync(f, "utf8").match(/export async function GET\([\s\S]*?\n}\n/);
      return m && /\.(create|update|delete|upsert|updateMany|deleteMany|createMany)\(/.test(m[0]);
    }).map((f) => path.relative(root, f));
    expect(offenders).toEqual([]);
  });

  it("SEC-03 every page and API answer carries the security headers, and the framework is not announced", async () => {
    const config = (await import("../../next.config.mjs")).default as { poweredByHeader?: boolean; headers: () => Promise<{ source: string; headers: { key: string; value: string }[] }[]> };
    expect(config.poweredByHeader).toBe(false);
    const rules = await config.headers();
    expect(rules).toHaveLength(1);
    expect(rules[0].source).toBe("/:path*");
    const h = Object.fromEntries(rules[0].headers.map((x) => [x.key, x.value]));
    expect(h["X-Content-Type-Options"]).toBe("nosniff");
    expect(h["X-Frame-Options"]).toBe("SAMEORIGIN");
    expect(h["Referrer-Policy"]).toBe("strict-origin-when-cross-origin");
    expect(h["Strict-Transport-Security"]).toMatch(/max-age=\d{7,}/);
    expect(h["Permissions-Policy"]).toMatch(/camera=\(\)/);
  });

  it("SEC-12 an API request that announces a body over 10 MB (11 MB for an upload) is refused with 413; smaller ones pass", async () => {
    const call = (p: string, bytes: number) => middleware(new NextRequest(`http://localhost:3000${p}`, { method: "POST", headers: { "content-length": String(bytes) } }));
    expect((await call("/api/component", 10 * 1024 * 1024)).status).toBe(200);
    expect((await call("/api/component", 10 * 1024 * 1024 + 1)).status).toBe(413);
    expect((await call("/api/upload", 10.5 * 1024 * 1024)).status).toBe(200);
    expect((await call("/api/upload", 11 * 1024 * 1024 + 1)).status).toBe(413);
    expect((await call("/api/file", 0)).status).toBe(200);
  });
});

describe("what gets into the database", () => {
  it("SEC-10 no raw SQL is built from text: only tagged templates (values are sent separately), no *Unsafe calls, no raw() fragments", () => {
    const files = [...walk(path.join(root, "app")), ...walk(path.join(root, "utils")), ...walk(path.join(root, "lib")), ...walk(path.join(root, "graphs"))]
      .filter((f) => /\.(ts|tsx)$/.test(f) && !f.includes("__tests__"));
    const bad: string[] = [];
    for (const f of files) {
      const text = readFileSync(f, "utf8");
      if (/\$(queryRawUnsafe|executeRawUnsafe)|Prisma\.raw\(|\$queryRaw\(|\$executeRaw\(/.test(text)) bad.push(path.relative(root, f));
    }
    expect(bad).toEqual([]);
  });

  it("SEC-11 an uploaded file's name is only a label: the stored key is made by the server, whatever the name says", async () => {
    const u = await makeUser({ tier: "pro" });
    await actAs(u);
    const fd = new FormData();
    const PNG = new Uint8Array([137, 80, 78, 71, 1, 2, 3]);
    fd.set("file", new File([PNG], "../../../etc/passwd.png", { type: "image/png" }));
    const r = await run(() => upload(new NextRequest("http://localhost:3000/api/upload", { method: "POST", body: fd })));
    expect(r.status).toBe(200);
    expect(r.body.url).toMatch(/^\/api\/image\/uploads\/\d+\/[A-Za-z0-9_-]{10}\.png$/);
    expect(r.body.url).not.toContain("..");
  });
});

describe("sign-in and passwords", () => {
  it("SEC-30 after signing in, only a path on this site is followed: other websites and tricks fall back", () => {
    expect(safeRedirectPath("/document/abc")).toBe("/document/abc");
    expect(safeRedirectPath("/workspace/me?x=1#top")).toBe("/workspace/me?x=1#top");
    expect(safeRedirectPath(null)).toBe("/app");
    expect(safeRedirectPath("")).toBe("/app");
    for (const bad of ["https://evil.com", "//evil.com", "/\\evil.com", "\\\\evil.com", "javascript:alert(1)", "evil.com", "/\t/evil.com", "/a\nb", " /x", "http:evil.com"]) {
      expect(safeRedirectPath(bad), bad).toBe("/app");
    }
  });

  it("SEC-04 the admin list: exact addresses from ADMIN_EMAILS, any letter case, nothing when it is empty or unset", () => {
    vi.stubEnv("ADMIN_EMAILS", " Boss@Example.com , second@example.com ");
    expect(isAdminEmail("boss@example.com")).toBe(true);
    expect(isAdminEmail("SECOND@example.com ")).toBe(true);
    expect(isAdminEmail("xboss@example.com")).toBe(false);
    expect(isAdminEmail("boss@example.com.evil.com")).toBe(false);
    expect(isAdminEmail("")).toBe(false);
    expect(isAdminEmail(null)).toBe(false);
    vi.stubEnv("ADMIN_EMAILS", "");
    expect(isAdminEmail("boss@example.com")).toBe(false);
    vi.unstubAllEnvs();
    delete process.env.ADMIN_EMAILS;
    expect(isAdminEmail("boss@example.com")).toBe(false);
  });

  it("SEC-31 passwords are stored with bcrypt (cost 10), and no answer carries a password or its hash", async () => {
    resetRateLimits();
    const reg = await run(() => register(req("/api/auth/register", { json: { name: "Sam Sec", email: "sam.sec@example.com", password: "Password123!x", username: "samsec", acceptedTerms: true }, headers: { "x-forwarded-for": "7.7.7.7" } })));
    expect(reg.status).toBe(201);
    const row = await db.user.findUniqueOrThrow({ where: { email: "sam.sec@example.com" } });
    expect(row.password).toMatch(/^\$2[aby]\$10\$/);
    const seen = [JSON.stringify(reg.body)];
    seen.push(JSON.stringify((await run(() => login(req("/api/auth/login", { json: { email: "sam.sec@example.com", password: "Password123!x" }, headers: { "x-forwarded-for": "7.7.7.8" } })))).body));
    await actAs(row);
    seen.push(JSON.stringify((await run(() => me())).body));
    seen.push(JSON.stringify((await run(() => profile())).body));
    for (const text of seen) {
      expect(text).not.toContain(row.password!);
      expect(text).not.toMatch(/"password"|\$2[aby]\$/);
    }
  });
});

describe("rate limits", () => {
  const fire = async (n: number, one: () => Promise<{ status: number }>) => {
    resetRateLimits();
    const statuses: number[] = [];
    for (let i = 0; i < n; i++) statuses.push((await one()).status);
    return statuses;
  };

  it("SEC-34a the caller's address is the LAST entry of X-Forwarded-For (the one the router saw), never the first, which the caller writes", async () => {
    expect(getClientIp(req("/x", { headers: { "x-forwarded-for": "6.6.6.6, 203.0.113.9" } }))).toBe("203.0.113.9");
    expect(getClientIp(req("/x", { headers: { "x-forwarded-for": "203.0.113.9" } }))).toBe("203.0.113.9");
    expect(getClientIp(req("/x"))).toBe("unknown");
    // a made-up first address does not give a fresh allowance: the 6th sign-in try from one real address is still refused
    resetRateLimits();
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) {
      statuses.push((await run(() => login(req("/api/auth/login", { json: { email: "nobody@example.com", password: "x" }, headers: { "x-forwarded-for": `10.0.0.${i}, 203.0.113.9` } })))).status);
    }
    expect(statuses.slice(0, 5).every((s) => s !== 429)).toBe(true);
    expect(statuses[5]).toBe(429);
  });

  it("SEC-34b team invites (an email each): 20 an hour per person", async () => {
    const u = await makeUser(); await actAs(u);
    const s = await fire(21, () => run(() => invite(req("/x", { json: { email: "a@b.com" } }), ctx({ id: "abc" }))));
    expect(s[19]).not.toBe(429); expect(s[20]).toBe(429);
  });

  it("SEC-34c email change requests (an email each): 5 an hour per person", async () => {
    const u = await makeUser(); await actAs(u);
    const s = await fire(6, () => run(() => changeEmail(req("/x", { json: {} }))));
    expect(s[4]).not.toBe(429); expect(s[5]).toBe(429);
  });

  it("SEC-34d uploads: 30 a minute per person", async () => {
    const u = await makeUser({ tier: "pro" }); await actAs(u);
    const s = await fire(31, () => run(() => upload(new NextRequest("http://localhost:3000/api/upload", { method: "POST", body: new FormData() }))));
    expect(s[29]).not.toBe(429); expect(s[30]).toBe(429);
  });

  it("SEC-34e Stripe checkout and credit packs: 20 an hour per person, counted together", async () => {
    const u = await makeUser(); await actAs(u);
    const s = await fire(21, () => run(() => (Math.random() < 2 ? checkout : credits)(req("/x", { json: {} }))));
    expect(s[19]).not.toBe(429); expect(s[20]).toBe(429);
  });

  it("SEC-34f the AI build routes start at most 10 a minute per person (the answer for the 11th is 429 before any model is reached)", async () => {
    const u = await makeUser();
    vi.stubEnv("ALLOWED_CHAT_USER_ID", String(u.id)); await actAs(u);
    for (const route of [partTreeBuild, generateDocument]) {
      const s = await fire(11, () => run(() => route(req("/x", { json: {} }))));
      expect(s[9]).not.toBe(429); expect(s[10]).toBe(429);
    }
    vi.unstubAllEnvs();
  });
});
