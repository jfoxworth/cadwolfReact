import { ChatGoogle } from "@langchain/google";
async function main() {
  const model = new ChatGoogle({ model: "gemini-3.8-flash", maxOutputTokens: 4000, reasoningEffort: "high" } as any);
  const q = "A 20 mm steel rod carries 30 kN. Work out the stress carefully, then check it two other ways.";
  const a: any = await model.invoke(q);
  console.log("invoke:", JSON.stringify(a.usage_metadata), "| finish:", a.response_metadata?.finish_reason ?? a.response_metadata?.finishReason);
  let s: any; for await (const c of await model.stream(q)) s = s ? s.concat(c) : c;
  console.log("stream:", JSON.stringify(s.usage_metadata), "| metadata:", JSON.stringify(s.response_metadata).slice(0, 300));
}
main();
