// Server only: builds the LangChain model for a company, model and effort. Settings that differ
// between companies (caching, thinking) live here.
import { ChatAnthropic } from "@langchain/anthropic";
import { SystemMessage } from "@langchain/core/messages";
import { findModel, type EffortKey, type Provider } from "./catalog";
import { hasRates } from "./rates";

export interface ModelChoice {
  provider: Provider;
  /** A key from catalog.ts, never a raw model id. */
  model: string;
  effort: EffortKey;
}

export function createModel(choice: ModelChoice, options: { maxTokens: number; showThinking?: boolean }) {
  const info = findModel(choice.provider, choice.model);
  if (!info || !hasRates(choice.provider, choice.model)) {
    throw new Error(`The model ${choice.provider} ${choice.model} is not available.`);
  }
  // Only Claude is in the catalog so far; the other companies are added in Phase 5.
  return new ChatAnthropic({
    model: info.id,
    maxTokens: options.maxTokens,
    // What the Anthropic SDK does by itself; LangChain would retry more.
    maxRetries: 2,
    outputConfig: { effort: choice.effort },
    // "summarized" returns a readable summary of the thinking.
    ...(options.showThinking ? { thinking: { type: "adaptive" as const, display: "summarized" as const } } : {}),
  });
}

/** Prompt caching for Claude takes two markers: one on the system prompt, which caches it and the
 *  tools, and one on the call, which caches the growing conversation. */
export function cachedSystemMessage(text: string): SystemMessage {
  return new SystemMessage({ content: [{ type: "text", text, cache_control: { type: "ephemeral" } }] });
}

export const CACHE_CALL_OPTIONS = { cache_control: { type: "ephemeral" as const } };
