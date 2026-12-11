import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { getSessionUserOrNull } from "@/utils/getSessionUser";
import { BRANDS, DEFAULT_EFFORT, DEFAULT_MODEL, DEFAULT_PROVIDER, EFFORTS, MODELS } from "@/lib/ai/catalog";
import { availableProviders } from "@/lib/ai/models";
import { Playground } from "./Playground";

export const metadata: Metadata = {
  title: "Document build playground — Engentic",
};

// Run a whole Document Build and see, for every model call, what was sent, the thinking and the result.
// Same access rule as the chat: only the allow-listed user (ALLOWED_CHAT_USER_ID).
export default async function PlaygroundPage() {
  const session = await getSessionUserOrNull();
  if (!session) redirect("/login");

  const allowed = process.env.ALLOWED_CHAT_USER_ID ? parseInt(process.env.ALLOWED_CHAT_USER_ID) : null;
  if (!allowed || session.userId !== allowed) notFound();

  return (
    <Playground
      providers={availableProviders().map((key) => ({
        key,
        label: BRANDS[key],
        models: MODELS[key].map(({ key, label, efforts }) => ({ key, label, efforts: [...efforts] })),
      }))}
      efforts={EFFORTS.map(({ key, label }) => ({ key, label }))}
      defaultProvider={DEFAULT_PROVIDER}
      defaultModel={DEFAULT_MODEL}
      defaultEffort={DEFAULT_EFFORT}
    />
  );
}
