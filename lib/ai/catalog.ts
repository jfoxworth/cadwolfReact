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

/** What can be picked, by company. The other companies are added in Phase 5. */
export const MODELS: Record<Provider, readonly ModelInfo[]> = {
  anthropic: CLAUDE_MODELS,
  openai: [],
  google: [],
  xai: [],
  deepseek: [],
};

export function findModel(provider: Provider, key: string): ModelInfo | null {
  return MODELS[provider]?.find((m) => m.key === key) ?? null;
}

/** The company's name for display. Anything unrecognised is shown as it was stored. */
export function brandLabel(provider: string): string {
  return BRANDS[provider as Provider] ?? provider;
}
