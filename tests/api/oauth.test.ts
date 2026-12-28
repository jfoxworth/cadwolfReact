import { describe, it, expect, vi, afterEach } from "vitest";
import { db } from "@/utils/db";
import bcrypt from "bcryptjs";
import { GET as googleStart } from "@/app/api/auth/google/route";
import { GET as googleCb } from "@/app/api/auth/google/callback/route";
import { GET as facebookStart } from "@/app/api/auth/facebook/route";
import { GET as facebookCb } from "@/app/api/auth/facebook/callback/route";
import { publicOrigin } from "@/utils/publicOrigin";
import { makeUser } from "../helpers/factories";
import { jar } from "../helpers/cookieJar";
import { req, run } from "../helpers/call";
import { POST as login } from "@/app/api/auth/login/route";

process.env.GOOGLE_CLIENT_ID = "gid"; process.env.GOOGLE_CLIENT_SECRET = "gsecret";
process.env.FACEBOOK_CLIENT_ID = "fid"; process.env.FACEBOOK_CLIENT_SECRET = "fsecret";

afterEach(() => vi.unstubAllGlobals());

/** Makes the provider answer: first call = token exchange, second = user info. */
function provider(profile: Record<string, unknown> | null, ok = { token: true, info: true }) {
  let n = 0;
  vi.stubGlobal("fetch", vi.fn(async () => {
    n++;
    if (n === 1) return new Response(JSON.stringify({ access_token: "at", refresh_token: "rt", expires_in: 3600 }), { status: ok.token ? 200 : 400 });
    return new Response(JSON.stringify(profile ?? {}), { status: ok.info ? 200 : 400 });
  }));
}
const proxy = { host: "www.engentic.tech", "x-forwarded-proto": "https" };
/** Starts a sign-in in this browser (the cookie lands in the jar) and returns the state the provider would send back. */
async function begin(start: typeof googleStart, path: string): Promise<string> {
  const r = await run(() => start(req(path, { headers: proxy })));
  return new URL(where(r)).searchParams.get("state")!;
}
/** The provider's redirect back to us. Unless the test gives its own `state`, the sign-in is started first, as a browser would. */
const google = async (extra = "code=abc", headers: Record<string, string> = proxy) => {
  if (extra.includes("code=") && !extra.includes("state=")) extra += `&state=${await begin(googleStart, "/api/auth/google")}`;
  return run(() => googleCb(req(`/api/auth/google/callback?${extra}`, { headers })));
};
const facebook = async (extra = "code=abc") => {
  if (extra.includes("code=") && !extra.includes("state=")) extra += `&state=${await begin(facebookStart, "/api/auth/facebook")}`;
  return run(() => facebookCb(req(`/api/auth/facebook/callback?${extra}`, { headers: proxy })));
};
const where = (r: { headers: Headers }) => r.headers.get("location") ?? "";
let ipN = 0;
const ip = () => ({ "x-forwarded-for": `10.9.9.${++ipN}` });

describe("publicOrigin (AUTH-40)", () => {
  const o = (h: Record<string, string>) => publicOrigin(req("http://localhost:45498/x", { headers: h }));
  it("AUTH-40 uses the forwarded host and protocol behind Heroku", () => {
    expect(o({ "x-forwarded-host": "www.engentic.tech", "x-forwarded-proto": "https" })).toBe("https://www.engentic.tech");
  });
  it("AUTH-40b falls back to the host header, https for real domains, http for localhost", () => {
    expect(o({ host: "engentic.tech" })).toBe("https://engentic.tech");
    expect(o({ host: "localhost:3000" })).toBe("http://localhost:3000");
    expect(o({ host: "127.0.0.1:3000" })).toBe("http://127.0.0.1:3000");
  });
  it("AUTH-40c uses the first value of a list and never the internal port", () => {
    expect(o({ "x-forwarded-host": "engentic.tech", "x-forwarded-proto": "https,http" })).toBe("https://engentic.tech");
    expect(o({ "x-forwarded-host": "engentic.tech", "x-forwarded-proto": "https" })).not.toMatch(/45498/);
  });
});

describe("Google login", () => {
  it("AUTH-41 the start route sends the right redirect_uri behind a proxy, and a state", async () => {
    const r = await run(() => googleStart(req("http://localhost:45498/api/auth/google", { headers: { "x-forwarded-host": "www.engentic.tech", "x-forwarded-proto": "https" } })));
    expect(r.status).toBe(307);
    const url = new URL(where(r));
    expect(url.searchParams.get("redirect_uri")).toBe("https://www.engentic.tech/api/auth/google/callback");
    expect(url.searchParams.get("state")).toBeTruthy();
  });

  it("AUTH-42 the callback refuses a missing or wrong state (login CSRF), before asking the provider anything", async () => {
    provider({ sub: "g1", email: "csrf@example.com", name: "Csrf" });
    await begin(googleStart, "/api/auth/google");
    const raw = (query: string) => run(() => googleCb(req(`/api/auth/google/callback?${query}`, { headers: proxy })));
    for (const query of ["code=abc&state=forged", "code=abc"]) {
      await begin(googleStart, "/api/auth/google");
      expect(where(await raw(query))).toContain("google_state");
      expect(jar.has("cadwolf_session")).toBe(false);
    }
    expect(fetch).not.toHaveBeenCalled();
    expect(await db.user.count()).toBe(0);
  });

  it("AUTH-42b a state with no sign-in started in this browser is refused (a link from an attacker)", async () => {
    provider({ sub: "g1", email: "csrf@example.com", name: "Csrf" });
    const r = await google("code=abc&state=anything");
    expect(where(r)).toContain("google_state");
    expect(jar.has("cadwolf_session")).toBe(false);
  });

  it("AUTH-42c a state works once: using the same callback again is refused", async () => {
    provider({ sub: "g1", email: "once@example.com", name: "Once" });
    const state = await begin(googleStart, "/api/auth/google");
    expect(where(await google(`code=abc&state=${state}`))).not.toContain("google_state");
    provider({ sub: "g1", email: "once@example.com", name: "Once" });
    expect(where(await google(`code=abc&state=${state}`))).toContain("google_state");
  });

  it("AUTH-42d a Facebook state does not work on the Google callback", async () => {
    provider({ sub: "g1", email: "x@example.com", name: "X" });
    const fbState = await begin(facebookStart, "/api/auth/facebook");
    expect(where(await google(`code=abc&state=${fbState}`))).toContain("google_state");
  });

  it("AUTH-43 a new Google email creates a verified user with no password and goes to choose-username", async () => {
    provider({ sub: "g1", email: "New@Example.com", name: "New Person", picture: "http://p/x.png" });
    const r = await google();
    expect(where(r)).toBe("https://www.engentic.tech/choose-username");
    const u = await db.user.findUniqueOrThrow({ where: { email: "new@example.com" } });
    expect(u.password).toBeNull();
    expect(u.emailVerifiedAt).not.toBeNull();
    expect(await db.oAuthAccount.count({ where: { userId: u.id, provider: "google" } })).toBe(1);
    expect(jar.has("cadwolf_session")).toBe(true);
  });

  it("AUTH-44 a Google email that already has an account links to it; no second account is made", async () => {
    const existing = await makeUser({ username: "already" });
    provider({ sub: "g2", email: existing.email, name: "X" });
    const r = await google();
    expect(where(r)).toBe("https://www.engentic.tech/workspace/already");
    expect(await db.user.count()).toBe(1);
    expect(await db.oAuthAccount.count({ where: { userId: existing.id } })).toBe(1);
  });

  it("AUTH-44b an account made by someone else with the same, never-verified email cannot be used to take over a Google user's account", async () => {
    // An attacker registers victim@example.com with a password but never verifies it. The victim later signs in with Google.
    const hash = await bcrypt.hash("attackerpass1", 4);
    await makeUser({ email: "victim@example.com", password: hash, emailVerifiedAt: null, username: "squat" });
    provider({ sub: "g3", email: "victim@example.com", name: "Victim" });
    await google();
    jar.clear();
    const r = await run(() => login(req("/api/auth/login", { json: { email: "victim@example.com", password: "attackerpass1" }, headers: ip() })));
    expect(r.status).toBe(401);
    const user = await db.user.findUniqueOrThrow({ where: { email: "victim@example.com" } });
    expect(user.password).toBeNull();
    expect(user.emailVerifiedAt).not.toBeNull();
  });

  it("AUTH-44c a verified account with a password keeps its password when its owner also signs in with Google", async () => {
    const owner = await makeUser({ username: "keeper" });
    provider({ sub: "g7", email: owner.email, name: "Owner" });
    await google();
    jar.clear();
    const r = await run(() => login(req("/api/auth/login", { json: { email: owner.email, password: "password123" }, headers: ip() })));
    expect(r.status).toBe(200);
  });

  it("AUTH-45 a returning Google user logs in to their workspace", async () => {
    provider({ sub: "g4", email: "ret@example.com", name: "Ret" });
    await google();
    await db.user.update({ where: { email: "ret@example.com" }, data: { username: "ret" } });
    jar.clear();
    provider({ sub: "g4", email: "ret@example.com", name: "Ret" });
    const r = await google();
    expect(where(r)).toBe("https://www.engentic.tech/workspace/ret");
    expect(jar.has("cadwolf_session")).toBe(true);
  });

  it("AUTH-45b cancelled, token failure, user-info failure and no-email each go back to login with a reason and sign nobody in", async () => {
    const cancelled = await google("error=access_denied");
    expect(where(cancelled)).toContain("/login?error=google_cancelled");
    provider(null, { token: false, info: true });
    expect(where(await google())).toContain("error=google_token");
    provider(null, { token: true, info: false });
    expect(where(await google())).toContain("error=google_userinfo");
    provider({ sub: "g5", name: "NoMail" });
    expect(where(await google())).toContain("error=google_no_email");
    expect(jar.has("cadwolf_session")).toBe(false);
    expect(await db.user.count()).toBe(0);
  });

  it("AUTH-45c the callback sends the same redirect_uri to Google as the start route did", async () => {
    provider({ sub: "g6", email: "u6@example.com", name: "U" });
    await google();
    const call = (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(String(call[1].body)).toContain(encodeURIComponent("https://www.engentic.tech/api/auth/google/callback"));
  });
});

describe("Facebook login", () => {
  it("AUTH-50 the start route sends the right redirect_uri behind a proxy", async () => {
    const r = await run(() => facebookStart(req("http://localhost:45498/api/auth/facebook", { headers: { "x-forwarded-host": "www.engentic.tech", "x-forwarded-proto": "https" } })));
    expect(new URL(where(r)).searchParams.get("redirect_uri")).toBe("https://www.engentic.tech/api/auth/facebook/callback");
  });

  it("AUTH-50b the callback creates a new user, links an existing email without a duplicate, and refuses failures", async () => {
    provider({ id: "f1", email: "fb@example.com", name: "Fb", picture: { data: { url: "http://p" } } });
    const r = await facebook();
    expect(where(r)).toMatch(/choose-username/);
    expect(await db.user.count({ where: { email: "fb@example.com" } })).toBe(1);
    jar.clear();
    provider({ id: "f9", email: "fb@example.com", name: "Fb" });
    await facebook();
    expect(await db.user.count({ where: { email: "fb@example.com" } })).toBe(1);
    expect(where(await facebook("error=access_denied"))).toContain("facebook_cancelled");
    provider(null, { token: false, info: true });
    expect(where(await facebook())).toContain("facebook_token");
  });

  it("AUTH-50c the callback refuses a missing or wrong state, before asking the provider anything", async () => {
    provider({ id: "f2", email: "csrf2@example.com", name: "C" });
    await begin(facebookStart, "/api/auth/facebook");
    const raw = (query: string) => run(() => facebookCb(req(`/api/auth/facebook/callback?${query}`, { headers: proxy })));
    for (const query of ["code=abc&state=forged", "code=abc"]) {
      await begin(facebookStart, "/api/auth/facebook");
      expect(where(await raw(query))).toContain("facebook_state");
    }
    expect(fetch).not.toHaveBeenCalled();
    expect(jar.has("cadwolf_session")).toBe(false);
  });

  it("AUTH-50d the start sends a state, and the callback sends the same redirect_uri as the start (behind a proxy)", async () => {
    const r = await run(() => facebookStart(req("http://localhost:45498/api/auth/facebook", { headers: proxy })));
    expect(new URL(where(r)).searchParams.get("state")).toBeTruthy();
    provider({ id: "f3", email: "f3@example.com", name: "F" });
    await facebook();
    const call = (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(String(call[0])).toContain(encodeURIComponent("https://www.engentic.tech/api/auth/facebook/callback"));
  });

  it("AUTH-50e an unverified account with a password set by someone else loses that password when the real owner signs in with Facebook", async () => {
    await makeUser({ email: "fbvictim@example.com", password: await bcrypt.hash("attackerpass1", 4), emailVerifiedAt: null, username: "fbsquat" });
    provider({ id: "f4", email: "fbvictim@example.com", name: "V" });
    await facebook();
    jar.clear();
    const r = await run(() => login(req("/api/auth/login", { json: { email: "fbvictim@example.com", password: "attackerpass1" }, headers: ip() })));
    expect(r.status).toBe(401);
  });
});
