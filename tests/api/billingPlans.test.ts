// What a plan does and does not change, cancelling and failing payments, and what the billing page shows.
import { describe, it, expect } from "vitest";
import { db } from "@/utils/db";
import { readFileSync, readdirSync, statSync } from "fs";
import path from "path";
import { POST as webhook } from "@/app/api/webhook/route";
import { POST as createFile } from "@/app/api/file/route";
import { PUT as putFile } from "@/app/api/file/[id]/route";
import { POST as createComponent } from "@/app/api/component/route";
import { POST as makeVersion } from "@/app/api/file/[id]/versions/route";
import { POST as postComment } from "@/app/api/file/[id]/comments/route";
import { PUT as putPerms } from "@/app/api/file/[id]/permissions/route";
import { POST as checkout } from "@/app/api/stripe/checkout/route";
import { POST as buyCredits } from "@/app/api/stripe/credits/route";
import { POST as createTeam } from "@/app/api/teams/route";
import { POST as invite } from "@/app/api/teams/[id]/invites/route";
import { POST as accept } from "@/app/api/invites/[token]/accept/route";
import { DELETE as removeMember } from "@/app/api/teams/[id]/members/[userId]/route";
import { checkStorageQuota } from "@/utils/storage";
import { measureStorage, storageStatus } from "@/utils/storageUsage";
import BillingPage from "@/app/(app)/billing/page";
import { makeUser, makeFile, makeTeam, setPerm, grant } from "../helpers/factories";
import { actAs } from "../helpers/session";
import { addSub, calls, signedWebhook, subs } from "../helpers/fakeStripe";
import { mail } from "../helpers/mail";
import { req, run, ctx } from "../helpers/call";

const send = (event: { id?: string; type: string; data: { object: unknown } }) => {
  const { payload, header } = signedWebhook(event);
  return run(() => webhook(req("/api/webhook", { text: payload, headers: { "stripe-signature": header } })));
};
const subObj = (over: Record<string, unknown> = {}) => ({
  id: "sub_1", customer: "cus_1", status: "active", metadata: {},
  items: { data: [{ id: "si_1", quantity: 1, price: { id: "price_pro_monthly" } }] }, ...over,
});
const invoice = (id: string, sub = "sub_1", reason = "subscription_cycle") => ({ id, billing_reason: reason, customer: "cus_1", currency: "usd", parent: { subscription_details: { subscription: sub } } });
const tierOf = async (id: number) => (await db.user.findUniqueOrThrow({ where: { id } })).tier;

describe("what a Free account can do (BILL-02)", () => {
  it("BILL-02 a Free account can make every kind of file, blocks, versions, comments, teams and sharing; only pictures need a paid plan", async () => {
    const free = await makeUser();
    expect(free.tier).toBe("free");
    await actAs(free);
    const mk = (fileTypeId: string, name: string, parentId?: number) => run(() => createFile(req("/x", { json: { fileTypeId, name, parentId } })));
    const ws = Number((await mk("Workspace", "W")).body.id);
    for (const t of ["Folder", "Document", "Dataset", "PartTree"]) expect((await mk(t, t, ws)).status, t).toBe(201);
    const doc = Number((await mk("Document", "D2", ws)).body.id);
    expect((await run(() => createComponent(req("/x", { json: { fileId: doc, componentTypeId: 1, content: "{}", order: 0 } })))).status).toBe(201);
    const ds = (await db.file.findFirstOrThrow({ where: { fileTypeId: "Dataset", userId: free.id } })).id;
    expect((await run(() => putFile(req("/x", { method: "PUT", json: { itemData: JSON.stringify({ real: { "0-0": "1" }, size: "1x1" }) } }), ctx({ id: ds })))).status).toBe(200);
    expect((await run(() => makeVersion(req("/x", { method: "POST" }), ctx({ id: doc })))).status).toBe(201);
    expect((await run(() => postComment(req("/x", { json: { body: "hello" } }), ctx({ id: doc })))).status).toBe(201);
    const friend = await makeUser();
    expect((await run(() => putPerms(req("/x", { method: "PUT", json: { grantByEmail: { email: friend.email, level: "edit" } } }), ctx({ id: ws })))).status).toBe(200);
    expect((await run(() => createTeam(req("/api/teams", { json: { name: "My team" } })))).status).toBe(201);
    // Pictures are the one thing a paid plan unlocks.
    expect((await checkStorageQuota(free.id)).allowed).toBe(false);
    for (const tier of ["pro", "business"]) {
      await db.user.update({ where: { id: free.id }, data: { tier } });
      if (tier === "pro") expect((await checkStorageQuota(free.id)).allowed).toBe(true);
    }
  });

  it("BILL-70 nothing but pictures is gated by plan: the plan is read in only a short list of places", () => {
    const roots = ["app", "components", "utils", "lib", "graphs", "agents"];
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        if (name === "node_modules" || name === "__tests__") continue;
        const full = path.join(dir, name);
        if (statSync(full).isDirectory()) { walk(full); continue; }
        if (!/\.(ts|tsx)$/.test(name)) continue;
        const text = readFileSync(full, "utf8");
        if (/\.tier\b|tier\s*[:=]=?=?\s*["']|tier:\s*true|tier\s*===/.test(text)) hits.push(path.relative(process.cwd(), full));
      }
    };
    roots.forEach((r) => walk(path.resolve(process.cwd(), r)));
    expect(hits.sort()).toEqual([
      "app/(app)/billing/page.tsx",
      "app/(app)/document/[...slug]/page.tsx",
      "app/(app)/workspace/[...slug]/page.tsx",
      "app/api/stripe/checkout/route.ts",
      "app/api/webhook/route.ts",
      "components/billing/BillingPageClient.tsx",
      "utils/storage.ts",
      "utils/storageUsage.ts",
    ]);
  });
});

describe("a Business team and its members' own storage (BILL-03)", () => {
  it("BILL-03 members count to the team's pool while on the team and to their own again after they leave", async () => {
    const owner = await makeUser(); const member = await makeUser({ tier: "pro" });
    const team = await makeTeam(owner, [member]);
    await db.team.update({ where: { id: team.id }, data: { tier: "business" } });
    expect(await checkStorageQuota(member.id)).toMatchObject({ allowed: true, trackOn: "team", teamId: team.id });
    await db.teamMember.deleteMany({ where: { teamId: team.id, userId: member.id } });
    expect(await checkStorageQuota(member.id)).toMatchObject({ allowed: true, trackOn: "user" });
    expect((await checkStorageQuota(member.id)).teamId).toBeUndefined();
  });

  it("BILL-64 a Business team's overage counts everyone in the team together; a Pro user's counts only their own", async () => {
    const owner = await makeUser(); const m1 = await makeUser(); const m2 = await makeUser(); const outsider = await makeUser();
    const team = await makeTeam(owner, [m1, m2]);
    await db.team.update({ where: { id: team.id }, data: { tier: "business", stripeSubscriptionId: "sub_biz" } });
    const pic = (userId: number, n: number, slug: string) => db.file.create({ data: { userId, fileTypeId: "Image", name: slug, itemData: "{}", lft: 1, rgt: 2, slug, storageBytes: BigInt(n) * BigInt(1024 ** 3) } });
    await pic(owner.id, 8, "bizimg001"); await pic(m1.id, 8, "bizimg002"); await pic(m2.id, 8, "bizimg003"); await pic(outsider.id, 30, "bizimg004");
    await send({ type: "invoice.created", data: { object: invoice("in_biz", "sub_biz") } });
    const lines = calls.filter((c) => c.method === "invoiceItems.create");
    // 24 GB in the team against 20 GB included: 4 GB over, pictures at $0.25 per GB
    expect(lines.reduce((s, c) => s + (c.args[0] as { amount: number }).amount, 0)).toBe(100);
    const pro = await makeUser({ tier: "pro", stripeSubscriptionId: "sub_pro" });
    await pic(pro.id, 3, "bizimg005");
    await send({ type: "invoice.created", data: { object: invoice("in_pro", "sub_pro") } });
    const proLines = calls.filter((c) => c.method === "invoiceItems.create").slice(lines.length);
    expect(proLines.reduce((s, c) => s + (c.args[0] as { amount: number }).amount, 0)).toBe(25); // 1 GB over 2 GB, at $0.25
    expect(Number((await storageStatus(m1.id))!.used)).toBe(24 * 1024 ** 3);
  });

  it("BILL-63 the same renewal event twice adds the same line with the same idempotency key, so Stripe keeps one", async () => {
    const u = await makeUser({ stripeSubscriptionId: "sub_1", tier: "pro" });
    await db.file.create({ data: { userId: u.id, fileTypeId: "Image", name: "x", itemData: "{}", lft: 1, rgt: 2, slug: "idemimg01", storageBytes: BigInt(4 * 1024 ** 3) } });
    await send({ id: "evt_a", type: "invoice.created", data: { object: invoice("in_idem") } });
    await send({ id: "evt_a", type: "invoice.created", data: { object: invoice("in_idem") } });
    const lines = calls.filter((c) => c.method === "invoiceItems.create");
    expect(lines).toHaveLength(2);
    expect((lines[0].args[1] as { idempotencyKey: string }).idempotencyKey).toBe((lines[1].args[1] as { idempotencyKey: string }).idempotencyKey);
  });
});

describe("cancelling, downgrading and failed payments", () => {
  it("BILL-50 cancelling at the end of the period keeps Pro until Stripe ends the subscription, then Free; the files stay", async () => {
    const u = await makeUser({ stripeSubscriptionId: "sub_1", tier: "pro" });
    const f = await makeFile(u, { name: "keep me" });
    await send({ type: "customer.subscription.updated", data: { object: subObj({ cancel_at_period_end: true }) } });
    expect(await tierOf(u.id)).toBe("pro");
    await send({ type: "customer.subscription.deleted", data: { object: subObj({ status: "canceled" }) } });
    expect(await tierOf(u.id)).toBe("free");
    expect((await db.file.findUniqueOrThrow({ where: { id: f.id } }))).toMatchObject({ name: "keep me", deletedAt: null });
  });

  it("BILL-51 going back to Free locks nothing: files, versions and datasets stay, and quota is the Free one", async () => {
    const u = await makeUser({ stripeSubscriptionId: "sub_1", tier: "pro", storageQuota: BigInt(2 * 1024 ** 3) });
    const doc = await makeFile(u, { name: "d" });
    const ds = await makeFile(u, { fileTypeId: "Dataset", name: "ds", itemData: JSON.stringify({ real: { "0-0": "1" } }) });
    await db.component.create({ data: { fileId: doc.id, componentTypeId: 1, content: "{}", order: 0, itemid: "k" } });
    await send({ type: "customer.subscription.deleted", data: { object: subObj({ status: "canceled" }) } });
    const after = await db.user.findUniqueOrThrow({ where: { id: u.id } });
    expect(after.tier).toBe("free");
    expect(Number(after.storageQuota)).toBe(524_288_000);
    expect(await db.file.count({ where: { userId: u.id, deletedAt: null } })).toBe(2);
    expect(await db.component.count({ where: { fileId: doc.id } })).toBe(1);
    // they can still read and edit what they have
    await actAs(after);
    expect((await run(() => putFile(req("/x", { method: "PUT", json: { name: "renamed" } }), ctx({ id: ds.id })))).status).toBe(200);
    expect(await storageStatus(u.id)).toBeNull(); // no "at your limit" banner for Free
  });

  it("BILL-53 a failed payment keeps access; when Stripe gives up access ends; paying later brings it back", async () => {
    const u = await makeUser({ stripeSubscriptionId: "sub_1", tier: "pro" });
    await send({ type: "customer.subscription.updated", data: { object: subObj({ status: "past_due" }) } });
    expect(await tierOf(u.id)).toBe("pro");
    await send({ type: "customer.subscription.updated", data: { object: subObj({ status: "unpaid" }) } });
    expect(await tierOf(u.id)).toBe("free");
    expect((await db.user.findUniqueOrThrow({ where: { id: u.id } })).stripeSubscriptionId).toBe("sub_1");
    await send({ type: "customer.subscription.updated", data: { object: subObj({ status: "active" }) } });
    expect(await tierOf(u.id)).toBe("pro");
    expect(Number((await db.user.findUniqueOrThrow({ where: { id: u.id } })).storageQuota)).toBe(2 * 1024 ** 3);
  });
});

describe("seats in the database and in Stripe (BILL-48)", () => {
  it("BILL-48 after people join, leave themselves and are removed, the seat count equals what Stripe has", async () => {
    const owner = await makeUser();
    const t = await makeTeam(owner);
    addSub({ id: "sub_biz", priceId: "price_biz_monthly", quantity: 1 });
    await db.team.update({ where: { id: t.id }, data: { stripeSubscriptionId: "sub_biz", tier: "business", seatCount: 1 } });
    const check = async (label: string) => {
      const team = await db.team.findUniqueOrThrow({ where: { id: t.id }, include: { members: true } });
      const billed = Math.max(1, team.members.filter((m) => m.userId !== owner.id).length);
      expect({ label, db: team.seatCount, stripe: subs.get("sub_biz")!.items.data[0].quantity }).toEqual({ label, db: billed, stripe: billed });
    };
    const join = async (u: { id: number; email: string }) => {
      await actAs(owner);
      await run(() => invite(req(`/api/teams/${t.id}/invites`, { json: { email: u.email } }), ctx({ id: t.id })));
      const token = new URL(mail.filter((m) => m.kind === "invite").at(-1)!.url).searchParams.get("token")!;
      await actAs(u as never);
      expect((await run(() => accept(req("/x", { method: "POST" }), ctx({ token })))).status).toBe(200);
    };
    const [a, b, c] = [await makeUser(), await makeUser(), await makeUser()];
    for (const u of [a, b, c]) { await join(u); }
    await check("three joined");
    await actAs(owner);
    await run(() => removeMember(req("/x", { method: "DELETE" }), ctx({ id: t.id, userId: a.id })));
    await check("owner removed one");
    await actAs(b as never);
    await run(() => removeMember(req("/x", { method: "DELETE" }), ctx({ id: t.id, userId: b.id })));
    await check("one left by themselves");
    await join(a);
    await check("a came back");
  });
});

describe("the billing page (BILL-04)", () => {
  const props = async (user: { id: number }) => {
    await actAs(user as never);
    const el = await BillingPage({ searchParams: Promise.resolve({}) });
    return (el as { props: Record<string, any> }).props;
  };

  it("BILL-04 a Free user sees Free and no teams; a Pro user sees Pro", async () => {
    const free = await makeUser(); const pro = await makeUser({ tier: "pro", stripeSubscriptionId: "sub_p", storageQuota: BigInt(2 * 1024 ** 3) });
    expect((await props(free)).user).toMatchObject({ tier: "free", stripeSubscriptionId: null });
    expect((await props(free)).ownedTeams).toEqual([]);
    expect((await props(pro)).user).toMatchObject({ tier: "pro", stripeSubscriptionId: "sub_p", storageQuota: 2 * 1024 ** 3 });
  });

  it("BILL-04b a team owner sees the team's plan and seats; an admin can manage the team's AI credits but sees no payment of the team; a member sees neither", async () => {
    const owner = await makeUser(); const admin = await makeUser(); const member = await makeUser();
    const team = await makeTeam(owner, [admin, member]);
    await db.team.update({ where: { id: team.id }, data: { tier: "business", seatCount: 2, stripeSubscriptionId: "sub_biz" } });
    await db.teamMember.update({ where: { teamId_userId: { teamId: team.id, userId: admin.id } }, data: { role: "admin" } });
    const o = await props(owner);
    expect(o.ownedTeams).toMatchObject([{ id: team.id, tier: "business", seatCount: 2, stripeSubscriptionId: "sub_biz" }]);
    expect(o.teamCredits.find((t: any) => t.teamId === team.id).canManage).toBe(true);
    const a = await props(admin);
    expect(a.ownedTeams).toEqual([]);
    expect(a.teamCredits.find((t: any) => t.teamId === team.id)).toMatchObject({ canManage: true });
    const m = await props(member);
    expect(m.ownedTeams).toEqual([]);
    expect(m.teamCredits.find((t: any) => t.teamId === team.id)).toMatchObject({ canManage: false, members: [] });
    expect(JSON.stringify(m)).not.toMatch(/sub_biz/);
  });
});

describe("the billing page's storage bar (BILL-66)", () => {
  it("BILL-66 the bar shows the same total the invoice and the banner use, for the person and for a team they own", async () => {
    const owner = await makeUser({ tier: "pro" }); const member = await makeUser();
    const team = await makeTeam(owner, [member]);
    await db.team.update({ where: { id: team.id }, data: { tier: "business", storageQuota: BigInt(20 * 1024 ** 3) } });
    const doc = await makeFile(owner);
    await db.component.create({ data: { fileId: doc.id, componentTypeId: 1, content: "x".repeat(1000), order: 0, itemid: "bar1" } });
    await db.file.create({ data: { userId: owner.id, fileTypeId: "Image", name: "p", itemData: "{}", lft: 1, rgt: 2, slug: "barimg001", storageBytes: BigInt(4000) } });
    await db.file.create({ data: { userId: member.id, fileTypeId: "Dataset", name: "d", itemData: "z".repeat(500), lft: 1, rgt: 2, slug: "bardat001" } });
    await actAs(owner);
    const el = await BillingPage({ searchParams: Promise.resolve({}) });
    const p = (el as { props: Record<string, any> }).props;
    expect(p.user.storageUsed).toBe(5000);                       // the owner's own: picture + block
    expect(p.ownedTeams[0].storageUsed).toBe(5500);              // the whole team: plus the member's dataset
    const m = await measureStorage([owner.id]);
    expect(p.user.storageUsed).toBe(Number(m.imageBytes + m.contentBytes));
  });
});

describe("paying needs a verified email (BILL-13)", () => {
  it("BILL-13 an unverified account is refused for a plan and for AI balance, with a plain message; Stripe is not called", async () => {
    const u = await makeUser({ emailVerifiedAt: null });
    await actAs(u);
    for (const call of [
      () => checkout(req("/x", { json: { plan: "pro", interval: "monthly" } })),
      () => checkout(req("/x", { json: { plan: "business", interval: "yearly" } })),
      () => buyCredits(req("/x", { json: { packId: "10" } })),
    ]) {
      const r = await run(call);
      expect(r.status).toBe(403);
      expect(r.body.error).toMatch(/Verify your email/);
    }
    expect(calls).toHaveLength(0);
    expect(await db.team.count({ where: { ownerId: u.id } })).toBe(0);
    await db.user.update({ where: { id: u.id }, data: { emailVerifiedAt: new Date() } });
    expect((await run(() => checkout(req("/x", { json: { plan: "pro", interval: "monthly" } })))).status).toBe(200);
    expect((await run(() => buyCredits(req("/x", { json: { packId: "10" } })))).status).toBe(200);
  });
});
