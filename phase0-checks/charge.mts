import { HumanMessage } from "@langchain/core/messages";
async function main() {
  if (!process.env.DATABASE_URL?.includes("@localhost:")) throw new Error("Refusing: not the local database.");
  const { db } = await import("@/utils/db");
  const credits = await import("@/utils/aiCredits");
  const { createModel, prepareCall } = await import("@/lib/ai/models");
  const { fromLangChain, addCall } = await import("@/lib/ai/usage");
  const { replyEnd } = await import("@/lib/ai/reply");

  const account = { userId: 1, teamId: null };
  await credits.grantCredits({ userId: 1, units: BigInt(1_000_000), source: "manual", reference: `phase1-check-${Date.now()}` });
  const before = await credits.getBalanceUnits(account);

  // One live call through the new model builder, plus two Anthropic-SDK style messages.
  const model = createModel({ provider: "anthropic", model: "haiku", effort: "low" }, { maxTokens: 500, showThinking: true });
  const call = prepareCall("anthropic", "You are terse.", [new HumanMessage("What is 2+2?")]);
  const reply = await model.invoke(call.messages, call.options);
  console.log("live reply:", replyEnd(reply), JSON.stringify(fromLangChain(reply)));
  const tally = credits.newUsageTally();
  addCall(tally, { provider: "anthropic", model: "haiku", modelId: "claude-haiku-5-5" }, fromLangChain(reply));
  credits.addMessageUsage(tally, "sonnet", { model: "claude-sonnet-5-5", usage: { input_tokens: 1000, output_tokens: 500, output_tokens_details: { thinking_tokens: 100 } } as any });
  credits.addMessageUsage(tally, "sonnet", { model: "claude-sonnet-5-5", usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 2000 } as any });

  const lastId = (await db.aiUsageLog.findFirst({ orderBy: { id: "desc" } }))?.id ?? 0;
  const shown = await credits.recordUsage({ account, pageType: "document", fileId: null, source: "chat", usage: tally });
  const rows = await db.aiUsageLog.findMany({ where: { id: { gt: lastId } }, orderBy: { id: "asc" } });
  for (const r of rows) console.log("row:", r.provider, r.model, r.modelId, `in ${r.inputTokens} cached ${r.cacheReadTokens} out ${r.outputTokens} thinking ${r.reasoningTokens}`, "units", String(r.costUnits), "rates", JSON.stringify(r.rates));
  const charged = rows.reduce((s, r) => s + r.costUnits, BigInt(0));
  const after = await credits.getBalanceUnits(account);
  const [p, u, b] = await Promise.all([
    db.aiCreditPurchase.aggregate({ _sum: { units: true } }), db.aiUsageLog.aggregate({ _sum: { costUnits: true } }), db.aiCreditBalance.aggregate({ _sum: { remaining: true } }),
  ]);
  console.log("balance change = rows:", before - after === charged, "| shown balance matches:", credits.unitsToCredits(after) === shown, "| purchases - usage = balances:", p._sum.units! - u._sum.costUnits! === b._sum.remaining);
  await db.$disconnect();
}
main();
