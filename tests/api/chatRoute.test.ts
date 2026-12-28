// The AI chat route with the model replaced by a fake that "spends" a chosen amount.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { resetRateLimits } from "@/utils/rateLimit";
import { db } from "@/utils/db";

const spend = vi.hoisted(() => ({ dollars: 0.5, throwAfter: false, calls: 0, rounds: 1, modelCalls: 0, lastInput: null as unknown }));

vi.mock("@/graphs/chat", () => ({
  chatGraph: {
    stream: async (input: unknown, config: { context: { usage: { input: number; output: number; cost: number; byModel: unknown[]; budget?: number } } }) => {
      spend.calls++; spend.lastInput = input;
      const u = config.context.usage;
      // A run of `rounds` model calls, each costing `dollars`; like the real graphs, it asks the budget before each call.
      const { checkBudget } = await import("@/lib/ai/usage");
      for (let i = 0; i < spend.rounds; i++) {
        checkBudget(u as never);
        spend.modelCalls++;
        u.input += 1000; u.output += 500; u.cost += spend.dollars;
        u.byModel.push({ provider: "anthropic", model: "sonnet", modelId: "claude-sonnet-5-5", input: 1000, cacheRead: 0, cacheWrite: 0, output: 500, reasoning: 0, cost: spend.dollars, rates: [] });
      }
      return (async function* () {
        yield { type: "text", text: "hello" };
        if (spend.throwAfter) throw new Error("provider exploded");
      })();
    },
  },
}));
vi.mock("@/graphs/documentBuild", () => ({ documentBuildGraph: { stream: async () => (async function* () {})() } }));

import { POST as chat } from "@/app/api/chat/route";
import { grantCredits, getBalanceUnits } from "@/utils/aiCredits";
import { makeUser, makeTeam } from "../helpers/factories";
import { actAs, actAsAnon } from "../helpers/session";
import { req, run } from "../helpers/call";

const D = (n: number) => BigInt(Math.round(n * 1_000_000));
let ref = 0;
const give = (userId: number, dollars: number, teamId: number | null = null) => grantCredits({ userId, teamId, units: D(dollars), source: "manual", reference: `c${++ref}` });
const say = (json: Record<string, unknown> = {}) => run(() => chat(req("/api/chat", { json: { messages: [{ role: "user", content: "hi" }], pagePath: "/document/x", ...json } })));
const bal = async (userId: number, teamId: number | null = null) => Number(await getBalanceUnits({ userId, teamId })) / 1e6;

beforeEach(() => { resetRateLimits(); spend.dollars = 0.5; spend.throwAfter = false; spend.calls = 0; spend.rounds = 1; spend.modelCalls = 0; });

describe("who may use AI", () => {
  it("AI-10 with no login the route refuses with 401", async () => {
    await actAsAnon();
    process.env.ALLOWED_CHAT_USER_ID = "1";
    expect((await say()).status).toBe(401);
    expect(spend.calls).toBe(0);
  });

  it("AI-10b while the allow-list is on, everyone else gets 403 and the model is never called", async () => {
    const [allowed, other] = [await makeUser(), await makeUser()];
    process.env.ALLOWED_CHAT_USER_ID = String(allowed.id);
    await give(other.id, 10);
    await actAs(other);
    expect((await say()).status).toBe(403);
    expect(spend.calls).toBe(0);
    expect(await bal(other.id)).toBe(10);
  });

  it("AI-10d with the allow-list unset, nobody can use AI", async () => {
    delete process.env.ALLOWED_CHAT_USER_ID;
    const u = await makeUser(); await give(u.id, 10);
    await actAs(u);
    expect((await say()).status).toBe(403);
  });

  it("AI-10e the allowed user is let through", async () => {
    const u = await makeUser(); await give(u.id, 10);
    process.env.ALLOWED_CHAT_USER_ID = String(u.id);
    await actAs(u);
    expect((await say()).status).toBe(200);
    expect(spend.calls).toBe(1);
  });
});

describe("charging through the route", () => {
  async function allowed(credit = 10) {
    const u = await makeUser(); if (credit) await give(u.id, credit);
    process.env.ALLOWED_CHAT_USER_ID = String(u.id);
    await actAs(u);
    return u;
  }

  it("AI-10a with no credit the route answers 402 before any model call", async () => {
    await allowed(0);
    const r = await say();
    expect(r.status).toBe(402);
    expect(r.body.error).toMatch(/balance is used up/i);
    expect(spend.calls).toBe(0);
  });

  it("AI-23b a run is charged what it used and the new balance is reported to the browser", async () => {
    const u = await allowed(10);
    const r = await say();
    expect(r.status).toBe(200);
    expect(await bal(u.id)).toBeCloseTo(9.5, 6);
    const events = String(r.body).trim().split("\n").map((l) => JSON.parse(l));
    const usage = events.find((e) => e.type === "usage");
    expect(usage).toMatchObject({ type: "usage", input: 1000, output: 500 });
    expect(usage.balance).toBeCloseTo(9500, 3); // credits
  });

  it("AI-32 a run that fails part way is still charged for what it used, and the error reaches the browser plainly", async () => {
    const u = await allowed(10);
    spend.throwAfter = true;
    const r = await say();
    const events = String(r.body).trim().split("\n").map((l) => JSON.parse(l));
    expect(events.some((e) => e.type === "error")).toBe(true);
    expect(JSON.stringify(events)).not.toMatch(/at .*\.ts:\d+/); // no stack trace
    expect(await bal(u.id)).toBeCloseTo(9.5, 6);
  });

  it("AI-28c when the user picks a team they belong to, the team's balance is charged, not the user's", async () => {
    const owner = await allowed(10);
    const t = await makeTeam(owner);
    await give(owner.id, 20, t.id);
    await say({ teamId: t.id });
    expect(await bal(owner.id, t.id)).toBeCloseTo(19.5, 6);
    expect(await bal(owner.id)).toBeCloseTo(10, 6);
  });

  it("AI-29b asking to be charged to someone else's team charges the user personally", async () => {
    const u = await allowed(10);
    const other = await makeUser();
    const t = await makeTeam(other);
    await give(other.id, 50, t.id);
    await say({ teamId: t.id });
    expect(await bal(other.id, t.id)).toBe(50);
    expect(await bal(u.id)).toBeCloseTo(9.5, 6);
  });

  it("AI-30b a team member over their monthly cap is refused with 402 and the model is not called", async () => {
    const owner = await makeUser(); const m = await makeUser();
    const t = await makeTeam(owner, [m]);
    await give(owner.id, 50, t.id);
    await db.teamAiLimit.create({ data: { teamId: t.id, userId: m.id, monthlyUnits: D(0.4) } });
    process.env.ALLOWED_CHAT_USER_ID = String(m.id);
    await actAs(m);
    expect((await say({ teamId: t.id })).status).toBe(200); // $0.50 spent, over the $0.40 cap
    expect((await say({ teamId: t.id })).status).toBe(402);
    expect(spend.calls).toBe(1);
  });

  it("AI-40 a run of many model calls is stopped once it has spent the balance: it makes no call after that, so it overspends by at most the one call in flight", async () => {
    const u = await allowed(1);
    spend.dollars = 0.6; spend.rounds = 10;
    const r = await say();
    expect(spend.modelCalls).toBe(2); // $0.6 is under $1, so a second call starts; $1.2 is over, so no third
    expect(await bal(u.id)).toBeCloseTo(-0.2, 6);
    expect(r.body).toContain("used up your AI balance");
  });

  it("AI-40b a run that fits inside the balance is not stopped", async () => {
    const u = await allowed(10);
    spend.dollars = 0.6; spend.rounds = 5;
    await say();
    expect(spend.modelCalls).toBe(5);
    expect(await bal(u.id)).toBeCloseTo(7, 6);
  });

  it("AI-40c a team member's run is stopped at the room left under their monthly cap, not at the team balance", async () => {
    const owner = await makeUser(); const m = await makeUser();
    const t = await makeTeam(owner, [m]);
    await give(owner.id, 100, t.id);
    await db.teamAiLimit.create({ data: { teamId: t.id, userId: m.id, monthlyUnits: D(1) } });
    process.env.ALLOWED_CHAT_USER_ID = String(m.id);
    await actAs(m);
    spend.dollars = 0.6; spend.rounds = 10;
    await say({ teamId: t.id });
    expect(spend.modelCalls).toBe(2);
  });

  it("AI-45 an oversized request (huge page context or thousands of messages) is refused", async () => {
    await allowed(10);
    const r = await say({ pageContext: "x".repeat(5_000_000) });
    expect([400, 413]).toContain(r.status);
    expect(spend.calls).toBe(0);
  });

  it("AI-45b a request with no messages, or messages that are not a list, is a 400", async () => {
    await allowed(10);
    expect((await run(() => chat(req("/x", { json: { pagePath: "/document/x" } })))).status).toBe(400);
    expect((await run(() => chat(req("/x", { json: { messages: "hi" } })))).status).toBe(400);
  });

  it("AI-45c too many messages, one huge message, or too many images are refused with 413 and no model call", async () => {
    await allowed(10);
    expect((await say({ messages: Array.from({ length: 51 }, () => ({ role: "user", content: "hi" })) })).status).toBe(413);
    expect((await say({ messages: [{ role: "user", content: "x".repeat(50_001) }] })).status).toBe(413);
    expect((await say({ pageImages: Array.from({ length: 6 }, () => "/api/image/uploads/1/abcdefghij.png") })).status).toBe(413);
    expect(spend.calls).toBe(0);
  });

  it("AI-45d a request at the limits is still accepted", async () => {
    await allowed(10);
    expect((await say({ messages: Array.from({ length: 50 }, () => ({ role: "user", content: "hi" })), pageContext: "x".repeat(500_000) })).status).toBe(200);
  });

  it("AI-46 a user sending many requests quickly is slowed down with 429", async () => {
    await allowed(1000);
    const codes: number[] = [];
    for (let i = 0; i < 40; i++) codes.push((await say()).status);
    expect(codes).toContain(429);
  });

  it("AI-03 the chat response never contains an API key", async () => {
    process.env.ANTHROPIC_API_KEY = "sk-ant-SECRETVALUE";
    await allowed(10);
    const r = await say();
    expect(JSON.stringify(r.body)).not.toContain("SECRETVALUE");
  });
});
