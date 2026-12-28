import { describe, it, expect } from "vitest";
import bcrypt from "bcryptjs";
import { db } from "@/utils/db";
import { POST as login } from "@/app/api/auth/login/route";
import { POST as register } from "@/app/api/auth/register/route";
import { POST as logout } from "@/app/api/auth/logout/route";
import { GET as me } from "@/app/api/auth/me/route";
import { POST as verifyEmail } from "@/app/api/auth/verify-email/route";
import { POST as sendVerification } from "@/app/api/auth/send-verification/route";
import { POST as forgot } from "@/app/api/auth/forgot-password/route";
import { POST as reset } from "@/app/api/auth/reset-password/route";
import { GET as usernameCheck } from "@/app/api/auth/username-check/route";
import { POST as claimUsername } from "@/app/api/auth/claim-username/route";
import { POST as requestEmailChange } from "@/app/api/auth/request-email-change/route";
import { POST as confirmEmailChange } from "@/app/api/auth/confirm-email-change/route";
import { PUT as putProfile } from "@/app/api/profile/route";
import { GET as teamsList } from "@/app/api/teams/route";
import { sessionOptions } from "@/utils/session";
import { makeUser } from "../helpers/factories";
import { actAs, actAsAnon } from "../helpers/session";
import { jar } from "../helpers/cookieJar";
import { mail } from "../helpers/mail";
import { req, run } from "../helpers/call";

let ipN = 0;
/** Each test uses its own client address so the in-memory rate limiter does not carry over. */
const ip = () => ({ "x-forwarded-for": `10.1.${Math.floor(++ipN / 250)}.${ipN % 250}` });
const goodReg = (over: Record<string, unknown> = {}) => ({
  name: "New Person", email: `new${++ipN}@example.com`, username: `newperson${ipN}`, password: "secret12", acceptedTerms: true, ...over,
});

describe("password login", () => {
  it("AUTH-01 correct email and password logs in and sets the session cookie", async () => {
    const u = await makeUser();
    const r = await run(() => login(req("/api/auth/login", { json: { email: u.email, password: "password123" }, headers: ip() })));
    expect(r.status).toBe(200);
    expect(r.body.email).toBe(u.email);
    expect(jar.has("cadwolf_session")).toBe(true);
  });

  it("AUTH-02 wrong password is refused and sets no cookie", async () => {
    const u = await makeUser();
    const r = await run(() => login(req("/api/auth/login", { json: { email: u.email, password: "nope" }, headers: ip() })));
    expect(r.status).toBe(401);
    expect(jar.has("cadwolf_session")).toBe(false);
  });

  it("AUTH-03 unknown email gives the same answer as a wrong password", async () => {
    const u = await makeUser();
    const wrong = await run(() => login(req("/api/auth/login", { json: { email: u.email, password: "nope" }, headers: ip() })));
    const unknown = await run(() => login(req("/api/auth/login", { json: { email: "ghost@example.com", password: "nope" }, headers: ip() })));
    expect(unknown.status).toBe(wrong.status);
    expect(unknown.body).toEqual(wrong.body);
  });

  it("AUTH-04 email matches regardless of case and surrounding spaces", async () => {
    const u = await makeUser();
    const r = await run(() => login(req("/api/auth/login", { json: { email: `  ${u.email.toUpperCase()} `, password: "password123" }, headers: ip() })));
    expect(r.status).toBe(200);
  });

  it("AUTH-05 an account with no password (made through Google/Facebook) cannot log in by password", async () => {
    const u = await makeUser({ password: null });
    const r = await run(() => login(req("/api/auth/login", { json: { email: u.email, password: "anything" }, headers: ip() })));
    expect(r.status).toBe(401);
    expect(jar.has("cadwolf_session")).toBe(false);
  });

  it("AUTH-06 the 6th attempt in 15 minutes from one address is refused with 429", async () => {
    const u = await makeUser();
    const headers = ip();
    const codes: number[] = [];
    for (let i = 0; i < 6; i++) codes.push((await run(() => login(req("/api/auth/login", { json: { email: u.email, password: "nope" }, headers })))).status);
    expect(codes.slice(0, 5)).toEqual([401, 401, 401, 401, 401]);
    expect(codes[5]).toBe(429);
  });

  it("AUTH-06b a different address is not limited by another address's attempts", async () => {
    const u = await makeUser();
    const a = ip();
    for (let i = 0; i < 6; i++) await run(() => login(req("/api/auth/login", { json: { email: u.email, password: "nope" }, headers: a })));
    const r = await run(() => login(req("/api/auth/login", { json: { email: u.email, password: "password123" }, headers: ip() })));
    expect(r.status).toBe(200);
  });

  it("AUTH-07 login does not write emails or user ids to the server log", async () => {
    const { vi } = await import("vitest");
    const spy = vi.spyOn(console, "log").mockImplementation(() => {});
    const u = await makeUser();
    await run(() => login(req("/api/auth/login", { json: { email: u.email, password: "password123" }, headers: ip() })));
    await run(() => login(req("/api/auth/login", { json: { email: "ghost@example.com", password: "x" }, headers: ip() })));
    const logged = spy.mock.calls.flat().join(" ");
    spy.mockRestore();
    expect(logged).not.toContain(u.email);
    expect(logged).not.toContain("ghost@example.com");
    expect(logged).not.toMatch(/user id/i);
  });

  it("AUTH-07b a server error on login does not send internal error text to the browser", async () => {
    const { vi } = await import("vitest");
    const bcrypt = (await import("bcryptjs")).default;
    const u = await makeUser();
    const spy = vi.spyOn(bcrypt, "compare").mockRejectedValueOnce(new Error("connection to 10.0.0.5 refused: secret internal detail") as never);
    const r = await run(() => login(req("/api/auth/login", { json: { email: u.email, password: "password123" }, headers: ip() })));
    spy.mockRestore();
    expect(r.status).toBe(500);
    expect(JSON.stringify(r.body)).not.toMatch(/10\.0\.0\.5|secret|connection|refused/i);
  });

  it("AUTH-07c unreadable JSON, or an email or password that is not text, is a 400, not a server error", async () => {
    expect((await run(() => login(req("/api/auth/login", { text: "{not json", headers: { ...ip(), "content-type": "application/json" } })))).status).toBe(400);
    expect((await run(() => login(req("/api/auth/login", { json: { email: 5, password: { a: 1 } }, headers: ip() })))).status).toBe(400);
  });

  it("AUTH-08 missing email or password is a 400", async () => {
    const r = await run(() => login(req("/api/auth/login", { json: { email: "a@b.com" }, headers: ip() })));
    expect(r.status).toBe(400);
  });
});

describe("registration", () => {
  it("AUTH-10 valid registration creates the user with a hashed password, a root workspace, a session and a verification email", async () => {
    const body = goodReg();
    const r = await run(() => register(req("/api/auth/register", { json: body, headers: ip() })));
    expect(r.status).toBe(201);
    const user = await db.user.findUniqueOrThrow({ where: { email: body.email } });
    expect(user.password).not.toBe(body.password);
    expect(await bcrypt.compare(body.password, user.password!)).toBe(true);
    expect(user.emailVerifiedAt).toBeNull();
    const ws = await db.file.findFirst({ where: { userId: user.id, fileTypeId: "Workspace" } });
    expect(ws).not.toBeNull();
    expect(jar.has("cadwolf_session")).toBe(true);
    expect(mail.find((m) => m.kind === "verify" && m.to === body.email)).toBeTruthy();
  });

  it("AUTH-10b the new workspace has the default permissions: public view, owner admin", async () => {
    const body = goodReg();
    await run(() => register(req("/api/auth/register", { json: body, headers: ip() })));
    const user = await db.user.findUniqueOrThrow({ where: { email: body.email } });
    const ws = await db.file.findFirstOrThrow({ where: { userId: user.id, fileTypeId: "Workspace" } });
    const data = JSON.parse(ws.itemData);
    expect(data.viewPerm).toBe("everyone");
    expect(data.editPerm).toBe("list");
    const g = await db.filePermission.findFirst({ where: { fileId: ws.id, subjectId: user.id, subjectType: "user" } });
    expect(g?.level).toBe("admin");
  });

  it("AUTH-11 a duplicate email, in any case, is refused", async () => {
    const u = await makeUser();
    const r = await run(() => register(req("/api/auth/register", { json: goodReg({ email: u.email.toUpperCase() }), headers: ip() })));
    expect(r.status).toBe(409);
  });

  it("AUTH-12 a duplicate username is refused", async () => {
    const u = await makeUser();
    const r = await run(() => register(req("/api/auth/register", { json: goodReg({ username: u.username }), headers: ip() })));
    expect(r.status).toBe(409);
  });

  it("AUTH-12b a duplicate username in a different case is refused", async () => {
    const u = await makeUser();
    const r = await run(() => register(req("/api/auth/register", { json: goodReg({ username: u.username!.toUpperCase() }), headers: ip() })));
    expect(r.status).toBe(409);
  });

  it.each([
    ["too short", "ab"], ["too long", "x".repeat(31)], ["has a space", "has space"], ["has a slash", "a/b/c"], ["has script", "<script>"],
  ])("AUTH-12c username %s is refused", async (_n, username) => {
    const r = await run(() => register(req("/api/auth/register", { json: goodReg({ username }), headers: ip() })));
    expect(r.status).toBe(400);
  });

  it.each([
    ["empty password", { password: "" }], ["password under 8 characters", { password: "1234567" }], ["no name", { name: "" }],
    ["no email", { email: "" }], ["terms not accepted", { acceptedTerms: false }], ["terms missing", { acceptedTerms: undefined }],
  ])("AUTH-13 %s is refused", async (_n, over) => {
    const r = await run(() => register(req("/api/auth/register", { json: goodReg(over), headers: ip() })));
    expect(r.status).toBe(400);
  });

  it("AUTH-13b an email without an @ is refused", async () => {
    const r = await run(() => register(req("/api/auth/register", { json: goodReg({ email: "not-an-email" }), headers: ip() })));
    expect(r.status).toBe(400);
  });

  it("AUTH-14 the 6th registration in an hour from one address returns 429", async () => {
    const headers = ip();
    const codes: number[] = [];
    for (let i = 0; i < 6; i++) codes.push((await run(() => register(req("/api/auth/register", { json: goodReg(), headers })))).status);
    expect(codes.slice(0, 5).every((c) => c === 201)).toBe(true);
    expect(codes[5]).toBe(429);
  });

  it("AUTH-15 username-check answers available, taken, and invalid correctly", async () => {
    const u = await makeUser();
    const ask = (name: string) => run(() => usernameCheck(req(`/api/auth/username-check?username=${encodeURIComponent(name)}`, { headers: ip() })));
    expect((await ask("totally_free_name")).body.available).toBe(true);
    expect((await ask(u.username!)).body.available).toBe(false);
    expect((await ask("ab")).body.available).toBe(false);
    expect((await ask("has space")).body.available).toBe(false);
  });

  it("AUTH-15b the 31st username check in a minute returns 429", async () => {
    const headers = ip();
    let last = 0;
    for (let i = 0; i < 31; i++) last = (await run(() => usernameCheck(req("/api/auth/username-check?username=abcdef", { headers })))).status;
    expect(last).toBe(429);
  });
});

describe("email verification", () => {
  it("AUTH-20 a valid token verifies the email once; reusing it fails", async () => {
    const u = await makeUser({ emailVerifiedAt: null });
    await db.emailVerificationToken.create({ data: { userId: u.id, token: "tok1", expiresAt: new Date(Date.now() + 3600_000) } });
    expect((await run(() => verifyEmail(req("/api/auth/verify-email", { json: { token: "tok1" } })))).status).toBe(200);
    expect((await db.user.findUniqueOrThrow({ where: { id: u.id } })).emailVerifiedAt).not.toBeNull();
    expect((await run(() => verifyEmail(req("/api/auth/verify-email", { json: { token: "tok1" } })))).status).toBe(400);
  });

  it("AUTH-21 an expired or unknown token fails", async () => {
    const u = await makeUser({ emailVerifiedAt: null });
    await db.emailVerificationToken.create({ data: { userId: u.id, token: "old", expiresAt: new Date(Date.now() - 1000) } });
    expect((await run(() => verifyEmail(req("/api/auth/verify-email", { json: { token: "old" } })))).status).toBe(400);
    expect((await run(() => verifyEmail(req("/api/auth/verify-email", { json: { token: "made-up" } })))).status).toBe(400);
    expect((await run(() => verifyEmail(req("/api/auth/verify-email", { json: {} })))).status).toBe(400);
    expect((await db.user.findUniqueOrThrow({ where: { id: u.id } })).emailVerifiedAt).toBeNull();
  });

  it("AUTH-22 resending verification replaces the old token, mails the current address, and does nothing when already verified", async () => {
    const u = await makeUser({ emailVerifiedAt: null });
    await db.emailVerificationToken.create({ data: { userId: u.id, token: "first", expiresAt: new Date(Date.now() + 3600_000) } });
    await actAs(u);
    expect((await run(() => sendVerification())).status).toBe(200);
    expect(await db.emailVerificationToken.findUnique({ where: { token: "first" } })).toBeNull();
    expect(mail.at(-1)?.to).toBe(u.email);
    mail.length = 0;
    await db.user.update({ where: { id: u.id }, data: { emailVerifiedAt: new Date() } });
    expect((await run(() => sendVerification())).status).toBe(200);
    expect(mail.length).toBe(0);
  });

  it("AUTH-22b resending verification has a rate limit", async () => {
    const u = await makeUser({ emailVerifiedAt: null });
    await actAs(u);
    const codes: number[] = [];
    for (let i = 0; i < 12; i++) codes.push((await run(() => sendVerification())).status);
    expect(codes).toContain(429);
  });
});

describe("password reset", () => {
  it("AUTH-30 a known and an unknown email get the same answer; only the known one gets mail", async () => {
    const u = await makeUser();
    const a = await run(() => forgot(req("/api/auth/forgot-password", { json: { email: u.email }, headers: ip() })));
    const b = await run(() => forgot(req("/api/auth/forgot-password", { json: { email: "ghost@example.com" }, headers: ip() })));
    expect(a.status).toBe(200);
    expect(b.status).toBe(a.status);
    expect(b.body).toEqual(a.body);
    expect(mail.filter((m) => m.kind === "reset").map((m) => m.to)).toEqual([u.email]);
  });

  async function tokenFor(email: string) {
    await run(() => forgot(req("/api/auth/forgot-password", { json: { email }, headers: ip() })));
    return new URL(mail.filter((m) => m.kind === "reset").at(-1)!.url).searchParams.get("token")!;
  }

  it("AUTH-31 a reset token works once, then fails", async () => {
    const u = await makeUser();
    const token = await tokenFor(u.email);
    expect((await run(() => reset(req("/api/auth/reset-password", { json: { token, password: "brandnew123" }, headers: ip() })))).status).toBe(200);
    expect((await run(() => reset(req("/api/auth/reset-password", { json: { token, password: "another123" }, headers: ip() })))).status).toBe(400);
  });

  it("AUTH-31b an expired reset token fails", async () => {
    const u = await makeUser();
    await db.passwordResetToken.create({ data: { userId: u.id, token: "expired", expiresAt: new Date(Date.now() - 1000) } });
    expect((await run(() => reset(req("/api/auth/reset-password", { json: { token: "expired", password: "brandnew123" }, headers: ip() })))).status).toBe(400);
  });

  it("AUTH-31c asking for a new reset link makes the older link stop working", async () => {
    const u = await makeUser();
    const first = await tokenFor(u.email);
    await tokenFor(u.email);
    expect((await run(() => reset(req("/api/auth/reset-password", { json: { token: first, password: "brandnew123" }, headers: ip() })))).status).toBe(400);
  });

  it("AUTH-32 reset changes the password: new works, old does not", async () => {
    const u = await makeUser();
    const token = await tokenFor(u.email);
    await run(() => reset(req("/api/auth/reset-password", { json: { token, password: "brandnew123" }, headers: ip() })));
    expect((await run(() => login(req("/api/auth/login", { json: { email: u.email, password: "password123" }, headers: ip() })))).status).toBe(401);
    expect((await run(() => login(req("/api/auth/login", { json: { email: u.email, password: "brandnew123" }, headers: ip() })))).status).toBe(200);
  });

  it("AUTH-32b a new password shorter than the registration minimum is refused", async () => {
    const u = await makeUser();
    const token = await tokenFor(u.email);
    expect((await run(() => reset(req("/api/auth/reset-password", { json: { token, password: "short" }, headers: ip() })))).status).toBe(400);
  });

  it("AUTH-32c registration and reset use the same minimum password length", async () => {
    const u = await makeUser();
    const token = await tokenFor(u.email);
    for (const pw of ["abcdefg", "abcdefgh"]) { // 7 characters is refused by both, 8 is accepted by both
      const reg = await run(() => register(req("/api/auth/register", { json: goodReg({ password: pw }), headers: ip() })));
      const fresh = await tokenFor(u.email);
      const rst = await run(() => reset(req("/api/auth/reset-password", { json: { token: fresh, password: pw }, headers: ip() })));
      expect(reg.status === 201).toBe(pw.length >= 8);
      expect(rst.status === 200).toBe(pw.length >= 8);
    }
  });

  it("AUTH-32d changing the password from the profile needs 8 characters too", async () => {
    const u = await makeUser();
    await actAs(u);
    const change = (newPassword: string) => run(() => putProfile(req("/api/profile", { method: "PUT", json: { currentPassword: "password123", newPassword } })));
    expect((await change("abcdefg")).status).toBe(400);
    expect((await change("abcdefgh")).status).toBe(200);
  });

  it("AUTH-33 forgot-password allows 3 per hour and then returns 429", async () => {
    const u = await makeUser();
    const headers = ip();
    const codes: number[] = [];
    for (let i = 0; i < 4; i++) codes.push((await run(() => forgot(req("/api/auth/forgot-password", { json: { email: u.email }, headers })))).status);
    expect(codes).toEqual([200, 200, 200, 429]);
  });

  it("AUTH-33b reset-password allows 10 per 15 minutes and then returns 429", async () => {
    const headers = ip();
    let last = 0;
    for (let i = 0; i < 11; i++) last = (await run(() => reset(req("/api/auth/reset-password", { json: { token: "x", password: "longenough" }, headers })))).status;
    expect(last).toBe(429);
  });
});

describe("session and logout", () => {
  it("AUTH-60 /me returns the user when signed in and 401 when not", async () => {
    const u = await makeUser();
    await actAs(u);
    const ok = await run(() => me());
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ userId: u.id, email: u.email, username: u.username });
    await actAsAnon();
    expect((await run(() => me())).status).toBe(401);
  });

  it("AUTH-61 logout ends the session so protected routes refuse", async () => {
    const u = await makeUser();
    await actAs(u);
    expect((await run(() => teamsList())).status).toBe(200);
    expect((await run(() => logout())).status).toBe(200);
    expect(jar.has("cadwolf_session")).toBe(false);
    expect((await run(() => me())).status).toBe(401);
  });

  it("AUTH-64 the session cookie is httpOnly, sameSite lax, and secure in production", () => {
    expect(sessionOptions.cookieOptions?.httpOnly).toBe(true);
    expect(sessionOptions.cookieOptions?.sameSite).toBe("lax");
    expect(sessionOptions.cookieOptions?.secure).toBe(process.env.NODE_ENV === "production");
  });

  it("AUTH-65 a session for a user who has been deleted is refused", async () => {
    const u = await makeUser();
    await actAs(u);
    await db.user.delete({ where: { id: u.id } });
    expect((await run(() => me())).status).toBe(401);
  });

  it("AUTH-68 a protected route called with no login answers 401, not a server error", async () => {
    await actAsAnon();
    const r = await run(() => teamsList());
    expect(r.status).toBe(401);
  });
});

describe("account: username and email change", () => {
  it("ACCT-01 a valid email-change request sends a link to the new address and leaves the old email in place", async () => {
    const u = await makeUser();
    await actAs(u);
    const r = await run(() => requestEmailChange(req("/api/auth/request-email-change", { json: { newEmail: "fresh@example.com", currentPassword: "password123" } })));
    expect(r.status).toBe(200);
    expect(mail.find((m) => m.kind === "email-change")?.to).toBe("fresh@example.com");
    expect((await db.user.findUniqueOrThrow({ where: { id: u.id } })).email).toBe(u.email);
  });

  it("ACCT-01b wrong password, same email, bad email and an email already in use are refused", async () => {
    const u = await makeUser();
    const other = await makeUser();
    await actAs(u);
    const ask = (json: object) => run(() => requestEmailChange(req("/api/auth/request-email-change", { json })));
    expect((await ask({ newEmail: "x@example.com", currentPassword: "wrong" })).status).toBe(400);
    expect((await ask({ newEmail: u.email, currentPassword: "password123" })).status).toBe(400);
    expect((await ask({ newEmail: "nope", currentPassword: "password123" })).status).toBe(400);
    expect((await ask({ newEmail: other.email, currentPassword: "password123" })).status).toBe(409);
    expect(mail.length).toBe(0);
  });

  it("ACCT-02 confirming changes the email and verifies it; the token works once and a taken address is refused", async () => {
    const u = await makeUser({ emailVerifiedAt: null });
    await db.emailChangeToken.create({ data: { userId: u.id, newEmail: "changed@example.com", token: "chg", expiresAt: new Date(Date.now() + 3600_000) } });
    expect((await run(() => confirmEmailChange(req("/api/auth/confirm-email-change", { json: { token: "chg" } })))).status).toBe(200);
    const after = await db.user.findUniqueOrThrow({ where: { id: u.id } });
    expect(after.email).toBe("changed@example.com");
    expect(after.emailVerifiedAt).not.toBeNull();
    expect((await run(() => confirmEmailChange(req("/api/auth/confirm-email-change", { json: { token: "chg" } })))).status).toBe(400);

    const v = await makeUser();
    const taken = await makeUser();
    await db.emailChangeToken.create({ data: { userId: v.id, newEmail: taken.email, token: "clash", expiresAt: new Date(Date.now() + 3600_000) } });
    expect((await run(() => confirmEmailChange(req("/api/auth/confirm-email-change", { json: { token: "clash" } })))).status).toBe(409);
  });

  it("ACCT-02b an expired email-change token is refused", async () => {
    const u = await makeUser();
    await db.emailChangeToken.create({ data: { userId: u.id, newEmail: "late@example.com", token: "late", expiresAt: new Date(Date.now() - 1000) } });
    expect((await run(() => confirmEmailChange(req("/api/auth/confirm-email-change", { json: { token: "late" } })))).status).toBe(400);
  });

  it("ACCT-04 claiming a username: valid works and creates the workspace; taken and invalid are refused; signed out is 401", async () => {
    const u = await makeUser({ username: null });
    const taken = await makeUser();
    const claim = (username: string) => run(() => claimUsername(req("/api/auth/claim-username", { json: { username } })));
    await actAsAnon();
    expect((await claim("fresh_name")).status).toBe(401);
    await actAs(u);
    expect((await claim("ab")).status).toBe(400);
    expect((await claim("has space")).status).toBe(400);
    expect((await claim(taken.username!)).status).toBe(409);
    expect((await claim("fresh_name")).status).toBe(200);
    expect(await db.file.findFirst({ where: { userId: u.id, fileTypeId: "Workspace" } })).not.toBeNull();
  });
});
