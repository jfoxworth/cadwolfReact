// What a Claude call costs, worked out from its token counts. The prices live in lib/ai/rates.ts;
// this keeps the Claude-only form the playground (/ai/documentPlayground) uses. Free of
// server-only imports so the page can use it.
import type { AiModelKey } from "./aiModels";
import * as rates from "@/lib/ai/rates";
import type { CostParts, TokenParts } from "@/lib/ai/rates";

export type { CostParts, TokenParts };

/** Dollars per million tokens for this call. */
export function ratesFor(model: AiModelKey, tokens: TokenParts): TokenParts {
  return rates.ratesFor("anthropic", model, tokens);
}

/** The cost of one call in dollars, in parts and in total. */
export function callCost(model: AiModelKey, tokens: TokenParts): CostParts {
  return rates.callCost("anthropic", model, tokens);
}
