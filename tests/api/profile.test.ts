import { describe, it, expect } from "vitest";
import { db } from "@/utils/db";
import { GET as getProfile, PUT as putProfile } from "@/app/api/profile/route";
import { makeUser } from "../helpers/factories";
import { actAs, actAsAnon } from "../helpers/session";
import { req, run } from "../helpers/call";

const put = (json: unknown) => run(() => putProfile(req("/api/profile", { method: "PUT", json })));
const row = (id: number) => db.user.findUniqueOrThrow({ where: { id } });

describe("changing your own profile", () => {
  it("ACCT-03 name and the optional fields are saved and shown by GET; an empty optional field is cleared", async () => {
    const u = await makeUser();
    await actAs(u);
    const r = await put({ name: "New Name", title: "Engineer", bio: "Hello", organization: "Org", location: "Here", website: "https://example.com", phone: "123" });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ name: "New Name", title: "Engineer", organization: "Org" });
    expect((await run(() => getProfile())).body).toMatchObject({ name: "New Name", bio: "Hello", phone: "123" });
    expect((await put({ title: "", bio: "" })).status).toBe(200);
    const after = await row(u.id);
    expect(after.title).toBeNull();
    expect(after.bio).toBeNull();
    expect(after.name).toBe("New Name");
  });

  it("ACCT-03b you must be signed in; nothing is changed without it", async () => {
    const u = await makeUser();
    await actAsAnon();
    expect((await put({ name: "Hacked" })).status).toBe(401);
    expect((await run(() => getProfile())).status).toBe(401);
    expect((await row(u.id)).name).toBe(u.name);
  });

  it("ACCT-03c a username may use letters, numbers, underscore and hyphen only; a taken one is refused with 409, your own can be saved again, and an empty one clears it", async () => {
    const [a, b] = [await makeUser(), await makeUser()];
    await actAs(a);
    for (const bad of ["has space", "semi;colon", "dot.name", "ünï", "a/b", "<b>"]) expect((await put({ username: bad })).status, bad).toBe(400);
    expect((await put({ username: "Good_name-1" })).status).toBe(200);
    expect((await put({ username: "Good_name-1" })).status).toBe(200);
    await actAs(b);
    expect((await put({ username: "Good_name-1" })).status).toBe(409);
    expect((await row(b.id)).username).toBe(b.username);
    await actAs(a);
    expect((await put({ username: "" })).status).toBe(200);
    expect((await row(a.id)).username).toBeNull();
  });

  it("ACCT-03d a username that differs only in letter case counts as taken", async () => {
    const [a, b] = [await makeUser({ username: "CaseName" }), await makeUser()];
    await actAs(b);
    const r = await put({ username: "casename" });
    expect(r.status).toBe(409);
    expect((await row(a.id)).username).toBe("CaseName");
  });

  it("ACCT-03e fields that are not text are refused and nothing is saved", async () => {
    const u = await makeUser();
    await actAs(u);
    for (const body of [{ name: 5 }, { bio: ["x"] }, { username: {} }, { aiModel: 3 }, { newPassword: 12345678 }]) {
      expect((await put(body)).status, JSON.stringify(body)).toBe(400);
    }
    expect((await row(u.id)).name).toBe(u.name);
  });

  it("ACCT-03f the body cannot change the plan, the email, the id, or the storage numbers", async () => {
    const u = await makeUser();
    await actAs(u);
    const r = await put({ name: "Ok", tier: "business", email: "other@example.com", id: 9999, storageQuota: 999999999, emailVerifiedAt: null, isAdmin: true });
    expect(r.status).toBe(200);
    const after = await row(u.id);
    expect(after.tier).toBe(u.tier);
    expect(after.email).toBe(u.email);
    expect(after.id).toBe(u.id);
    expect(after.storageQuota).toEqual(u.storageQuota);
    expect(after.emailVerifiedAt).not.toBeNull();
  });

  it("ACCT-03g the AI company, model and effort: a known set is saved, and unknown or mismatched ones are refused without changing the saved choice", async () => {
    const u = await makeUser();
    await actAs(u);
    expect((await put({ aiProvider: "anthropic", aiModel: "sonnet", aiEffort: "high" })).status).toBe(200);
    expect(await row(u.id)).toMatchObject({ aiProvider: "anthropic", aiModel: "sonnet", aiEffort: "high" });
    for (const body of [{ aiProvider: "nobody", aiModel: "sonnet" }, { aiProvider: "anthropic", aiModel: "gpt-9" }, { aiProvider: "openai", aiModel: "sonnet" }, { aiModel: "not-a-model" }, { aiEffort: "extreme" }]) {
      expect((await put(body)).status, JSON.stringify(body)).toBe(400);
    }
    expect(await row(u.id)).toMatchObject({ aiProvider: "anthropic", aiModel: "sonnet", aiEffort: "high" });
  });

  it("ACCT-03i a username must be 3 to 30 characters, and one that matches another once case, underscore and hyphen are ignored is taken", async () => {
    const [a, b] = [await makeUser({ username: "Jo_Smith" }), await makeUser()];
    await actAs(b);
    for (const bad of ["ab", "x".repeat(31)]) expect((await put({ username: bad })).status, bad).toBe(400);
    for (const same of ["josmith", "JO-SMITH", "jo_smith"]) expect((await put({ username: same })).status, same).toBe(409);
    expect((await put({ username: "  fine-name  " })).status).toBe(200);
    expect((await row(b.id)).username).toBe("fine-name");
    expect((await row(a.id)).username).toBe("Jo_Smith");
  });

  it("ACCT-03h a password change needs the current password and 8 characters", async () => {
    const u = await makeUser();
    await actAs(u);
    expect((await put({ newPassword: "abcdefgh" })).status).toBe(400);
    expect((await put({ currentPassword: "wrong-password", newPassword: "abcdefgh" })).status).toBe(400);
    expect((await put({ currentPassword: "password123", newPassword: "abcdefgh" })).status).toBe(200);
  });

  it("ACCT-03j each text field has a limit, and the name cannot be empty; a value at the limit is accepted", async () => {
    const u = await makeUser();
    await actAs(u);
    const limits: Record<string, number> = { name: 100, title: 100, organization: 150, location: 150, phone: 40, website: 300, photoUrl: 500, bio: 2000 };
    for (const [key, max] of Object.entries(limits)) {
      expect((await put({ [key]: "x".repeat(max + 1) })).status, `${key} over`).toBe(400);
      expect((await put({ [key]: "x".repeat(max) })).status, `${key} at the limit`).toBe(200);
    }
    expect((await put({ name: "   " })).status).toBe(400);
    expect((await put({ name: "" })).status).toBe(400);
    expect((await row(u.id)).name).toBe("x".repeat(100));
  });
});
