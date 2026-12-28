// Server only: builds the LangChain model for a company, model and effort. Settings that differ
// between companies (keys, caching, thinking, images) live here.
import { ChatAnthropic } from "@langchain/anthropic";
import { HumanMessage, SystemMessage, type BaseMessage, type ToolMessage } from "@langchain/core/messages";
import type { BaseChatModel, BaseChatModelCallOptions } from "@langchain/core/language_models/chat_models";
import { ChatGoogle } from "@langchain/google";
import { ChatOpenAI } from "@langchain/openai";
import { ChatXAI } from "@langchain/xai";
import { PROVIDERS, findModel, type ModelChoice, type Provider } from "./catalog";
import { hasRates } from "./rates";

export type { ModelChoice };

const KEY_NAMES: Record<Provider, string> = {
  anthropic: "ANTHROPIC_API_KEY",
  openai: "OPENAI_API_KEY",
  google: "GOOGLE_API_KEY",
  xai: "XAI_API_KEY",
  deepseek: "FIREWORKS_API_KEY",
};

// DeepSeek's models, hosted by Fireworks in the US.
const FIREWORKS_URL = "https://us.api.fireworks.ai/inference/v1";

/** The companies this server has a key for. */
export function availableProviders(): Provider[] {
  return PROVIDERS.filter((p) => Boolean(process.env[KEY_NAMES[p]]));
}

type Model = BaseChatModel<BaseChatModelCallOptions> & Pick<Required<BaseChatModel>, "bindTools">;

export function createModel(choice: ModelChoice, options: { maxTokens: number; showThinking?: boolean }): Model {
  const info = findModel(choice.provider, choice.model);
  if (!info || !hasRates(choice.provider, choice.model)) {
    throw new Error(`The model ${choice.provider} ${choice.model} is not available.`);
  }
  const apiKey = process.env[KEY_NAMES[choice.provider]];
  const maxTokens = Math.min(options.maxTokens, info.maxOutput);
  // What the Anthropic SDK does by itself; LangChain would retry more.
  const shared = { model: info.id, maxRetries: 2 };

  switch (choice.provider) {
    case "anthropic":
      return new ChatAnthropic({
        ...shared,
        maxTokens,
        ...(choice.effort ? { outputConfig: { effort: choice.effort } } : {}),
        // "summarized" returns a readable summary of the thinking.
        ...(options.showThinking ? { thinking: { type: "adaptive" as const, display: "summarized" as const } } : {}),
      });
    case "openai":
      return new ChatOpenAI({
        ...shared,
        apiKey,
        maxTokens,
        useResponsesApi: true,
        // Nothing is kept on OpenAI's side between calls; thinking travels with the conversation.
        zdrEnabled: true,
        ...(choice.effort
          ? { reasoning: { effort: choice.effort as "high", ...(options.showThinking ? { summary: "auto" as const } : {}) } }
          : {}),
      });
    case "google":
      return new ChatGoogle({
        ...shared,
        apiKey,
        maxOutputTokens: maxTokens,
        ...(choice.effort ? { thinkingLevel: choice.effort as "high" } : {}),
      });
    case "xai":
      return new ChatXAI({
        ...shared,
        apiKey,
        maxTokens,
        ...(choice.effort ? { modelKwargs: { reasoning_effort: choice.effort } } : {}),
      });
    case "deepseek":
      return new ChatOpenAI({
        ...shared,
        apiKey,
        maxTokens,
        streamUsage: true,
        configuration: { baseURL: FIREWORKS_URL },
        ...(choice.effort ? { modelKwargs: { reasoning_effort: choice.effort } } : {}),
      });
  }
}

/** The tools are written in Claude's form (name, description, input_schema). The others take the
 *  function form; given Claude's, some reject it and OpenAI silently drops the tool. */
export function providerTools<T>(provider: Provider, tools: T[]): T[] {
  if (provider === "anthropic") return tools;
  return tools.map((tool) => {
    const { name, description, input_schema } = tool as { name: string; description?: string; input_schema: object };
    return { type: "function", function: { name, description, parameters: input_schema } } as T;
  });
}

/** The page's images are written in Claude's form; the others take LangChain's common one. */
function commonImages(message: BaseMessage): BaseMessage {
  if (message.getType() !== "human" || typeof message.content === "string") return message;
  const content = (message.content as { type: string; source?: { type?: string; url?: string; media_type?: string; data?: string } }[]).map((block) =>
    block.type === "image" && block.source?.url ? { type: "image_url", image_url: { url: block.source.url } }
    : block.type === "image" && block.source?.type === "base64" ? { type: "image_url", image_url: { url: `data:${block.source.media_type};base64,${block.source.data}` } }
    : block,
  );
  return new HumanMessage({ id: message.id, content: content as HumanMessage["content"] });
}

/** What to send for one call: the system prompt, the conversation, and the call options.
 *
 *  `cache` asks for prompt caching. Claude needs two markers: one on the system prompt, which
 *  caches it and the tools, and one on the call, which caches the growing conversation. The other
 *  companies cache by themselves and take no marker. */
export function prepareCall(
  provider: Provider, system: string, messages: BaseMessage[], { cache = true }: { cache?: boolean } = {},
): { messages: BaseMessage[]; options: Record<string, unknown> } {
  if (provider !== "anthropic") {
    return { messages: [new SystemMessage(system), ...messages.map(commonImages)], options: {} };
  }
  return {
    messages: [
      cache
        ? new SystemMessage({ content: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }] })
        : new SystemMessage(system),
      ...keepToolErrors(messages),
    ],
    options: cache ? { cache_control: { type: "ephemeral" } } : {},
  };
}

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
