import { describe, it, expect } from "vitest";
import { db } from "@/utils/db";
import {
  grantCredits, recordUsage, getBalanceUnits, spendBlock, resolveAccount, getMemberMonthUnits, dollarsToUnits,
  NO_CREDITS_MESSAGE, MEMBER_CAP_MESSAGE, runBudgetDollars,
} from "@/utils/aiCredits";
import { newUsageTally } from "@/lib/ai/usage";
import { GET as myCredits } from "@/app/api/ai-credits/route";
import { POST as setLimit } from "@/app/api/ai-credits/limits/route";
import { makeUser, makeTeam } from "../helpers/factories";
import { actAs, actAsAnon } from "../helpers/session";
import { req, run } from "../helpers/call";

const D = (n: number) => BigInt(Math.round(n * 1_000_000));
let ref = 0;
const give = (userId: number, dollars: number, teamId: number | null = null) =>
  grantCredits({ userId, teamId, units: D(dollars), source: "manual", reference: `t${++ref}` });

/** A run that cost `dollars` on one model. */
function usage(dollars: number) {
  const t = newUsageTally();
  t.input = 1000; t.output = 1000; t.cost = dollars;
  t.byModel.push({ provider: "anthropic", model: "sonnet", modelId: "claude-sonnet-5-5", input: 1000, cacheRead: 0, cacheWrite: 0, output: 1000, reasoning: 0, cost: dollars, rates: [] } as never);
  return t;
}
const charge = (account: { userId: number; teamId: number | null }, dollars: number) =>
  recordUsage({ account, pageType: "document", fileId: null, source: "chat", usage: usage(dollars) });
const bal = async (a: { userId: number; teamId: number | null }) => Number(await getBalanceUnits(a)) / 1_000_000;

/** purchases - usage = balances, for one account. */
async function booksBalance(a: { userId: number; teamId: number | null }) {
  const where = a.teamId !== null ? { teamId: a.teamId } : { userId: a.userId, teamId: null };
  const p = await db.aiCreditPurchase.aggregate({ where, _sum: { units: true } });
  const u = await db.aiUsageLog.aggregate({ where, _sum: { costUnits: true } });
  return (p._sum.units ?? BigInt(0)) - (u._sum.costUnits ?? BigInt(0)) === (await getBalanceUnits(a));
}

describe("charging", () => {
  it("AI-23 a run records one usage row per model with user, team, page, source, tokens and cost", async () => {
    const u = await makeUser(); await give(u.id, 5);
    await charge({ userId: u.id, teamId: null }, 0.25);
    const rows = await db.aiUsageLog.findMany({ where: { userId: u.id } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ teamId: null, pageType: "document", source: "chat", model: "sonnet", inputTokens: 1000, outputTokens: 1000 });
    expect(rows[0].costUnits).toBe(D(0.25));
  });

  it("AI-24 the balance drops by exactly the cost; the books balance", async () => {
    const u = await makeUser(); await give(u.id, 5);
    const a = { userId: u.id, teamId: null };
    await charge(a, 1.234567);
    expect(await bal(a)).toBeCloseTo(5 - 1.234567, 6);
    expect(await booksBalance(a)).toBe(true);
  });

  it("AI-24b money is taken from the oldest purchase first", async () => {
    const u = await makeUser();
    await give(u.id, 1); await give(u.id, 10);
    const a = { userId: u.id, teamId: null };
    await charge(a, 1.5);
    const lots = await db.aiCreditBalance.findMany({ where: { userId: u.id }, orderBy: { purchaseId: "asc" } });
    expect(lots.map((l) => Number(l.remaining) / 1e6)).toEqual([0, 9.5]);
  });

  it("AI-25 cost bigger than the balance puts the shortfall on the newest purchase; the balance goes negative and the books still add up", async () => {
    const u = await makeUser(); await give(u.id, 1);
    const a = { userId: u.id, teamId: null };
    await charge(a, 3);
    expect(await bal(a)).toBeCloseTo(-2, 6);
    expect(await booksBalance(a)).toBe(true);
  });

  it("AI-26 an account with no purchases records the debt on a zero-unit purchase, reused the second time", async () => {
    const u = await makeUser();
    const a = { userId: u.id, teamId: null };
    await charge(a, 0.5); await charge(a, 0.25);
    expect(await bal(a)).toBeCloseTo(-0.75, 6);
    expect(await db.aiCreditPurchase.count({ where: { userId: u.id } })).toBe(1);
    expect(await booksBalance(a)).toBe(true);
  });

  it("AI-22 a run with no tokens records nothing", async () => {
    const u = await makeUser(); await give(u.id, 1);
    await recordUsage({ account: { userId: u.id, teamId: null }, pageType: "document", fileId: null, source: "chat", usage: newUsageTally() });
    expect(await db.aiUsageLog.count({ where: { userId: u.id } })).toBe(0);
  });

  it("AI-22b a very small cost is still recorded exactly (units are millionths of a dollar)", async () => {
    const u = await makeUser(); await give(u.id, 1);
    const a = { userId: u.id, teamId: null };
    await charge(a, 0.0003);
    expect(await bal(a)).toBeCloseTo(1 - 0.0003, 6);
  });

  it("AI-33 many charges at once do not lose or double any money", async () => {
    const u = await makeUser(); await give(u.id, 10);
    const a = { userId: u.id, teamId: null };
    await Promise.all(Array.from({ length: 10 }, () => charge(a, 0.1)));
    expect(await bal(a)).toBeCloseTo(9, 6);
    expect(await db.aiUsageLog.count({ where: { userId: u.id } })).toBe(10);
    expect(await booksBalance(a)).toBe(true);
  });

  it("AI-27 a request is refused before any model call when the balance is zero or negative, and allowed when above zero", async () => {
    const u = await makeUser();
    const a = { userId: u.id, teamId: null };
    expect((await spendBlock(a))?.message).toBe(NO_CREDITS_MESSAGE);
    await give(u.id, 0.01);
    expect(await spendBlock(a)).toBeNull();
    await charge(a, 0.5);
    expect((await spendBlock(a))?.message).toBe(NO_CREDITS_MESSAGE);
  });

  it("AI-27a the most a run may spend is the account's balance, and never below zero", async () => {
    const u = await makeUser(); await give(u.id, 0.01);
    const a = { userId: u.id, teamId: null };
    expect(await runBudgetDollars(a)).toBeCloseTo(0.01, 9);
    await charge(a, 0.5);
    expect(await runBudgetDollars(a)).toBe(0); // in debt: nothing left to spend
  });

  it("AI-27b for a team member the budget is the smaller of the team balance and the room left under their monthly cap", async () => {
    const owner = await makeUser(); const m = await makeUser();
    const t = await makeTeam(owner, [m]);
    await give(owner.id, 50, t.id);
    const a = { userId: m.id, teamId: t.id };
    expect(await runBudgetDollars(a)).toBeCloseTo(50, 6);
    await db.teamAiLimit.create({ data: { teamId: t.id, userId: m.id, monthlyUnits: D(5) } });
    expect(await runBudgetDollars(a)).toBeCloseTo(5, 6);
    await charge(a, 2);
    expect(await runBudgetDollars(a)).toBeCloseTo(3, 6);
  });
});

describe("which account pays", () => {
  it("AI-28 the team pays when selected and the user is a member; its balance drops, the personal one does not", async () => {
    const [owner, m] = [await makeUser(), await makeUser()];
    const t = await makeTeam(owner, [m]);
    await give(m.id, 3); await give(owner.id, 20, t.id);
    const acct = await resolveAccount(m.id, t.id);
    expect(acct).toEqual({ userId: m.id, teamId: t.id });
    await charge(acct, 2);
    expect(await bal({ userId: m.id, teamId: t.id })).toBeCloseTo(18, 6);
    expect(await bal({ userId: m.id, teamId: null })).toBeCloseTo(3, 6);
    const row = await db.aiUsageLog.findFirstOrThrow({ where: { teamId: t.id } });
    expect(row.userId).toBe(m.id); // the person who made the request is recorded
  });

  it("AI-28b a person removed from the team falls back to their own balance", async () => {
    const [owner, m] = [await makeUser(), await makeUser()];
    const t = await makeTeam(owner, [m]);
    await db.user.update({ where: { id: m.id }, data: { aiAccountTeamId: t.id } });
    await db.teamMember.delete({ where: { teamId_userId: { teamId: t.id, userId: m.id } } });
    expect(await resolveAccount(m.id)).toEqual({ userId: m.id, teamId: null });
  });

  it("AI-29 asking to be charged to a team you do not belong to charges you personally, never the other team", async () => {
    const [owner, stranger] = [await makeUser(), await makeUser()];
    const t = await makeTeam(owner);
    expect(await resolveAccount(stranger.id, t.id)).toEqual({ userId: stranger.id, teamId: null });
    expect(await resolveAccount(stranger.id, -5)).toEqual({ userId: stranger.id, teamId: null });
    expect(await resolveAccount(stranger.id, 1.5 as number)).toEqual({ userId: stranger.id, teamId: null });
  });

  it("AI-30 a member over their monthly cap is refused; under the cap is allowed; the cap counts only this team's use and only this month", async () => {
    const [owner, m] = [await makeUser(), await makeUser()];
    const t = await makeTeam(owner, [m]);
    await give(owner.id, 100, t.id);
    await db.teamAiLimit.create({ data: { teamId: t.id, userId: m.id, monthlyUnits: D(1) } });
    const a = { userId: m.id, teamId: t.id };
    expect(await spendBlock(a)).toBeNull();
    await charge(a, 0.6);
    expect(await spendBlock(a)).toBeNull();
    await charge(a, 0.6);
    expect((await spendBlock(a))?.message).toBe(MEMBER_CAP_MESSAGE);
    // use from last month does not count
    await db.aiUsageLog.updateMany({ where: { userId: m.id }, data: { createdAt: new Date(Date.UTC(2020, 0, 5)) } });
    expect(await getMemberMonthUnits(t.id, m.id)).toBe(BigInt(0));
    expect(await spendBlock(a)).toBeNull();
    // the owner has no cap
    expect(await spendBlock({ userId: owner.id, teamId: t.id })).toBeNull();
  });

  it("AI-31 only the team's owner or admin can set a member's cap; clearing it removes the limit", async () => {
    const [owner, admin, m, outsider] = [await makeUser(), await makeUser(), await makeUser(), await makeUser()];
    const t = await makeTeam(owner, [admin, m]);
    await db.teamMember.update({ where: { teamId_userId: { teamId: t.id, userId: admin.id } }, data: { role: "admin" } });
    const set = (monthlyCredits: number | null) => run(() => setLimit(req("/x", { json: { teamId: t.id, userId: m.id, monthlyCredits } })));
    await actAs(m);
    expect((await set(100)).status).toBe(403);
    await actAs(outsider);
    expect((await set(100)).status).toBe(403);
    await actAs(admin);
    expect((await set(5000)).status).toBe(200);
    expect((await db.teamAiLimit.findUniqueOrThrow({ where: { teamId_userId: { teamId: t.id, userId: m.id } } })).monthlyUnits).toBe(D(5));
    expect((await set(-1)).status).toBe(400);
    expect((await set(null)).status).toBe(200);
    expect(await db.teamAiLimit.count({ where: { teamId: t.id } })).toBe(0);
  });
});

describe("granting credits", () => {
  it("BILL-29f granting the same purchase twice adds nothing the second time, even at the same moment", async () => {
    const u = await makeUser();
    const args = { userId: u.id, units: D(10), source: "stripe" as const, reference: "cs_same" };
    const results = await Promise.all([grantCredits(args), grantCredits(args)]);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(await bal({ userId: u.id, teamId: null })).toBe(10);
  });

  it("AI-34 the credits endpoint lists my own balance and each team's, and needs a login", async () => {
    const [owner, m] = [await makeUser(), await makeUser()];
    const t = await makeTeam(owner, [m]);
    await give(m.id, 2); await give(owner.id, 7, t.id);
    await actAs(m);
    const r = await run(() => myCredits());
    expect(r.status).toBe(200);
    const names = r.body.accounts.map((a: { name: string; balance: number }) => [a.name, a.balance]);
    expect(names).toEqual([["Personal", 2000], [t.name, 7000]]); // credits: $1 = 1,000 credits
    await actAsAnon();
    expect((await run(() => myCredits())).status).toBe(401);
  });

  it("AI-34b one person cannot see another person's balance through the endpoint", async () => {
    const [a, b] = [await makeUser(), await makeUser()];
    await give(a.id, 9);
    await actAs(b);
    const r = await run(() => myCredits());
    expect(r.body.balance).toBe(0);
  });
});
