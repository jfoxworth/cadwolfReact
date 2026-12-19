// The companies and models the app knows about. Shared by the browser (pickers, usage views) and
// the server — keep free of server-only imports. Prices are in rates.ts.

export const BRANDS = {
  anthropic: "Claude",
  openai: "OpenAI",
  google: "Google",
  xai: "xAI",
  deepseek: "DeepSeek",
} as const;

export type Provider = keyof typeof BRANDS;

export const EFFORTS = [
  { key: "low", label: "Low" },
  { key: "medium", label: "Medium" },
  { key: "high", label: "High" },
  { key: "xhigh", label: "XHigh" },
  { key: "max", label: "Max" },
] as const;

export type EffortKey = (typeof EFFORTS)[number]["key"];

export interface ModelInfo {
  /** Our short name, stored on the user and in the usage log. */
  key: string;
  label: string;
  /** The id sent to the company's API. */
  id: string;
  efforts: readonly EffortKey[];
  images: boolean;
  maxOutput: number;
}

const ALL_EFFORTS = EFFORTS.map((e) => e.key);

export const CLAUDE_MODELS = [
  { key: "haiku", label: "Haiku", id: "claude-haiku-5-5", efforts: ALL_EFFORTS, images: true, maxOutput: 128_000 },
  { key: "sonnet", label: "Sonnet", id: "claude-sonnet-5-5", efforts: ALL_EFFORTS, images: true, maxOutput: 128_000 },
  { key: "opus", label: "Opus", id: "claude-opus-5-5", efforts: ALL_EFFORTS, images: true, maxOutput: 128_000 },
] as const satisfies readonly ModelInfo[];

const UP_TO_HIGH = ["low", "medium", "high"] as const;
const UP_TO_XHIGH = ["low", "medium", "high", "xhigh"] as const;

/** What can be picked, by company. A company with no API key on the server is hidden. */
export const MODELS: Record<Provider, readonly ModelInfo[]> = {
  anthropic: CLAUDE_MODELS,
  openai: [
    { key: "luna", label: "GPT-6 Luna", id: "gpt-6-luna", efforts: ALL_EFFORTS, images: true, maxOutput: 128_000 },
    { key: "terra", label: "GPT-6.1 Terra", id: "gpt-6.1-terra", efforts: ALL_EFFORTS, images: true, maxOutput: 128_000 },
    { key: "sol", label: "GPT-6.2 Sol", id: "gpt-6.2-sol", efforts: ALL_EFFORTS, images: true, maxOutput: 128_000 },
    { key: "astra", label: "GPT-6.2 Astra", id: "gpt-6.2-astra", efforts: ALL_EFFORTS, images: true, maxOutput: 128_000 },
  ],
  google: [
    { key: "flash", label: "Gemini 3.8 Flash", id: "gemini-3.8-flash", efforts: UP_TO_HIGH, images: true, maxOutput: 64_000 },
    { key: "carbon", label: "Gemini 4 Carbon", id: "gemini-4-carbon", efforts: UP_TO_HIGH, images: true, maxOutput: 64_000 },
  ],
  xai: [
    { key: "grok", label: "Grok 4.7", id: "grok-4.7", efforts: UP_TO_XHIGH, images: true, maxOutput: 128_000 },
  ],
  // Run by Fireworks on its US-only endpoint, not by DeepSeek.
  deepseek: [
    { key: "flash", label: "V4.1 Flash", id: "accounts/fireworks/routers/deepseek-v4p1-flash-us", efforts: UP_TO_HIGH, images: true, maxOutput: 128_000 },
  ],
};

export const PROVIDERS = Object.keys(BRANDS) as Provider[];

export interface ModelChoice {
  provider: Provider;
  /** A key from MODELS, never a raw model id. */
  model: string;
  /** Left out, the company's own default applies. */
  effort?: EffortKey;
}

export const DEFAULT_PROVIDER: Provider = "anthropic";
export const DEFAULT_MODEL = "haiku";
export const DEFAULT_EFFORT: EffortKey = "high";

export function isProvider(value: unknown): value is Provider {
  return PROVIDERS.includes(value as Provider);
}

export function isEffort(value: unknown): value is EffortKey {
  return EFFORTS.some((e) => e.key === value);
}

/** The effort to use with a model: the one asked for if the model has it, otherwise the closest
 *  level below it that the model does have. */
export function fitEffort(info: ModelInfo, effort: EffortKey): EffortKey {
  const rank = (key: EffortKey) => EFFORTS.findIndex((e) => e.key === key);
  const below = info.efforts.filter((e) => rank(e) <= rank(effort));
  return below[below.length - 1] ?? info.efforts[0];
}

/** The next effort up that the model has, or the same one if it has none higher. */
export function nextEffort(info: ModelInfo, effort: EffortKey): EffortKey {
  const rank = (key: EffortKey) => EFFORTS.findIndex((e) => e.key === key);
  return info.efforts.find((e) => rank(e) > rank(effort)) ?? effort;
}

/** A company and model that exist, from the first of these that names one, with an effort the
 *  model has. `available` limits it to companies the server has a key for. */
export function resolveChoice(
  wanted: { provider?: unknown; model?: unknown; effort?: unknown }[],
  available: readonly Provider[] = PROVIDERS,
): Required<ModelChoice> {
  const found = wanted.find((w) => isProvider(w.provider) && available.includes(w.provider) && findModel(w.provider, String(w.model)));
  const provider = (found?.provider as Provider | undefined) ?? DEFAULT_PROVIDER;
  const model = found ? String(found.model) : DEFAULT_MODEL;
  const effort = wanted.map((w) => w.effort).find(isEffort) ?? DEFAULT_EFFORT;
  return { provider, model, effort: fitEffort(findModel(provider, model)!, effort) };
}

export function findModel(provider: Provider, key: string): ModelInfo | null {
  return MODELS[provider]?.find((m) => m.key === key) ?? null;
}

/** The choice a graph run asks for, as Studio or a caller gives it. A model with no company named
 *  is a Claude model. */
export function runChoice(values: { provider?: string; model?: string; effort?: string }): Required<ModelChoice> {
  return resolveChoice([{ ...values, provider: values.provider ?? DEFAULT_PROVIDER }]);
}

/** "Claude Haiku", "OpenAI GPT-6 Luna". Anything unrecognised is shown as it was stored. */
export function modelName(provider: string, model: string): string {
  return `${brandLabel(provider)} ${isProvider(provider) ? (findModel(provider, model)?.label ?? model) : model}`;
}

/** What the company calls this setting, which Claude calls effort. */
export function effortLabel(provider: string): string {
  switch (provider) {
    case "openai":
    case "xai":
    case "deepseek":
      return "Reasoning effort";
    case "google":
      return "Thinking level";
    default:
      return "Effort";
  }
}

/** The company's name for display. Anything unrecognised is shown as it was stored. */
export function brandLabel(provider: string): string {
  return BRANDS[provider as Provider] ?? provider;
}
