// One answer, for every company, to "why did this reply stop?".

export type ReplyEnd = "finished" | "tool_call" | "cut_off" | "refused";

const CUT_OFF = ["max_tokens", "max_output_tokens", "length", "model_context_window_exceeded"];
const REFUSED = ["refusal", "content_filter", "safety", "prohibited_content", "blocklist", "recitation"];

/** Works on a LangChain reply. Cut off comes first, because a cut-off reply can hold a half-written
 *  tool call that must not be used. Tool calls are read from the reply itself, not from the stop
 *  reason, which does not always mention them. */
export function replyEnd(message: { tool_calls?: unknown[]; response_metadata?: unknown }): ReplyEnd {
  const meta = (message.response_metadata ?? {}) as {
    stop_reason?: string;
    finish_reason?: string;
    // OpenAI's Responses API reports this instead of a finish reason.
    incomplete_details?: { reason?: string } | null;
  };
  const reasons = [meta.stop_reason, meta.finish_reason, meta.incomplete_details?.reason]
    .filter((r): r is string => typeof r === "string")
    .map((r) => r.toLowerCase());

  if (reasons.some((r) => CUT_OFF.includes(r))) return "cut_off";
  if (reasons.some((r) => REFUSED.includes(r))) return "refused";
  return message.tool_calls?.length ? "tool_call" : "finished";
}

/** The company's own word for why the reply stopped, for the playground and error messages. */
export function stopReason(message: { additional_kwargs?: Record<string, unknown>; response_metadata?: unknown }): string | null {
  const meta = (message.response_metadata ?? {}) as { finish_reason?: string; status?: string; incomplete_details?: { reason?: string } | null };
  const reason = message.additional_kwargs?.stop_reason ?? meta.incomplete_details?.reason ?? meta.finish_reason ?? meta.status;
  return typeof reason === "string" ? reason : null;
}

/** The exact model id the company says it ran, or `asked` if it does not say. */
export function modelIdOf(message: { additional_kwargs?: Record<string, unknown>; response_metadata?: unknown }, asked: string): string {
  const meta = (message.response_metadata ?? {}) as { model_name?: string; model?: string };
  const id = message.additional_kwargs?.model ?? meta.model_name ?? meta.model;
  return typeof id === "string" && id ? id : asked;
}

/** Any readable thinking in a streamed piece of a reply. Claude, OpenAI and Google send it as
 *  reasoning blocks. xAI and DeepSeek send it beside the content, as `reasoning_content`. */
export function thinkingText(chunk: { content: unknown; contentBlocks?: unknown; additional_kwargs?: Record<string, unknown> }): string {
  const blocks = (chunk.contentBlocks ?? chunk.content) as { type: string; reasoning?: string; thinking?: string }[] | string;
  const fromBlocks = Array.isArray(blocks)
    ? blocks.map((b) => (b.type === "reasoning" ? (b.reasoning ?? "") : b.type === "thinking" ? (b.thinking ?? "") : "")).join("")
    : "";
  if (fromBlocks) return fromBlocks;
  const beside = chunk.additional_kwargs?.reasoning_content;
  return typeof beside === "string" ? beside : "";
}
