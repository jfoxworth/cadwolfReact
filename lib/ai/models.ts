// Server only: builds the LangChain model for a company, model and effort. Settings that differ
// between companies (caching, thinking) live here.
import { ChatAnthropic } from "@langchain/anthropic";
import { HumanMessage, SystemMessage, type BaseMessage, type ToolMessage } from "@langchain/core/messages";
import { findModel, type EffortKey, type Provider } from "./catalog";
import { hasRates } from "./rates";

export interface ModelChoice {
  provider: Provider;
  /** A key from catalog.ts, never a raw model id. */
  model: string;
  /** Left out, the company's own default applies. */
  effort?: EffortKey;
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
    ...(choice.effort ? { outputConfig: { effort: choice.effort } } : {}),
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

/** LangChain drops a tool result's error status on the way to Claude. Where a run of tool results
 *  holds an error, this writes the run out in Claude's own form, which keeps the flag. */
export function keepToolErrors(messages: BaseMessage[]): BaseMessage[] {
  const out: BaseMessage[] = [];
  for (let i = 0; i < messages.length; ) {
    let end = i;
    while (messages[end]?.getType() === "tool") end++;
    const run = messages.slice(i, end) as ToolMessage[];
    if (run.some((m) => m.status === "error")) {
      out.push(new HumanMessage({
        content: run.map((m) => ({
          type: "tool_result",
          tool_use_id: m.tool_call_id,
          content: m.content as string,
          ...(m.status === "error" ? { is_error: true } : {}),
        })),
      }));
      i = end;
    } else {
      out.push(...messages.slice(i, Math.max(end, i + 1)));
      i = Math.max(end, i + 1);
    }
  }
  return out;
}

/** LangChain adds a link to its own help pages to an error message, which means nothing to our
 *  users. */
export function plainErrorMessage(message: string): string {
  return message.split("\n\nTroubleshooting URL:")[0];
}
