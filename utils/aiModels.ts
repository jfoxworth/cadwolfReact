// Shared by the client (chat model picker) and the server (chat route, profile API) — keep free
// of server-only imports.
// The lists themselves live in lib/ai/catalog.ts.
import { CLAUDE_MODELS, EFFORTS } from "@/lib/ai/catalog";

export const AI_MODELS = CLAUDE_MODELS;

export type AiModelKey = (typeof AI_MODELS)[number]["key"];

export const DEFAULT_MODEL_KEY: AiModelKey = "haiku";

export function isAiModelKey(value: unknown): value is AiModelKey {
  return AI_MODELS.some((m) => m.key === value);
}

export function resolveModelId(key: AiModelKey): string {
  return AI_MODELS.find((m) => m.key === key)!.id;
}

// Values are the exact strings the API accepts for output_config.effort.
export const AI_EFFORTS = EFFORTS;

export type AiEffortKey = (typeof AI_EFFORTS)[number]["key"];

export const DEFAULT_EFFORT_KEY: AiEffortKey = "medium";

export function isAiEffortKey(value: unknown): value is AiEffortKey {
  return AI_EFFORTS.some((e) => e.key === value);
}
