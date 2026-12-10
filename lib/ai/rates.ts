// Prices by company and model, in dollars per million tokens. Free of server-only imports so the
// playground can use them.
//
// These are list prices: check them against the company's pricing page when a model or price
// changes. A price change is a new entry with a `from` date, so the old price stays on record.
// A model with no entry cannot be used, so nothing is ever free by accident.
import type { Provider } from "./catalog";

export interface TokenParts {
  /** Input tokens that were not served from or written to the cache. */
  input: number;
  /** Input tokens served from the prompt cache. */
  cacheRead: number;
  /** Input tokens written to the prompt cache. */
  cacheWrite: number;
  /** Output tokens. Thinking is billed as output. */
  output: number;
}

export type CostParts = TokenParts & { total: number };

interface Price {
  /** First day this price applies (YYYY-MM-DD, UTC). Left out for the earliest price. */
  from?: string;
  rates: TokenParts;
  /** A higher price when the whole prompt, cached or not, is longer than `over` tokens. */
  long?: { over: number; rates: TokenParts };
}

// Cache reads and 5-minute cache writes are the rates for the default cache time the chat uses.
// Entries for one model are listed oldest first.
const PRICES: Record<string, Price[]> = {
  "anthropic:haiku": [{
    rates: { input: 0.1, cacheRead: 0.01, cacheWrite: 0.125, output: 0.5 },
    long: { over: 100_000, rates: { input: 0.5, cacheRead: 0.05, cacheWrite: 0.625, output: 2.5 } },
  }],
  "anthropic:sonnet": [{ rates: { input: 2, cacheRead: 0.2, cacheWrite: 2.5, output: 10 } }],
  "anthropic:opus": [{ rates: { input: 4, cacheRead: 0.2, cacheWrite: 5, output: 20 } }],
};

function priceAt(provider: Provider, model: string, at: Date): Price | null {
  const day = at.toISOString().slice(0, 10);
  const prices = PRICES[`${provider}:${model}`] ?? [];
  return [...prices].reverse().find((p) => !p.from || p.from <= day) ?? null;
}

export function hasRates(provider: Provider, model: string, at: Date = new Date()): boolean {
  return priceAt(provider, model, at) !== null;
}

/** Dollars per million tokens for one call. Throws for a model with no price. */
export function ratesFor(provider: Provider, model: string, tokens: TokenParts, at: Date = new Date()): TokenParts {
  const price = priceAt(provider, model, at);
  if (!price) throw new Error(`No price for ${provider} ${model}.`);
  const prompt = tokens.input + tokens.cacheRead + tokens.cacheWrite;
  return price.long && prompt > price.long.over ? price.long.rates : price.rates;
}

/** The cost of one call in dollars, in parts and in total. */
export function callCost(provider: Provider, model: string, tokens: TokenParts, at: Date = new Date()): CostParts {
  const rates = ratesFor(provider, model, tokens, at);
  const input = (tokens.input * rates.input) / 1e6;
  const cacheRead = (tokens.cacheRead * rates.cacheRead) / 1e6;
  const cacheWrite = (tokens.cacheWrite * rates.cacheWrite) / 1e6;
  const output = (tokens.output * rates.output) / 1e6;
  return { input, cacheRead, cacheWrite, output, total: input + cacheRead + cacheWrite + output };
}
