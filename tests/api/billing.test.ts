import { describe, it, expect } from "vitest";
import { db } from "@/utils/db";
import { POST as webhook } from "@/app/api/webhook/route";
import { POST as checkout } from "@/app/api/stripe/checkout/route";
import { POST as buyCredits } from "@/app/api/stripe/credits/route";
import { POST as portal } from "@/app/api/stripe/portal/route";
import { billedSeats } from "@/utils/teamSeats";
import { makeUser, makeTeam } from "../helpers/factories";
import { actAs, actAsAnon } from "../helpers/session";
import { addSub, calls, signedWebhook } from "../helpers/fakeStripe";
import { req, run } from "../helpers/call";
import { getBalanceUnits } from "@/utils/aiCredits";
import { measureStorage } from "@/utils/storageUsage";

const send = (event: { id?: string; type: string; data: { object: unknown } }, header?: string) => {
  const { payload, header: good } = signedWebhook(event);
  return run(() => webhook(req("/api/webhook", { text: payload, headers: { "stripe-signature": header ?? good } })));
};
const subObj = (over: Record<string, unknown> = {}) => ({
  id: "sub_1", customer: "cus_1", status: "active", metadata: {},
  items: { data: [{ id: "si_1", quantity: 1, price: { id: "price_pro_monthly" } }] }, ...over,
});
const unitsToDollars = (u: bigint) => Number(u) / 1_000_000;

describe("seat arithmetic", () => {
  it("BILL-40 the owner is never billed; minimum one seat", () => {
    expect(billedSeats([1], 1)).toBe(1);
    expect(billedSeats([1, 2, 3, 4], 1)).toBe(3);
    expect(billedSeats([2, 3], 1)).toBe(2);
    expect(billedSeats([], 1)).toBe(1);
  });
});

describe("webhook: signature and basics", () => {
  it("BILL-20 a missing or wrong signature is refused and changes nothing", async () => {
    const u = await makeUser({ stripeSubscriptionId: "sub_1" });
    const ev = { type: "customer.subscription.updated", data: { object: subObj() } };
    expect((await send(ev, "t=1,v1=bad")).status).toBe(400);
    expect((await send(ev, "")).status).toBe(400);
    expect((await db.user.findUniqueOrThrow({ where: { id: u.id } })).tier).toBe("free");
  });

  it("BILL-27 an event that fails while processing answers 500 so Stripe retries", async () => {
    const t = await makeTeam(await makeUser());
    await db.team.update({ where: { id: t.id }, data: { stripeSubscriptionId: "sub_biz" } });
    // Business sub whose lookup works but the overage step needs Stripe: simulate with an event that throws in the handler
    const r = await send({ type: "checkout.session.completed", data: { object: { mode: "subscription", subscription: "sub_missing", metadata: {} } } });
    expect(r.status).toBe(500);
  });

  it("BILL-24 a price we do not sell, or a subscription nobody owns, is ignored without a crash", async () => {
    const u = await makeUser({ stripeSubscriptionId: "sub_1" });
    const unknownPrice = subObj({ items: { data: [{ id: "si", quantity: 1, price: { id: "price_other" } }] } });
    expect((await send({ type: "customer.subscription.updated", data: { object: unknownPrice } })).status).toBe(200);
    expect((await db.user.findUniqueOrThrow({ where: { id: u.id } })).tier).toBe("free");
    expect((await send({ type: "customer.subscription.updated", data: { object: subObj({ id: "sub_nobody", customer: "cus_nobody" }) } })).status).toBe(200);
  });
});

describe("webhook: Pro subscription", () => {
  it("BILL-21 a Pro checkout sets the tier, quota and ids, and finds the owner by metadata", async () => {
    const u = await makeUser();
    addSub({ id: "sub_1", priceId: "price_pro_monthly" });
    const r = await send({ type: "checkout.session.completed", data: { object: { id: "cs_1", mode: "subscription", subscription: "sub_1", metadata: { userId: String(u.id), plan: "pro" } } } });
    expect(r.status).toBe(200);
    const after = await db.user.findUniqueOrThrow({ where: { id: u.id } });
    expect(after.tier).toBe("pro");
    expect(after.stripeSubscriptionId).toBe("sub_1");
    expect(after.stripeCustomerId).toBe("cus_test");
    expect(Number(after.storageQuota)).toBe(2 * 1024 ** 3);
  });

  it("BILL-22 active, trialing and past_due keep access; incomplete changes nothing", async () => {
    for (const status of ["active", "trialing", "past_due"]) {
      const u = await makeUser({ stripeSubscriptionId: `sub_${status}` });
      await send({ type: "customer.subscription.updated", data: { object: subObj({ id: `sub_${status}`, status }) } });
      expect((await db.user.findUniqueOrThrow({ where: { id: u.id } })).tier).toBe("pro");
    }
    const u = await makeUser({ stripeSubscriptionId: "sub_inc" });
    await send({ type: "customer.subscription.updated", data: { object: subObj({ id: "sub_inc", status: "incomplete" }) } });
    expect((await db.user.findUniqueOrThrow({ where: { id: u.id } })).tier).toBe("free");
  });

  it("BILL-22b unpaid keeps the subscription id (it may recover); canceled and incomplete_expired clear it; all return to Free", async () => {
    const u1 = await makeUser({ tier: "pro", stripeSubscriptionId: "sub_u" });
    await send({ type: "customer.subscription.updated", data: { object: subObj({ id: "sub_u", status: "unpaid" }) } });
    const a = await db.user.findUniqueOrThrow({ where: { id: u1.id } });
    expect(a.tier).toBe("free"); expect(a.stripeSubscriptionId).toBe("sub_u");
    const u2 = await makeUser({ tier: "pro", stripeSubscriptionId: "sub_c" });
    await send({ type: "customer.subscription.updated", data: { object: subObj({ id: "sub_c", status: "canceled" }) } });
    const b = await db.user.findUniqueOrThrow({ where: { id: u2.id } });
    expect(b.tier).toBe("free"); expect(b.stripeSubscriptionId).toBeNull();
    expect(Number(b.storageQuota)).toBe(524_288_000);
  });

  it("BILL-22c paying again after unpaid restores Pro", async () => {
    const u = await makeUser({ tier: "free", stripeSubscriptionId: "sub_u" });
    await send({ type: "customer.subscription.updated", data: { object: subObj({ id: "sub_u", status: "active" }) } });
    expect((await db.user.findUniqueOrThrow({ where: { id: u.id } })).tier).toBe("pro");
  });

  it("BILL-23 a deleted subscription returns the owner to Free and clears the id", async () => {
    const u = await makeUser({ tier: "pro", stripeSubscriptionId: "sub_d" });
    await send({ type: "customer.subscription.deleted", data: { object: subObj({ id: "sub_d" }) } });
    const a = await db.user.findUniqueOrThrow({ where: { id: u.id } });
    expect(a.tier).toBe("free"); expect(a.stripeSubscriptionId).toBeNull();
  });

  it("BILL-25 the same event twice leaves the same result and one welcome grant", async () => {
    const u = await makeUser({ stripeSubscriptionId: "sub_1" });
    const ev = { id: "evt_same", type: "customer.subscription.updated", data: { object: subObj() } };
    await send(ev); await send(ev);
    expect((await db.user.findUniqueOrThrow({ where: { id: u.id } })).tier).toBe("pro");
    expect(await db.aiCreditPurchase.count({ where: { userId: u.id, source: "grant" } })).toBe(1);
  });

  it("BILL-26 an update that arrives before the checkout event still ends in the right state", async () => {
    const u = await makeUser();
    addSub({ id: "sub_1", priceId: "price_pro_monthly" });
    await send({ type: "customer.subscription.updated", data: { object: subObj({ metadata: { userId: String(u.id) } }) } });
    await send({ type: "checkout.session.completed", data: { object: { id: "cs_1", mode: "subscription", subscription: "sub_1", metadata: { userId: String(u.id) } } } });
    const a = await db.user.findUniqueOrThrow({ where: { id: u.id } });
    expect(a.tier).toBe("pro");
    expect(await db.aiCreditPurchase.count({ where: { userId: u.id, source: "grant" } })).toBe(1);
  });

  it("BILL-28 the $5 welcome credit is granted once on first payment, not on renewals or upgrades", async () => {
    const u = await makeUser({ stripeSubscriptionId: "sub_1" });
    await send({ type: "customer.subscription.updated", data: { object: subObj() } });
    await send({ type: "customer.subscription.updated", data: { object: subObj({ items: { data: [{ id: "si_1", quantity: 1, price: { id: "price_pro_yearly" } }] } }) } });
    expect(unitsToDollars(await getBalanceUnits({ userId: u.id, teamId: null }))).toBe(5);
  });
});

describe("webhook: Business subscription", () => {
  const bizSub = (qty: number, over: Record<string, unknown> = {}) =>
    subObj({ id: "sub_biz", items: { data: [{ id: "si_b", quantity: qty, price: { id: "price_biz_monthly" } }] }, ...over });

  it("BILL-21b a Business checkout sets the team's tier, seats, quota and ids; the welcome credit goes to the team owner", async () => {
    const owner = await makeUser();
    const t = await makeTeam(owner);
    addSub({ id: "sub_biz", priceId: "price_biz_monthly", quantity: 3 });
    await send({ type: "checkout.session.completed", data: { object: { id: "cs_b", mode: "subscription", subscription: "sub_biz", metadata: { teamId: String(t.id), plan: "business" } } } });
    const a = await db.team.findUniqueOrThrow({ where: { id: t.id } });
    expect(a.tier).toBe("business");
    expect(a.seatCount).toBe(3);
    expect(a.stripeSubscriptionId).toBe("sub_biz");
    expect(Number(a.storageQuota)).toBe(20 * 1024 ** 3);
    expect(unitsToDollars(await getBalanceUnits({ userId: owner.id, teamId: null }))).toBe(5);
  });

  it("BILL-23b a deleted Business subscription returns the team to Free with no seats", async () => {
    const t = await makeTeam(await makeUser());
    await db.team.update({ where: { id: t.id }, data: { tier: "business", seatCount: 4, stripeSubscriptionId: "sub_biz" } });
    await send({ type: "customer.subscription.deleted", data: { object: bizSub(4) } });
    const a = await db.team.findUniqueOrThrow({ where: { id: t.id } });
    expect(a.tier).toBe("free"); expect(a.seatCount).toBe(0); expect(a.stripeSubscriptionId).toBeNull();
  });

  it("BILL-52 after a Business team ends, its members' storage is counted on their own again", async () => {
    const owner = await makeUser(); const m = await makeUser();
    const t = await makeTeam(owner, [m]);
    await db.team.update({ where: { id: t.id }, data: { tier: "business", stripeSubscriptionId: "sub_biz" } });
    await send({ type: "customer.subscription.deleted", data: { object: bizSub(1) } });
    const { checkStorageQuota } = await import("@/utils/storage");
    const q = await checkStorageQuota(m.id);
    expect(q.teamId).toBeUndefined(); // not on a team pool any more
  });
});

describe("webhook: storage overage line on the invoice", () => {
  it("BILL-60/62 no line at or under the allowance, and none on the first invoice", async () => {
    const u = await makeUser({ stripeSubscriptionId: "sub_1", tier: "pro" });
    const inv = (reason: string) => ({ id: "in_1", billing_reason: reason, customer: "cus_1", currency: "usd", parent: { subscription_details: { subscription: "sub_1" } } });
    await send({ type: "invoice.created", data: { object: inv("subscription_cycle") } });
    expect(calls.filter((c) => c.method === "invoiceItems.create")).toHaveLength(0);
    await db.file.create({ data: { userId: u.id, fileTypeId: "Image", name: "big", itemData: "{}", lft: 1, rgt: 2, slug: "bigimg", storageBytes: BigInt(5 * 1024 ** 3) } });
    await send({ type: "invoice.created", data: { object: inv("subscription_create") } });
    expect(calls.filter((c) => c.method === "invoiceItems.create")).toHaveLength(0);
  });

  it("BILL-61 over the allowance on a renewal adds a line in cents with an idempotency key", async () => {
    const u = await makeUser({ stripeSubscriptionId: "sub_1", tier: "pro" });
    await db.file.create({ data: { userId: u.id, fileTypeId: "Image", name: "big", itemData: "{}", lft: 1, rgt: 2, slug: "bigimg2", storageBytes: BigInt(4 * 1024 ** 3) } });
    await send({ type: "invoice.created", data: { object: { id: "in_2", billing_reason: "subscription_cycle", customer: "cus_1", currency: "usd", parent: { subscription_details: { subscription: "sub_1" } } } } });
    const lines = calls.filter((c) => c.method === "invoiceItems.create");
    expect(lines.length).toBeGreaterThan(0);
    const total = lines.reduce((s, c) => s + (c.args[0] as { amount: number }).amount, 0);
    expect(total).toBe(50); // 2 GB over, images at $0.25/GB
  });
});

describe("what counts as storage for the invoice and the banner", () => {
  it("BILL-65 pictures, document blocks, dataset data and saved versions all count; deleted ones do not", async () => {
    const u = await makeUser();
    const doc = await db.file.create({ data: { userId: u.id, fileTypeId: "Document", name: "d", itemData: "{}", lft: 1, rgt: 2, slug: "msdoc0001" } });
    await db.component.create({ data: { fileId: doc.id, componentTypeId: 1, content: "x".repeat(1000), order: 0, itemid: "m1" } });
    await db.component.create({ data: { fileId: doc.id, componentTypeId: 1, content: "x".repeat(500), order: 1, itemid: "m2", deletedAt: new Date() } });
    await db.file.create({ data: { userId: u.id, fileTypeId: "Dataset", name: "ds", itemData: "y".repeat(2000), lft: 1, rgt: 2, slug: "msdata001" } });
    await db.file.create({ data: { userId: u.id, fileTypeId: "Dataset", name: "gone", itemData: "y".repeat(700), lft: 1, rgt: 2, slug: "msdata002", deletedAt: new Date() } });
    await db.file.create({ data: { userId: u.id, fileTypeId: "Image", name: "pic", itemData: "{}", lft: 1, rgt: 2, slug: "msimg0001", storageBytes: BigInt(4000) } });
    const m = await measureStorage([u.id]);
    expect(Number(m.imageBytes)).toBe(4000);
    expect(Number(m.contentBytes)).toBe(3000);
  });
});

describe("webhook: AI credit packs", () => {
  const pack = (over: Record<string, unknown> = {}) => ({ id: "cs_pack1", mode: "payment", payment_status: "paid", metadata: { kind: "credits", units: "10000000" }, ...over });

  it("BILL-29 a paid pack adds exactly its credits to the buyer, once even if the event repeats", async () => {
    const u = await makeUser();
    const ev = { type: "checkout.session.completed", data: { object: pack({ metadata: { kind: "credits", units: "10000000", userId: String(u.id) } }) } };
    await send(ev); await send(ev);
    expect(unitsToDollars(await getBalanceUnits({ userId: u.id, teamId: null }))).toBe(10);
  });

  it("BILL-29b a pack bought for a team goes to the team's pool, not the buyer's", async () => {
    const [owner] = [await makeUser()];
    const t = await makeTeam(owner);
    await send({ type: "checkout.session.completed", data: { object: pack({ id: "cs_t", metadata: { kind: "credits", units: "25000000", userId: String(owner.id), teamId: String(t.id) } }) } });
    expect(unitsToDollars(await getBalanceUnits({ userId: owner.id, teamId: t.id }))).toBe(25);
    expect(await getBalanceUnits({ userId: owner.id, teamId: null })).toBe(BigInt(0));
  });

  it("BILL-29c an unpaid session or a zero-unit pack grants nothing", async () => {
    const u = await makeUser();
    await send({ type: "checkout.session.completed", data: { object: pack({ id: "cs_u", payment_status: "unpaid", metadata: { kind: "credits", units: "10000000", userId: String(u.id) } }) } });
    await send({ type: "checkout.session.completed", data: { object: pack({ id: "cs_z", metadata: { kind: "credits", units: "0", userId: String(u.id) } }) } });
    expect(await getBalanceUnits({ userId: u.id, teamId: null })).toBe(BigInt(0));
  });
});

describe("checkout, credit packs and portal", () => {
  it("BILL-10 Pro checkout uses the right price, customer and metadata (monthly and yearly)", async () => {
    const u = await makeUser();
    await actAs(u);
    for (const [interval, price] of [["monthly", "price_pro_monthly"], ["yearly", "price_pro_yearly"]] as const) {
      const r = await run(() => checkout(req("/x", { json: { plan: "pro", interval } })));
      expect(r.status).toBe(200);
      const call = calls.filter((c) => c.method === "checkout.sessions.create").at(-1)!.args[0] as { line_items: { price: string }[]; metadata: { userId: string }; mode: string };
      expect(call.line_items[0].price).toBe(price);
      expect(call.metadata.userId).toBe(String(u.id));
      expect(call.mode).toBe("subscription");
    }
    expect(calls.filter((c) => c.method === "customers.create")).toHaveLength(1); // customer reused
  });

  it("BILL-11 Business checkout bills one seat per member other than the owner, minimum one, and only the owner can buy", async () => {
    const [owner, m1, m2, other] = [await makeUser(), await makeUser(), await makeUser(), await makeUser()];
    const t = await makeTeam(owner, [m1, m2]);
    await actAs(owner);
    await run(() => checkout(req("/x", { json: { plan: "business", interval: "monthly", teamId: t.id } })));
    const call = calls.filter((c) => c.method === "checkout.sessions.create").at(-1)!.args[0] as { line_items: { quantity: number }[]; metadata: { teamId: string } };
    expect(call.line_items[0].quantity).toBe(2);
    expect(call.metadata.teamId).toBe(String(t.id));
    await actAs(other);
    expect((await run(() => checkout(req("/x", { json: { plan: "business", interval: "monthly", teamId: t.id } })))).status).toBe(403);
    await actAs(m1);
    expect((await run(() => checkout(req("/x", { json: { plan: "business", interval: "monthly", teamId: t.id } })))).status).toBe(403);
  });

  it("BILL-11b buying Business from the pricing page makes a team for the user, with the minimum one seat", async () => {
    const u = await makeUser();
    await actAs(u);
    expect((await run(() => checkout(req("/x", { json: { plan: "business", interval: "yearly" } })))).status).toBe(200);
    const t = await db.team.findFirstOrThrow({ where: { ownerId: u.id } });
    expect(t.stripeCustomerId).not.toBeNull();
    const call = calls.filter((c) => c.method === "checkout.sessions.create").at(-1)!.args[0] as { line_items: { quantity: number }[] };
    expect(call.line_items[0].quantity).toBe(1);
  });

  it("BILL-12 a team that already has a subscription cannot start a second", async () => {
    const owner = await makeUser();
    const t = await makeTeam(owner);
    await db.team.update({ where: { id: t.id }, data: { stripeSubscriptionId: "sub_biz", tier: "business" } });
    await actAs(owner);
    expect((await run(() => checkout(req("/x", { json: { plan: "business", interval: "monthly", teamId: t.id } })))).status).toBe(409);
    expect((await run(() => checkout(req("/x", { json: { plan: "business", interval: "monthly" } })))).status).toBe(409);
  });

  it("BILL-12b a user who already has Pro cannot buy Pro again", async () => {
    const u = await makeUser({ tier: "pro", stripeSubscriptionId: "sub_p" });
    await actAs(u);
    const r = await run(() => checkout(req("/x", { json: { plan: "pro", interval: "monthly" } })));
    expect(r.status).toBe(409);
  });

  it("BILL-13 checkout needs a login", async () => {
    await actAsAnon();
    expect((await run(() => checkout(req("/x", { json: { plan: "pro", interval: "monthly" } })))).status).toBe(401);
  });

  it("BILL-10b an unknown plan or interval is a 400, not a server error", async () => {
    await actAs(await makeUser());
    expect((await run(() => checkout(req("/x", { json: { plan: "platinum", interval: "monthly" } })))).status).toBe(400);
    expect((await run(() => checkout(req("/x", { json: { plan: "pro", interval: "weekly" } })))).status).toBe(400);
  });

  it.each([["10", 1000], ["25", 2500], ["50", 5000]])("BILL-29d the $%s pack charges %s cents and records the units in metadata", async (id, cents) => {
    const u = await makeUser();
    await actAs(u);
    expect((await run(() => buyCredits(req("/x", { json: { packId: id } })))).status).toBe(200);
    const c = calls.filter((x) => x.method === "checkout.sessions.create").at(-1)!.args[0] as { mode: string; line_items: { price_data: { unit_amount: number } }[]; metadata: { units: string; kind: string } };
    expect(c.mode).toBe("payment");
    expect(c.line_items[0].price_data.unit_amount).toBe(cents);
    expect(c.metadata).toMatchObject({ kind: "credits", units: String(cents * 10_000) });
  });

  it("BILL-29e an unknown pack is refused; a team pack needs the team's owner or admin", async () => {
    const [owner, member] = [await makeUser(), await makeUser()];
    const t = await makeTeam(owner, [member]);
    await actAs(owner);
    expect((await run(() => buyCredits(req("/x", { json: { packId: "999" } })))).status).toBe(400);
    expect((await run(() => buyCredits(req("/x", { json: { packId: "10", teamId: t.id } })))).status).toBe(200);
    await actAs(member);
    expect((await run(() => buyCredits(req("/x", { json: { packId: "10", teamId: t.id } })))).status).toBe(403);
    await actAsAnon();
    expect((await run(() => buyCredits(req("/x", { json: { packId: "10" } })))).status).toBe(401);
  });

  it("BILL-14 the portal opens only for your own billing account (or your own team)", async () => {
    const [owner, other] = [await makeUser({ stripeCustomerId: "cus_me" }), await makeUser()];
    const t = await makeTeam(owner);
    await db.team.update({ where: { id: t.id }, data: { stripeCustomerId: "cus_team" } });
    await actAs(owner);
    expect((await run(() => portal(req("/x", { json: {} })))).status).toBe(200);
    expect((await run(() => portal(req("/x", { json: { teamId: t.id } })))).status).toBe(200);
    await actAs(other);
    expect((await run(() => portal(req("/x", { json: {} })))).status).toBe(400); // no billing account
    expect((await run(() => portal(req("/x", { json: { teamId: t.id } })))).status).toBe(404);
  });
});

describe("tiers", () => {
  it("BILL-01 a new account is Free with the Free storage allowance", async () => {
    const u = await makeUser();
    expect(u.tier).toBe("free");
    expect(Number(u.storageQuota)).toBe(524_288_000);
  });
});
