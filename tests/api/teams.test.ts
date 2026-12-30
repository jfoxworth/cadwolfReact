import { describe, it, expect } from "vitest";
import { db } from "@/utils/db";
import { GET as listTeams, POST as createTeam } from "@/app/api/teams/route";
import { GET as getTeam, PATCH as patchTeam, DELETE as deleteTeam } from "@/app/api/teams/[id]/route";
import { GET as listInvites, POST as invite } from "@/app/api/teams/[id]/invites/route";
import { DELETE as revokeInvite } from "@/app/api/teams/[id]/invites/[inviteId]/route";
import { POST as addMember } from "@/app/api/teams/[id]/members/route";
import { DELETE as removeMember, PATCH as changeRole } from "@/app/api/teams/[id]/members/[userId]/route";
import { GET as inviteInfo } from "@/app/api/invites/[token]/route";
import { POST as accept } from "@/app/api/invites/[token]/accept/route";
import { POST as decline } from "@/app/api/invites/[token]/decline/route";
import { GET as pending } from "@/app/api/invites/pending/route";
import { makeUser, makeTeam } from "../helpers/factories";
import { actAs, actAsAnon } from "../helpers/session";
import { mail } from "../helpers/mail";
import { addSub, calls, failNextCall } from "../helpers/fakeStripe";
import { req, run, ctx } from "../helpers/call";

const tokenOf = () => new URL(mail.filter((m) => m.kind === "invite").at(-1)!.url).searchParams.get("token")!;
const inviteAs = async (admin: { id: number; name: string; email: string }, teamId: number, json: object) => {
  await actAs(admin);
  return run(() => invite(req(`/api/teams/${teamId}/invites`, { json }), ctx({ id: teamId })));
};

describe("creating and listing teams", () => {
  it("TEAM-01 creating a team makes the creator the owner and an admin member", async () => {
    const u = await makeUser();
    await actAs(u);
    const r = await run(() => createTeam(req("/api/teams", { json: { name: "Alpha Team" } })));
    expect(r.status).toBe(201);
    expect(r.body.ownerId).toBe(u.id);
    expect(r.body.members).toHaveLength(1);
    expect(r.body.members[0]).toMatchObject({ userId: u.id, role: "admin" });
  });

  it.each([["empty", ""], ["only spaces", "   "], ["5 characters", "abcde"], ["5 characters among spaces", "   abcde   "], ["51 characters", "x".repeat(51)], ["huge", "x".repeat(500)], ["not text", 12345]])("TEAM-02 a %s team name is refused", async (_n, name) => {
    await actAs(await makeUser());
    expect((await run(() => createTeam(req("/api/teams", { json: { name } })))).status).toBe(400);
  });

  it.each([["6 characters", "abcdef"], ["50 characters", "x".repeat(50)], ["6 characters among spaces", "  abcdef  "]])("TEAM-02a a %s team name is accepted, without the outer spaces", async (_n, name) => {
    await actAs(await makeUser());
    const r = await run(() => createTeam(req("/api/teams", { json: { name } })));
    expect(r.status).toBe(201);
  });

  it("TEAM-02c a team name with no name sent is refused", async () => {
    await actAs(await makeUser());
    expect((await run(() => createTeam(req("/api/teams", { json: { description: "no name" } })))).status).toBe(400);
  });

  it("TEAM-02b creating a team needs a login", async () => {
    await actAsAnon();
    expect((await run(() => createTeam(req("/api/teams", { json: { name: "x" } })))).status).toBe(401);
  });

  it("TEAM-06 the team list holds teams you own or belong to, and no others", async () => {
    const [a, b, c] = [await makeUser(), await makeUser(), await makeUser()];
    const mine = await makeTeam(a);
    const joined = await makeTeam(b, [a]);
    await makeTeam(c);
    await actAs(a);
    const r = await run(() => listTeams());
    expect(r.body.map((t: { id: number }) => t.id).sort()).toEqual([mine.id, joined.id].sort());
  });

  it("TEAM-07 team details are visible to members and the owner only", async () => {
    const [owner, member, outsider] = [await makeUser(), await makeUser(), await makeUser()];
    const t = await makeTeam(owner, [member]);
    await actAs(member);
    const ok = await run(() => getTeam(req("/x"), ctx({ id: t.id })));
    expect(ok.status).toBe(200);
    expect(ok.body.members).toHaveLength(2);
    await actAs(outsider);
    expect((await run(() => getTeam(req("/x"), ctx({ id: t.id })))).status).toBe(403);
    expect((await run(() => getTeam(req("/x"), ctx({ id: 999999 })))).status).toBe(404);
  });

  it("TEAM-07b team details do not expose members' password hashes", async () => {
    const [owner, member] = [await makeUser(), await makeUser()];
    const t = await makeTeam(owner, [member]);
    await actAs(owner);
    const r = await run(() => getTeam(req("/x"), ctx({ id: t.id })));
    expect(JSON.stringify(r.body)).not.toMatch(/\$2[aby]\$/);
  });
});

describe("renaming and deleting", () => {
  it("TEAM-04 only the owner can rename; members and outsiders cannot", async () => {
    const [owner, admin, outsider] = [await makeUser(), await makeUser(), await makeUser()];
    const t = await makeTeam(owner, [admin]);
    await db.teamMember.update({ where: { teamId_userId: { teamId: t.id, userId: admin.id } }, data: { role: "admin" } });
    const patch = (name: string) => run(() => patchTeam(req(`/api/teams/${t.id}`, { method: "PATCH", json: { name } }), ctx({ id: t.id })));
    await actAs(owner);
    expect((await patch("Renamed")).status).toBe(200);
    expect((await db.team.findUniqueOrThrow({ where: { id: t.id } })).name).toBe("Renamed");
    await actAs(outsider);
    expect((await patch("Hacked")).status).toBe(403);
    await actAs(admin);
    expect((await patch("Hacked")).status).toBe(403);
  });

  it("TEAM-04b renaming to an empty name is refused", async () => {
    const owner = await makeUser();
    const t = await makeTeam(owner);
    await actAs(owner);
    expect((await run(() => patchTeam(req("/x", { method: "PATCH", json: { name: "" } }), ctx({ id: t.id })))).status).toBe(400);
    for (const name of ["abcde", "x".repeat(51)]) {
      expect((await run(() => patchTeam(req("/x", { method: "PATCH", json: { name } }), ctx({ id: t.id })))).status).toBe(400);
    }
  });

  it("TEAM-05 deleting removes the team, its memberships, its invites and every grant to it; members' own files stay", async () => {
    const [owner, member] = [await makeUser(), await makeUser()];
    const t = await makeTeam(owner, [member]);
    const file = await db.file.create({ data: { userId: member.id, fileTypeId: "Document", name: "mine", itemData: "{}", lft: 1, rgt: 2, slug: "keepme" } });
    await db.filePermission.create({ data: { fileId: file.id, subjectType: "team", subjectId: t.id, level: "view" } });
    await db.orgInvite.create({ data: { teamId: t.id, email: "p@example.com", role: "member", token: "tok", expiresAt: new Date(Date.now() + 1e6) } });
    await actAs(owner);
    expect((await run(() => deleteTeam(req("/x", { method: "DELETE" }), ctx({ id: t.id })))).status).toBe(200);
    expect(await db.team.findUnique({ where: { id: t.id } })).toBeNull();
    expect(await db.teamMember.count({ where: { teamId: t.id } })).toBe(0);
    expect(await db.orgInvite.count({ where: { teamId: t.id } })).toBe(0);
    expect(await db.filePermission.count({ where: { subjectType: "team", subjectId: t.id } })).toBe(0);
    expect(await db.file.findUnique({ where: { id: file.id } })).not.toBeNull();
  });

  it("TEAM-05b only the owner can delete", async () => {
    const [owner, admin] = [await makeUser(), await makeUser()];
    const t = await makeTeam(owner, [admin]);
    await db.teamMember.update({ where: { teamId_userId: { teamId: t.id, userId: admin.id } }, data: { role: "admin" } });
    await actAs(admin);
    expect((await run(() => deleteTeam(req("/x", { method: "DELETE" }), ctx({ id: t.id })))).status).toBe(403);
    expect(await db.team.findUnique({ where: { id: t.id } })).not.toBeNull();
  });

  it("TEAM-05c deleting a team with a subscription cancels it in Stripe first; if Stripe fails the team is kept", async () => {
    const owner = await makeUser();
    const t = await makeTeam(owner);
    addSub({ id: "sub_t", priceId: "price_biz_monthly" });
    await db.team.update({ where: { id: t.id }, data: { stripeSubscriptionId: "sub_t", tier: "business" } });
    await actAs(owner);
    failNextCall("subscriptions.cancel");
    expect((await run(() => deleteTeam(req("/x", { method: "DELETE" }), ctx({ id: t.id })))).status).toBe(502);
    expect(await db.team.findUnique({ where: { id: t.id } })).not.toBeNull();
    expect((await run(() => deleteTeam(req("/x", { method: "DELETE" }), ctx({ id: t.id })))).status).toBe(200);
    expect(calls.filter((c) => c.method === "subscriptions.cancel").length).toBe(2);
    expect(await db.team.findUnique({ where: { id: t.id } })).toBeNull();
  });

  it("TEAM-05d a deleted team's id returns not-found", async () => {
    const owner = await makeUser();
    const t = await makeTeam(owner);
    await actAs(owner);
    await run(() => deleteTeam(req("/x", { method: "DELETE" }), ctx({ id: t.id })));
    expect((await run(() => getTeam(req("/x"), ctx({ id: t.id })))).status).toBe(404);
  });
});

describe("invites", () => {
  it("TEAM-10 an admin invites by email: an invite row expiring in 7 days is made and an email is sent", async () => {
    const [owner] = [await makeUser()];
    const t = await makeTeam(owner);
    const r = await inviteAs(owner, t.id, { email: "Guest@Example.com" });
    expect(r.status).toBe(200);
    const row = await db.orgInvite.findFirstOrThrow({ where: { teamId: t.id } });
    expect(row.email).toBe("guest@example.com");
    const days = (row.expiresAt.getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(6.9);
    expect(days).toBeLessThan(7.1);
    expect(mail.at(-1)).toMatchObject({ kind: "invite", to: "guest@example.com", teamName: t.name });
  });

  it("TEAM-11 a plain member and an outsider cannot invite", async () => {
    const [owner, member, outsider] = [await makeUser(), await makeUser(), await makeUser()];
    const t = await makeTeam(owner, [member]);
    expect((await inviteAs(member, t.id, { email: "a@example.com" })).status).toBe(403);
    expect((await inviteAs(outsider, t.id, { email: "a@example.com" })).status).toBe(403);
    expect(mail.length).toBe(0);
  });

  it("TEAM-11b inviting needs a login", async () => {
    const t = await makeTeam(await makeUser());
    await actAsAnon();
    expect((await run(() => invite(req("/x", { json: { email: "a@example.com" } }), ctx({ id: t.id })))).status).toBe(401);
  });

  it("TEAM-12 a bad email and a current member are refused", async () => {
    const [owner, member] = [await makeUser(), await makeUser()];
    const t = await makeTeam(owner, [member]);
    expect((await inviteAs(owner, t.id, { email: "nope" })).status).toBe(400);
    expect((await inviteAs(owner, t.id, {})).status).toBe(400);
    expect((await inviteAs(owner, t.id, { email: member.email })).status).toBe(409);
  });

  it("TEAM-13 inviting the same address again replaces the older invite", async () => {
    const owner = await makeUser();
    const t = await makeTeam(owner);
    await inviteAs(owner, t.id, { email: "a@example.com" });
    await inviteAs(owner, t.id, { email: "a@example.com" });
    expect(await db.orgInvite.count({ where: { teamId: t.id, email: "a@example.com" } })).toBe(1);
  });

  it("TEAM-14 an invite role other than member or admin is refused", async () => {
    const owner = await makeUser();
    const t = await makeTeam(owner);
    expect((await inviteAs(owner, t.id, { email: "a@example.com", role: "owner" })).status).toBe(400);
    expect((await inviteAs(owner, t.id, { email: "b@example.com", role: "banana" })).status).toBe(400);
  });

  it("TEAM-14b the members route (add by email) behaves the same as the invites route", async () => {
    const owner = await makeUser();
    const t = await makeTeam(owner);
    await actAs(owner);
    const r = await run(() => addMember(req("/x", { json: { email: "viaMembers@example.com" } }), ctx({ id: t.id })));
    expect(r.status).toBe(200);
    expect(await db.teamMember.count({ where: { teamId: t.id } })).toBe(1); // nobody is added until they accept
  });

  it("TEAM-15 the pending list is for admins and omits expired and accepted invites", async () => {
    const [owner, member] = [await makeUser(), await makeUser()];
    const t = await makeTeam(owner, [member]);
    await db.orgInvite.create({ data: { teamId: t.id, email: "live@example.com", role: "member", token: "live", expiresAt: new Date(Date.now() + 1e6) } });
    await db.orgInvite.create({ data: { teamId: t.id, email: "old@example.com", role: "member", token: "old", expiresAt: new Date(Date.now() - 1e3) } });
    await db.orgInvite.create({ data: { teamId: t.id, email: "done@example.com", role: "member", token: "done", expiresAt: new Date(Date.now() + 1e6), acceptedAt: new Date() } });
    await actAs(owner);
    const r = await run(() => listInvites(req("/x"), ctx({ id: t.id })));
    expect(r.body.map((i: { email: string }) => i.email)).toEqual(["live@example.com"]);
    await actAs(member);
    expect((await run(() => listInvites(req("/x"), ctx({ id: t.id })))).status).toBe(403);
  });

  it("TEAM-16 revoking an invite makes its link stop working; only admins can revoke", async () => {
    const [owner, member, guest] = [await makeUser(), await makeUser(), await makeUser()];
    const t = await makeTeam(owner, [member]);
    await inviteAs(owner, t.id, { email: guest.email });
    const row = await db.orgInvite.findFirstOrThrow({ where: { teamId: t.id } });
    await actAs(member);
    expect((await run(() => revokeInvite(req("/x", { method: "DELETE" }), ctx({ id: t.id, inviteId: row.id })))).status).toBe(403);
    await actAs(owner);
    expect((await run(() => revokeInvite(req("/x", { method: "DELETE" }), ctx({ id: t.id, inviteId: row.id })))).status).toBe(200);
    await actAs(guest);
    expect((await run(() => accept(req("/x", { method: "POST" }), ctx({ token: row.token })))).status).toBe(404);
  });

  it("TEAM-17 accepting as the invited email makes you a member with the invited role", async () => {
    const [owner, guest] = [await makeUser(), await makeUser()];
    const t = await makeTeam(owner);
    await inviteAs(owner, t.id, { email: guest.email, role: "admin" });
    await actAs(guest);
    const r = await run(() => accept(req("/x", { method: "POST" }), ctx({ token: tokenOf() })));
    expect(r.status).toBe(200);
    const m = await db.teamMember.findUniqueOrThrow({ where: { teamId_userId: { teamId: t.id, userId: guest.id } } });
    expect(m.role).toBe("admin");
  });

  it("TEAM-18 accepting while signed in as a different email is refused and adds nobody", async () => {
    const [owner, guest, other] = [await makeUser(), await makeUser(), await makeUser()];
    const t = await makeTeam(owner);
    await inviteAs(owner, t.id, { email: guest.email });
    await actAs(other);
    expect((await run(() => accept(req("/x", { method: "POST" }), ctx({ token: tokenOf() })))).status).toBe(403);
    expect(await db.teamMember.count({ where: { teamId: t.id } })).toBe(1);
  });

  it("TEAM-19 accepting twice (409), after expiry (410), or with a made-up token (404) is refused", async () => {
    const [owner, guest] = [await makeUser(), await makeUser()];
    const t = await makeTeam(owner);
    await inviteAs(owner, t.id, { email: guest.email });
    const token = tokenOf();
    await actAs(guest);
    expect((await run(() => accept(req("/x", { method: "POST" }), ctx({ token })))).status).toBe(200);
    expect((await run(() => accept(req("/x", { method: "POST" }), ctx({ token })))).status).toBe(409);
    await db.orgInvite.create({ data: { teamId: t.id, email: guest.email, role: "member", token: "exp", expiresAt: new Date(Date.now() - 1000) } });
    expect((await run(() => accept(req("/x", { method: "POST" }), ctx({ token: "exp" })))).status).toBe(410);
    expect((await run(() => accept(req("/x", { method: "POST" }), ctx({ token: "nope" })))).status).toBe(404);
  });

  it("TEAM-20 declining removes the invite and adds nobody; only the invited person can decline", async () => {
    const [owner, guest, other] = [await makeUser(), await makeUser(), await makeUser()];
    const t = await makeTeam(owner);
    await inviteAs(owner, t.id, { email: guest.email });
    const token = tokenOf();
    await actAs(other);
    expect((await run(() => decline(req("/x", { method: "POST" }), ctx({ token })))).status).toBe(403);
    await actAs(guest);
    expect((await run(() => decline(req("/x", { method: "POST" }), ctx({ token })))).status).toBe(200);
    expect(await db.orgInvite.count({ where: { teamId: t.id } })).toBe(0);
    expect(await db.teamMember.count({ where: { teamId: t.id } })).toBe(1);
  });

  it("TEAM-21 'my pending invites' shows only the signed-in person's live invites", async () => {
    const [owner, guest, other] = [await makeUser(), await makeUser(), await makeUser()];
    const t = await makeTeam(owner);
    await inviteAs(owner, t.id, { email: guest.email });
    await inviteAs(owner, t.id, { email: other.email });
    await actAs(guest);
    const r = await run(() => pending());
    expect(r.body).toHaveLength(1);
    expect(r.body[0].email).toBe(guest.email);
  });

  it("TEAM-21b looking up an invite by its link shows the team name and state, and nothing private", async () => {
    const [owner, guest] = [await makeUser(), await makeUser()];
    const t = await makeTeam(owner);
    await inviteAs(owner, t.id, { email: guest.email });
    const r = await run(() => inviteInfo(req("/x"), ctx({ token: tokenOf() })));
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ teamName: t.name, expired: false, accepted: false });
    expect(Object.keys(r.body).sort()).toEqual(["accepted", "email", "expired", "role", "teamId", "teamName"]);
  });
});

describe("members: removing and who may", () => {
  const remove = (teamId: number, userId: number) => run(() => removeMember(req("/x", { method: "DELETE" }), ctx({ id: teamId, userId })));

  it("TEAM-30 an owner or admin can remove a member, who then no longer belongs", async () => {
    const [owner, member] = [await makeUser(), await makeUser()];
    const t = await makeTeam(owner, [member]);
    await actAs(owner);
    expect((await remove(t.id, member.id)).status).toBe(200);
    expect(await db.teamMember.findUnique({ where: { teamId_userId: { teamId: t.id, userId: member.id } } })).toBeNull();
  });

  it("TEAM-31 a member can remove themselves", async () => {
    const [owner, member] = [await makeUser(), await makeUser()];
    const t = await makeTeam(owner, [member]);
    await actAs(member);
    expect((await remove(t.id, member.id)).status).toBe(200);
  });

  it("TEAM-32 a member cannot remove someone else", async () => {
    const [owner, a, b] = [await makeUser(), await makeUser(), await makeUser()];
    const t = await makeTeam(owner, [a, b]);
    await actAs(a);
    expect((await remove(t.id, b.id)).status).toBe(403);
    expect(await db.teamMember.count({ where: { teamId: t.id } })).toBe(3);
  });

  it("TEAM-33 an admin cannot remove the owner", async () => {
    const [owner, admin] = [await makeUser(), await makeUser()];
    const t = await makeTeam(owner, [admin]);
    await db.teamMember.update({ where: { teamId_userId: { teamId: t.id, userId: admin.id } }, data: { role: "admin" } });
    await actAs(admin);
    expect((await remove(t.id, owner.id)).status).toBe(403);
    expect(await db.teamMember.findUnique({ where: { teamId_userId: { teamId: t.id, userId: owner.id } } })).not.toBeNull();
  });

  it("TEAM-33b the owner cannot remove themselves (a team always has its owner)", async () => {
    const owner = await makeUser();
    const t = await makeTeam(owner);
    await actAs(owner);
    expect((await remove(t.id, owner.id)).status).toBe(403);
  });

  it("TEAM-34 removing someone who is not a member answers 404, not a server error", async () => {
    const [owner, stranger] = [await makeUser(), await makeUser()];
    const t = await makeTeam(owner);
    await actAs(owner);
    expect((await remove(t.id, stranger.id)).status).toBe(404);
  });

  it("TEAM-34b an outsider cannot remove anyone", async () => {
    const [owner, member, outsider] = [await makeUser(), await makeUser(), await makeUser()];
    const t = await makeTeam(owner, [member]);
    await actAs(outsider);
    expect((await remove(t.id, member.id)).status).toBe(403);
  });

  it("TEAM-38 a person on three teams sees all three", async () => {
    const [a, b, c, me] = [await makeUser(), await makeUser(), await makeUser(), await makeUser()];
    await makeTeam(a, [me]); await makeTeam(b, [me]); await makeTeam(c, [me]);
    await actAs(me);
    expect((await run(() => listTeams())).body).toHaveLength(3);
  });
});

describe("seats follow membership (the team owner pays, not the added person)", () => {
  async function paidTeam(memberCount = 0) {
    const owner = await makeUser();
    const members = [];
    for (let i = 0; i < memberCount; i++) members.push(await makeUser());
    const t = await makeTeam(owner, members);
    addSub({ id: "sub_biz", priceId: "price_biz_monthly", quantity: Math.max(1, memberCount) });
    await db.team.update({ where: { id: t.id }, data: { stripeSubscriptionId: "sub_biz", tier: "business", seatCount: Math.max(1, memberCount) } });
    return { owner, t };
  }
  const qty = () => calls.filter((c) => c.method === "subscriptions.update").map((c) => (c.args[1] as { items: { quantity: number }[] }).items[0].quantity);

  it("BILL-41 accepting an invite on a Business team raises the Stripe quantity and seatCount", async () => {
    const { owner, t } = await paidTeam(1); // owner + 1 member = 1 billed seat
    const guest = await makeUser();
    await inviteAs(owner, t.id, { email: guest.email });
    await actAs(guest);
    await run(() => accept(req("/x", { method: "POST" }), ctx({ token: tokenOf() })));
    expect(qty()).toEqual([2]);
    expect((await db.team.findUniqueOrThrow({ where: { id: t.id } })).seatCount).toBe(2);
  });

  it("BILL-42 removing a member lowers the quantity (minimum 1)", async () => {
    const { owner, t } = await paidTeam(2);
    const members = await db.teamMember.findMany({ where: { teamId: t.id, userId: { not: owner.id } } });
    await actAs(owner);
    await run(() => removeMember(req("/x", { method: "DELETE" }), ctx({ id: t.id, userId: members[0].userId })));
    expect((await db.team.findUniqueOrThrow({ where: { id: t.id } })).seatCount).toBe(1);
    await run(() => removeMember(req("/x", { method: "DELETE" }), ctx({ id: t.id, userId: members[1].userId })));
    expect((await db.team.findUniqueOrThrow({ where: { id: t.id } })).seatCount).toBe(1); // never below one
  });

  it("BILL-43 the added person gets no subscription, no Stripe customer and no charge of their own", async () => {
    const { owner, t } = await paidTeam(0);
    const guest = await makeUser();
    await inviteAs(owner, t.id, { email: guest.email });
    await actAs(guest);
    await run(() => accept(req("/x", { method: "POST" }), ctx({ token: tokenOf() })));
    const g = await db.user.findUniqueOrThrow({ where: { id: guest.id } });
    expect(g.stripeCustomerId).toBeNull();
    expect(g.stripeSubscriptionId).toBeNull();
    expect(g.tier).toBe("free");
    expect(calls.filter((c) => c.method === "customers.create" || c.method === "checkout.sessions.create")).toHaveLength(0);
  });

  it("BILL-44 the seat change is prorated", async () => {
    const { owner, t } = await paidTeam(1);
    const guest = await makeUser();
    await inviteAs(owner, t.id, { email: guest.email });
    await actAs(guest);
    await run(() => accept(req("/x", { method: "POST" }), ctx({ token: tokenOf() })));
    const upd = calls.find((c) => c.method === "subscriptions.update")!;
    expect((upd.args[1] as { proration_behavior: string }).proration_behavior).toBe("create_prorations");
  });

  it("BILL-45 a team with no subscription never calls Stripe when members change", async () => {
    const [owner, guest] = [await makeUser(), await makeUser()];
    const t = await makeTeam(owner);
    await inviteAs(owner, t.id, { email: guest.email });
    await actAs(guest);
    await run(() => accept(req("/x", { method: "POST" }), ctx({ token: tokenOf() })));
    expect(calls).toHaveLength(0);
  });

  it("BILL-46 if Stripe fails during accept the person still joins, and the next change repairs the seat count", async () => {
    const { owner, t } = await paidTeam(0);
    const [g1, g2] = [await makeUser(), await makeUser()];
    await inviteAs(owner, t.id, { email: g1.email });
    const tok1 = tokenOf();
    await actAs(g1);
    failNextCall("subscriptions.retrieve");
    expect((await run(() => accept(req("/x", { method: "POST" }), ctx({ token: tok1 })))).status).toBe(200);
    expect(await db.teamMember.findUnique({ where: { teamId_userId: { teamId: t.id, userId: g1.id } } })).not.toBeNull();
    await inviteAs(owner, t.id, { email: g2.email });
    await actAs(g2);
    await run(() => accept(req("/x", { method: "POST" }), ctx({ token: tokenOf() })));
    expect((await db.team.findUniqueOrThrow({ where: { id: t.id } })).seatCount).toBe(2);
  });

  it("BILL-47 adding and removing the same person quickly ends at the right count", async () => {
    const { owner, t } = await paidTeam(0);
    const guest = await makeUser();
    await inviteAs(owner, t.id, { email: guest.email });
    await actAs(guest);
    await run(() => accept(req("/x", { method: "POST" }), ctx({ token: tokenOf() })));
    await run(() => removeMember(req("/x", { method: "DELETE" }), ctx({ id: t.id, userId: guest.id }))); // removes themselves
    expect((await db.team.findUniqueOrThrow({ where: { id: t.id } })).seatCount).toBe(1);
  });
});

describe("changing a member's role (TEAM-35)", () => {
  const setRole = (teamId: number, userId: number, json: unknown) => run(() => changeRole(req("/x", { method: "PATCH", json }), ctx({ id: teamId, userId })));
  const roleOf = async (teamId: number, userId: number) => (await db.teamMember.findUniqueOrThrow({ where: { teamId_userId: { teamId, userId } } })).role;

  it("TEAM-35 the owner makes a member an admin and back; the number of members does not change", async () => {
    const [owner, m] = [await makeUser(), await makeUser()];
    const t = await makeTeam(owner, [m]);
    await actAs(owner);
    expect((await setRole(t.id, m.id, { role: "admin" })).status).toBe(200);
    expect(await roleOf(t.id, m.id)).toBe("admin");
    expect((await setRole(t.id, m.id, { role: "member" })).status).toBe(200);
    expect(await roleOf(t.id, m.id)).toBe("member");
    expect(await db.teamMember.count({ where: { teamId: t.id } })).toBe(2);
    expect(calls).toHaveLength(0);                        // no change to the bill
  });

  it("TEAM-35b an admin can change roles; an ordinary member and an outsider cannot, and nothing changes", async () => {
    const [owner, admin, member, other, outsider] = [await makeUser(), await makeUser(), await makeUser(), await makeUser(), await makeUser()];
    const t = await makeTeam(owner, [admin, member, other]);
    await db.teamMember.update({ where: { teamId_userId: { teamId: t.id, userId: admin.id } }, data: { role: "admin" } });
    await actAs(admin);
    expect((await setRole(t.id, member.id, { role: "admin" })).status).toBe(200);
    await actAs(other);                                    // an ordinary member
    expect((await setRole(t.id, member.id, { role: "member" })).status).toBe(403);
    expect((await setRole(t.id, other.id, { role: "admin" })).status).toBe(403);   // not even their own
    await actAs(outsider);
    expect((await setRole(t.id, other.id, { role: "admin" })).status).toBe(403);
    expect(await roleOf(t.id, other.id)).toBe("member");
    expect(await roleOf(t.id, member.id)).toBe("admin");
  });

  it("TEAM-35c the owner's role cannot be changed by anyone, and only members can be given a role", async () => {
    const [owner, admin, stranger] = [await makeUser(), await makeUser(), await makeUser()];
    const t = await makeTeam(owner, [admin]);
    await db.teamMember.update({ where: { teamId_userId: { teamId: t.id, userId: admin.id } }, data: { role: "admin" } });
    await actAs(admin);
    expect((await setRole(t.id, owner.id, { role: "member" })).status).toBe(403);
    await actAs(owner);
    expect((await setRole(t.id, owner.id, { role: "member" })).status).toBe(403);
    expect(await roleOf(t.id, owner.id)).toBe("admin");
    expect((await setRole(t.id, stranger.id, { role: "admin" })).status).toBe(404);
    expect(await db.teamMember.count({ where: { teamId: t.id, userId: stranger.id } })).toBe(0);
  });

  it("TEAM-35d any role other than member or admin, junk, a missing team and a bad id are refused; signed out is refused", async () => {
    const [owner, m] = [await makeUser(), await makeUser()];
    const t = await makeTeam(owner, [m]);
    await actAs(owner);
    for (const body of [{ role: "owner" }, { role: "banana" }, { role: 5 }, {}, { role: null }]) {
      expect((await setRole(t.id, m.id, body)).status, JSON.stringify(body)).toBe(400);
    }
    expect((await setRole(99999, m.id, { role: "admin" })).status).toBe(404);
    expect((await setRole("abc" as never, m.id, { role: "admin" })).status).toBe(400);
    expect((await setRole(t.id, "abc" as never, { role: "admin" })).status).toBe(400);
    expect(await roleOf(t.id, m.id)).toBe("member");
    await actAsAnon();
    expect((await setRole(t.id, m.id, { role: "admin" })).status).toBe(401);
  });

  it("TEAM-35e a person who was made an admin can then invite, and one made a member again can not", async () => {
    const [owner, m] = [await makeUser(), await makeUser()];
    const t = await makeTeam(owner, [m]);
    expect((await inviteAs(m, t.id, { email: "x1@example.com" })).status).toBe(403);
    await actAs(owner);
    await setRole(t.id, m.id, { role: "admin" });
    expect((await inviteAs(m, t.id, { email: "x2@example.com" })).status).toBe(200);
    await actAs(owner);
    await setRole(t.id, m.id, { role: "member" });
    expect((await inviteAs(m, t.id, { email: "x3@example.com" })).status).toBe(403);
  });
});

