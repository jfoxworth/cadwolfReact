import { describe, it, expect, vi, afterEach } from "vitest";
import { sealData } from "iron-session";
import { db } from "@/utils/db";
import { GET as onshapeStart } from "@/app/api/auth/onshape/route";
import { GET as onshapeCb } from "@/app/cadAuth/route";
import { GET as onshapeCbOld } from "@/app/api/auth/onshape/callback/route";
import { DELETE as onshapeOff } from "@/app/api/auth/onshape/disconnect/route";
import { GET as fusionStart } from "@/app/api/auth/fusion/route";
import { GET as fusionCb } from "@/app/CAD/route";
import { GET as fusionCbOld } from "@/app/api/auth/fusion/callback/route";
import { DELETE as fusionOff } from "@/app/api/auth/fusion/disconnect/route";
import { GET as me } from "@/app/api/auth/me/route";
import { getValidToken, isReauthError } from "@/utils/cadAuth";
import { makeUser } from "../helpers/factories";
import { jar } from "../helpers/cookieJar";
import { actAs, actAsAnon } from "../helpers/session";
import { req, run } from "../helpers/call";

process.env.ONSHAPE_CLIENT_ID = "oid"; process.env.ONSHAPE_CLIENT_SECRET = "osecret";
process.env.FUSION_CLIENT_ID = "fid"; process.env.FUSION_CLIENT_SECRET = "fsecret";

afterEach(() => vi.unstubAllGlobals());

const proxy = { host: "www.engentic.tech", "x-forwarded-proto": "https" };
const where = (r: { headers: Headers }) => r.headers.get("location") ?? "";
/** The provider's token answer; the call the app makes is recorded. */
function tokenEndpoint(ok = true, body: Record<string, unknown> = { access_token: "at", refresh_token: "rt", expires_in: 3600 }) {
  const f = vi.fn(async () => new Response(JSON.stringify(body), { status: ok ? 200 : 400 }));
  vi.stubGlobal("fetch", f);
  return f;
}
const providers = [
  { name: "onshape", start: onshapeStart, cb: onshapeCb, oldCb: onshapeCbOld, off: onshapeOff, startPath: "/api/auth/onshape", cbPath: "/cadAuth", oldPath: "/api/auth/onshape/callback", host: "oauth.onshape.com" },
  { name: "fusion", start: fusionStart, cb: fusionCb, oldCb: fusionCbOld, off: fusionOff, startPath: "/api/auth/fusion", cbPath: "/CAD", oldPath: "/api/auth/fusion/callback", host: "developer.api.autodesk.com" },
] as const;

for (const p of providers) {
  describe(`${p.name} connection (AUTH-55)`, () => {
    const begin = async () => {
      const r = await run(() => p.start(req(p.startPath, { headers: proxy })));
      return new URL(where(r));
    };
    const stored = (userId: number) => db.oAuthAccount.findFirst({ where: { userId, provider: p.name } });

    it(`AUTH-55 starting sends the person to ${p.name} with a random state, the public address, and remembers the state in this browser`, async () => {
      await actAs(await makeUser());
      const url = await begin();
      expect(url.host).toBe(p.host);
      expect(url.searchParams.get("state")!.length).toBeGreaterThan(20);
      expect(url.searchParams.get("redirect_uri")).toBe(`https://www.engentic.tech${p.cbPath}`);
      expect(jar.has(`oauth_state_${p.name}`)).toBe(true);
      const second = await begin();
      expect(second.searchParams.get("state")).not.toBe(url.searchParams.get("state"));
    });

    it(`AUTH-55b a finished sign-in stores the tokens for the signed-in person only, once the state matches`, async () => {
      const [u, other] = [await makeUser(), await makeUser()];
      await actAs(u);
      const state = (await begin()).searchParams.get("state")!;
      const f = tokenEndpoint();
      const r = await run(() => p.cb(req(`${p.cbPath}?code=abc&state=${state}`, { headers: proxy })));
      expect(where(r)).toBe(`https://www.engentic.tech/cadConnect?cad_auth=${p.name}_success`);
      const row = await stored(u.id);
      expect(row).toMatchObject({ accessToken: "at", refreshToken: "rt" });
      expect(row!.expiresAt!.getTime()).toBeGreaterThan(Date.now());
      expect(await stored(other.id)).toBeNull();
      expect(f).toHaveBeenCalledTimes(1);
      expect(String((f.mock.calls[0] as unknown[])[1] && ((f.mock.calls[0] as unknown[])[1] as { body: string }).body)).toContain(encodeURIComponent(`https://www.engentic.tech${p.cbPath}`));
    });

    it(`AUTH-55c a code with no state, a wrong state, or a state used before is refused, nothing is stored, and the provider is not called`, async () => {
      const u = await makeUser();
      await actAs(u);
      const good = (await begin()).searchParams.get("state")!;
      const f = tokenEndpoint();
      for (const query of ["code=abc", "code=abc&state=wrong", `state=${good}`]) {
        const r = await run(() => p.cb(req(`${p.cbPath}?${query}`, { headers: proxy })));
        expect(where(r), query).toContain("cad_auth=error");
        await actAs(u);
        await begin();            // a fresh state for the next try
      }
      expect(f).not.toHaveBeenCalled();
      expect(await stored(u.id)).toBeNull();
      // used once
      await actAs(u);
      const s = (await begin()).searchParams.get("state")!;
      await run(() => p.cb(req(`${p.cbPath}?code=abc&state=${s}`, { headers: proxy })));
      const again = await run(() => p.cb(req(`${p.cbPath}?code=abc&state=${s}`, { headers: proxy })));
      expect(where(again)).toContain("cad_auth=error");
    });

    it(`AUTH-55d a signed-out visitor is sent to the login page, and nothing is stored or asked of ${p.name}`, async () => {
      await actAsAnon();
      const f = tokenEndpoint();
      const r = await run(() => p.cb(req(`${p.cbPath}?code=abc&state=x`, { headers: proxy })));
      expect(where(r)).toBe("https://www.engentic.tech/login");
      expect(f).not.toHaveBeenCalled();
      expect(await db.oAuthAccount.count({ where: { provider: p.name } })).toBe(0);
    });

    it(`AUTH-55e the provider refusing the code gives the error page and stores nothing`, async () => {
      const u = await makeUser();
      await actAs(u);
      const state = (await begin()).searchParams.get("state")!;
      tokenEndpoint(false);
      const r = await run(() => p.cb(req(`${p.cbPath}?code=abc&state=${state}`, { headers: proxy })));
      expect(where(r)).toContain("cad_auth=error");
      expect(await stored(u.id)).toBeNull();
    });

    it(`AUTH-55f the older callback address under /api/auth has the same checks`, async () => {
      const u = await makeUser();
      await actAs(u);
      const f = tokenEndpoint();
      const bad = await run(() => p.oldCb(req(`${p.oldPath}?code=abc&state=nope`, { headers: proxy })));
      expect(where(bad)).toContain("cad_auth=error");
      expect(f).not.toHaveBeenCalled();
      const state = (await begin()).searchParams.get("state")!;
      const ok = await run(() => p.oldCb(req(`${p.oldPath}?code=abc&state=${state}`, { headers: proxy })));
      expect(where(ok)).toContain(`${p.name}_success`);
      expect(await stored(u.id)).not.toBeNull();
    });

    it(`AUTH-56 disconnecting removes your own ${p.name} tokens only, and needs a login`, async () => {
      const [u, other] = [await makeUser(), await makeUser()];
      for (const x of [u, other]) await db.oAuthAccount.create({ data: { userId: x.id, provider: p.name, accessToken: "a", refreshToken: "r" } });
      await actAsAnon();
      expect((await run(() => p.off())).status).toBe(401);
      expect(await db.oAuthAccount.count({ where: { provider: p.name } })).toBe(2);
      await actAs(u);
      expect((await run(() => p.off())).status).toBe(200);
      expect(await stored(u.id)).toBeNull();
      expect(await stored(other.id)).not.toBeNull();
    });
  });
}

describe("CAD tokens that have run out (CAD-04)", () => {
  it("CAD-04 an expired token is renewed with the refresh token and the new one is stored", async () => {
    const u = await makeUser();
    await db.oAuthAccount.create({ data: { userId: u.id, provider: "onshape", accessToken: "old", refreshToken: "r1", expiresAt: new Date(Date.now() - 1000) } });
    tokenEndpoint(true, { access_token: "new", refresh_token: "r2", expires_in: 3600 });
    expect(await getValidToken("onshape", u.id)).toBe("new");
    expect(await db.oAuthAccount.findFirst({ where: { userId: u.id } })).toMatchObject({ accessToken: "new", refreshToken: "r2" });
  });

  it("CAD-04b a token that is still good is used without asking the provider", async () => {
    const u = await makeUser();
    await db.oAuthAccount.create({ data: { userId: u.id, provider: "fusion", accessToken: "good", refreshToken: "r", expiresAt: new Date(Date.now() + 3_600_000) } });
    const f = tokenEndpoint();
    expect(await getValidToken("fusion", u.id)).toBe("good");
    expect(f).not.toHaveBeenCalled();
  });

  it("CAD-04c a refresh the provider rejects (400 or 401) is a sign-in-again error, not a crash; a person who never connected gets a plain error", async () => {
    const u = await makeUser();
    await db.oAuthAccount.create({ data: { userId: u.id, provider: "onshape", accessToken: "old", refreshToken: "r1", expiresAt: new Date(Date.now() - 1000) } });
    tokenEndpoint(false);
    const err = await getValidToken("onshape", u.id).catch((e) => e);
    expect(isReauthError(err)).toBe(true);
    const nobody = await makeUser();
    const none = await getValidToken("fusion", nobody.id).catch((e) => e);
    expect(String(none.message)).toMatch(/Not authenticated/);
    expect(isReauthError(none)).toBe(false);
  });

  it("CAD-04d an expired token with no refresh token gives a plain error", async () => {
    const u = await makeUser();
    await db.oAuthAccount.create({ data: { userId: u.id, provider: "fusion", accessToken: "old", refreshToken: null, expiresAt: new Date(Date.now() - 1000) } });
    const err = await getValidToken("fusion", u.id).catch((e) => e);
    expect(String(err.message)).toMatch(/No refresh token/);
  });
});

describe("how long a sign-in lasts (AUTH-67)", () => {
  it("AUTH-67 a session cookie that is past its lifetime, or was sealed with another secret, is not a login", async () => {
    const u = await makeUser();
    const data = { userId: u.id, userName: u.name, userEmail: u.email, userUsername: null };
    jar.clear();
    jar.set("cadwolf_session", await sealData(data, { password: process.env.SESSION_SECRET!, ttl: 60 }));
    expect((await run(() => me())).status).toBe(200);
    jar.set("cadwolf_session", await sealData(data, { password: process.env.SESSION_SECRET!, ttl: -300 })); // ended five minutes ago (the library allows one minute of clock difference)
    expect((await run(() => me())).status).toBe(401);
    jar.set("cadwolf_session", await sealData(data, { password: "another-secret-another-secret-another-secret", ttl: 60 }));
    expect((await run(() => me())).status).toBe(401);
  });
});
