// What the part tree graphs share: how one agent model call is made, and where a run's context
// comes from (the build route, or Studio).
import type { AIMessageChunk, BaseMessage } from "@langchain/core/messages";
import type { LangGraphRunnableConfig } from "@langchain/langgraph";
import { z } from "zod";
import type { AgentContext } from "@/agents/types";
import { createModel, plainErrorMessage, prepareCall, providerTools } from "@/lib/ai/models";
import { modelIdOf } from "@/lib/ai/reply";
import { addCall, checkBudget, fromLangChain, newUsageTally } from "@/lib/ai/usage";
import { PROVIDERS, findModel, runChoice, type EffortKey, type Provider } from "@/lib/ai/catalog";

export const MAX_TOKENS = 16000;

/** Studio sets userId, provider, model and effort. The app passes `agent`, its whole AgentContext. Neither
 *  is saved in a graph's state. */
export const AgentRunContext = z.looseObject({
  userId: z.number().optional(),
  provider: z.enum(PROVIDERS as [Provider, ...Provider[]]).optional(),
  /** A model key from lib/ai/catalog.ts, e.g. "haiku", "sol" or "flash". */
  model: z.string().optional(),
  effort: z.enum(["low", "medium", "high", "xhigh", "max"]).optional(),
});

export type AgentConfig = LangGraphRunnableConfig<z.infer<typeof AgentRunContext>>;

export interface AgentRunValues {
  userId?: number;
  provider?: Provider;
  model?: string;
  effort?: EffortKey;
  agent?: AgentContext;
}

/** The AgentContext of this run. A run started in Studio builds one, and only if writing from
 *  Studio has been allowed: these graphs create files in whatever database DATABASE_URL names. */
export function agentContext(config: AgentConfig, state: { partTreeId?: number; prompt?: string; designOnly?: boolean }): AgentContext {
  const values = (config.context ?? {}) as AgentRunValues;
  if (values.agent) return values.agent;
  if (process.env.STUDIO_ALLOW_WRITES !== "true") {
    throw new Error("Part tree graphs write to the database in DATABASE_URL. To run one from Studio, set STUDIO_ALLOW_WRITES=true (use a local database).");
  }
  if (state.partTreeId === undefined) throw new Error("Give the partTreeId.");
  const choice = runChoice(values);
  return {
    userId: values.userId ?? Number(process.env.ALLOWED_CHAT_USER_ID),
    partTreeId: state.partTreeId,
    prompt: state.prompt ?? "",
    provider: choice.provider,
    modelKey: choice.model,
    effortKey: choice.effort,
    designOnly: state.designOnly !== false,
    emit: (event) => config.writer?.(event),
    usage: newUsageTally(),
    signal: config.signal ?? new AbortController().signal,
  };
}

/** Every tool call in a reply, including any whose arguments did not parse: each needs a result. */
export function toolUses(reply: AIMessageChunk) {
  return [...(reply.tool_calls ?? []), ...(reply.invalid_tool_calls ?? [])].map((c) => ({
    id: c.id!,
    name: c.name ?? "",
    input: (typeof c.args === "object" && c.args ? c.args : {}) as Record<string, unknown>,
  }));
}

type Tool = Parameters<ReturnType<typeof createModel>["bindTools"]>[0][number];

/** One model call by an agent, counted into the build's usage. */
export async function askModel(
  ctx: AgentContext, system: string, tools: Tool[], messages: BaseMessage[],
): Promise<AIMessageChunk> {
  checkBudget(ctx.usage);
  const model = createModel({ provider: ctx.provider, model: ctx.modelKey, effort: ctx.effortKey }, { maxTokens: MAX_TOKENS });
  const call = prepareCall(ctx.provider, system, messages, { cache: false });
  let reply: AIMessageChunk | undefined;
  try {
    const stream = await model.bindTools(providerTools(ctx.provider, tools)).stream(call.messages, { ...call.options, signal: ctx.signal });
    for await (const chunk of stream) reply = reply ? reply.concat(chunk) : chunk;
  } catch (err) {
    if (err instanceof Error) err.message = plainErrorMessage(err.message);
    throw err;
  }
  if (!reply) throw new Error("The model sent no reply.");
  addCall(
    ctx.usage,
    { provider: ctx.provider, model: ctx.modelKey, modelId: modelIdOf(reply, findModel(ctx.provider, ctx.modelKey)!.id) },
    fromLangChain(reply),
  );
  return reply;
}
