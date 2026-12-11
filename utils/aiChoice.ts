// Server only: which company, model and effort a request runs on.
import { resolveChoice, type ModelChoice } from "@/lib/ai/catalog";
import { availableProviders } from "@/lib/ai/models";
import { db } from "@/utils/db";

/** What the user's picker has saved. */
export async function savedChoice(userId: number) {
  const saved = await db.user.findUnique({ where: { id: userId }, select: { aiProvider: true, aiModel: true, aiEffort: true } });
  return { provider: saved?.aiProvider, model: saved?.aiModel, effort: saved?.aiEffort };
}

/** The browser's choice, checked against the catalog — it sends a model *key*, never a raw model
 *  id. Anything missing or unrecognised comes from the user's saved choice. */
export async function requestChoice(
  userId: number, body: { provider?: unknown; modelKey?: unknown; effortKey?: unknown },
): Promise<Required<ModelChoice>> {
  const asked = { provider: body.provider ?? "anthropic", model: body.modelKey, effort: body.effortKey };
  const complete = body.modelKey && body.effortKey;
  return resolveChoice(complete ? [asked] : [asked, await savedChoice(userId)], availableProviders());
}
