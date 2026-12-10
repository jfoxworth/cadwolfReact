import { ChatAnthropic } from "@langchain/anthropic";
import { SystemMessage, HumanMessage, ToolMessage, type AIMessageChunk, type BaseMessage } from "@langchain/core/messages";
import { readFileSync } from "node:fs";
import { getDocumentTools } from "@/app/api/chat/tools";
import { callCost } from "@/utils/aiPricing";
const messageCost = (m: "haiku", x: { usage: any }) => callCost(m, { input: x.usage.input_tokens, cacheRead: x.usage.cache_read_input_tokens ?? 0, cacheWrite: x.usage.cache_creation_input_tokens ?? 0, output: x.usage.output_tokens }).total;

const system = readFileSync("prompts/_shared.md", "utf8") + "\n\n" + readFileSync("prompts/document.md", "utf8");
const bodies: any[] = [];
const rawUsage: any[] = []; const texts: Promise<string>[] = [];
const spy: typeof fetch = async (url, init) => {
  bodies.push(JSON.parse(String(init?.body)));
  const res = await fetch(url, init);
  const copy = res.clone(); texts.push(res.clone().text());
  rawUsage.push(copy.text().then((t) => [...t.matchAll(/"usage":(\{(?:[^{}]|\{[^{}]*\})*\})/g)].map((m) => m[1])));
  return res;
};
const model = new ChatAnthropic({
  model: "claude-haiku-5-5", maxTokens: 4000,
  thinking: { type: "adaptive", display: "summarized" } as any,
  outputConfig: { effort: "high" },
  clientOptions: { fetch: spy },
});
const tools = getDocumentTools("build").map((t: any) => ({ name: t.name, description: t.description, input_schema: t.input_schema }));
const bound = model.bindTools(tools);
const opts = { cache_control: { type: "ephemeral" as const } };
const messages: BaseMessage[] = [
  new SystemMessage({ content: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }] }),
  new HumanMessage("A steel rod 20 mm in diameter carries 30 kN in tension. Think it through, then use a tool to put the stress calculation in the document."),
];
let total = 0;
for (let round = 1; round <= 2; round++) {
  let full: AIMessageChunk | undefined;
  for await (const c of await bound.stream(messages, opts)) full = full ? full.concat(c) : c;
  const m = full!;
  const u: any = m.usage_metadata;
  const blocks = Array.isArray(m.content) ? m.content.map((b: any) => b.type + (b.type === "thinking" ? `(${(b.thinking ?? "").length} chars, signature ${b.signature ? "yes" : "no"})` : "")) : "string";
  console.log(`--- round ${round}`);
  console.log("blocks:", blocks);
  console.log("tool calls:", m.tool_calls?.map((t) => `${t.name} ${JSON.stringify(t.args).slice(0, 120)}`));
  console.log("stop:", m.response_metadata?.stop_reason ?? m.additional_kwargs?.stop_reason);
  console.log("usage_metadata:", JSON.stringify(u));
  console.log("raw stop_reason:", [...(await texts[round - 1]).matchAll(/"stop_reason":\s*("[a-z_]+")/g)].map((x) => x[1]));
  const cost = messageCost("haiku", { usage: {
    input_tokens: u.input_tokens - (u.input_token_details?.cache_read ?? 0) - (u.input_token_details?.cache_creation ?? 0),
    cache_read_input_tokens: u.input_token_details?.cache_read, cache_creation_input_tokens: u.input_token_details?.cache_creation,
    output_tokens: u.output_tokens } });
  total += cost;
  const b = bodies[round - 1];
  console.log("sent:", JSON.stringify({ model: b.model, thinking: b.thinking, output_config: b.output_config, cache_control: b.cache_control, system_cache_control: b.system?.[0]?.cache_control, tools: b.tools?.length, stream: b.stream }));
  if (!m.tool_calls?.length) break;
  messages.push(m, ...m.tool_calls.map((t) => new ToolMessage({ tool_call_id: t.id!, content: "Done." })));
}
console.log("approx cost $", total.toFixed(5));
