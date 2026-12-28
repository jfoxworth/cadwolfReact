// Turns every company's token counts into one shape, and adds them up per company and model.
import type { Provider } from "./catalog";
import { callCost, ratesFor, type TokenParts } from "./rates";

/** One model call. `output` includes thinking; `reasoning` says how much of it was thinking. */
export type CallUsage = TokenParts & { reasoning: number };

/** From a LangChain reply, whose input count includes cached tokens.
 *
 *  Companies differ on thinking: most count it inside the output tokens, but xAI reports it on top
 *  (total = input + output + thinking) and still bills it. So whatever the total holds beyond the
 *  input is billed as output. */
export function fromLangChain(message: {
  usage_metadata?: {
    input_tokens?: number;
    output_tokens?: number;
    total_tokens?: number;
    input_token_details?: { cache_read?: number; cache_creation?: number };
    output_token_details?: { reasoning?: number };
  };
  response_metadata?: unknown;
}): CallUsage {
  const u = message.usage_metadata ?? {};
  const cacheRead = u.input_token_details?.cache_read ?? 0;
  const cacheWrite = u.input_token_details?.cache_creation ?? 0;
  const input = u.input_tokens ?? 0;
  // Claude's thinking count is only in the raw usage that LangChain keeps beside its own.
  const raw = (message.response_metadata as { usage?: { output_tokens_details?: { thinking_tokens?: number } } } | undefined)?.usage;
  return {
    input: input - cacheRead - cacheWrite,
    cacheRead,
    cacheWrite,
    output: Math.max(u.output_tokens ?? 0, (u.total_tokens ?? 0) - input),
    reasoning: u.output_token_details?.reasoning ?? raw?.output_tokens_details?.thinking_tokens ?? 0,
  };
}

export interface ModelUsage extends CallUsage {
  provider: Provider;
  /** Our short name for the model. */
  model: string;
  /** The exact id the company ran. */
  modelId: string;
  /** Estimated dollars. */
  cost: number;
  /** The price cards that were applied (more than one if some calls had long prompts). */
  rates: TokenParts[];
}

/** Tokens and cost summed over every model call one interaction makes. `input` counts every input
 *  token, cached or not, and `cacheRead`/`cacheWrite` are the parts of it that were. `cost` is
 *  worked out per call (cache reads and writes are priced differently from plain input, and some
 *  rates depend on each call's prompt length), so it is not recomputed from totals. `byModel`
 *  holds the same split by company and model. */
export interface UsageTally {
  input: number;
  cacheRead: number;
  cacheWrite: number;
  output: number;
  cost: number;
  byModel: ModelUsage[];
  /** The most this run may spend, in dollars: what the account has prepaid. Set by the route that
   *  starts the run; `checkBudget` stops the run before the next model call once `cost` reaches it. */
  budget?: number;
}

export function newUsageTally(budget?: number): UsageTally {
  const tally: UsageTally = { input: 0, cacheRead: 0, cacheWrite: 0, output: 0, cost: 0, byModel: [] };
  if (budget !== undefined) tally.budget = budget;
  return tally;
}

export const BUDGET_USED_MESSAGE = "This run used up your AI balance and was stopped. Add more on the Billing page to continue.";

/** Thrown before a model call when the run has already spent its budget. */
export class BudgetUsedError extends Error {
  constructor() {
    super(BUDGET_USED_MESSAGE);
    this.name = "BudgetUsedError";
  }
}

/** Call before every model call of a run: stops the run if it has spent what the account has. */
export function checkBudget(tally: UsageTally | undefined): void {
  if (tally && tally.budget !== undefined && tally.cost >= tally.budget) throw new BudgetUsedError();
}

/** Adds one finished model call to a tally. */
export function addCall(
  tally: UsageTally,
  who: { provider: Provider; model: string; modelId: string },
  call: CallUsage,
  at: Date = new Date(),
): void {
  const cost = callCost(who.provider, who.model, call, at).total;
  const card = ratesFor(who.provider, who.model, call, at);

  tally.input += call.input + call.cacheRead + call.cacheWrite;
  tally.cacheRead += call.cacheRead;
  tally.cacheWrite += call.cacheWrite;
  tally.output += call.output;
  tally.cost += cost;

  let row = tally.byModel.find((r) => r.provider === who.provider && r.model === who.model && r.modelId === who.modelId);
  if (!row) {
    row = { ...who, input: 0, cacheRead: 0, cacheWrite: 0, output: 0, reasoning: 0, cost: 0, rates: [] };
    tally.byModel.push(row);
  }
  row.input += call.input;
  row.cacheRead += call.cacheRead;
  row.cacheWrite += call.cacheWrite;
  row.output += call.output;
  row.reasoning += call.reasoning;
  row.cost += cost;
  if (!row.rates.includes(card)) row.rates.push(card);
}
