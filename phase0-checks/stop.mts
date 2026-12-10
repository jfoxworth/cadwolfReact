import { ChatAnthropic } from "@langchain/anthropic";
let raw: Promise<string> | undefined;
const spy: typeof fetch = async (u, i) => { const r = await fetch(u, i); raw = r.clone().text(); return r; };
const model = new ChatAnthropic({ model: "claude-haiku-5-5", maxTokens: 2000, thinking: { type: "adaptive" } as any, outputConfig: { effort: "low" }, clientOptions: { fetch: spy } });
const bound = model.bindTools([{ name: "set_value", description: "Set a value", input_schema: { type: "object", properties: { v: { type: "number" } }, required: ["v"] } }]);
for (const mode of ["stream", "invoke", "stream-cut-off"]) {
  const m0 = mode === "stream-cut-off" ? bound.withConfig({ maxTokens: 20 } as any) : bound;
  let m: any;
  if (mode === "invoke") m = await bound.invoke("Call set_value with 5.");
  else if (mode === "stream") for await (const c of await m0.stream("Call set_value with 5.")) m = m ? m.concat(c) : c;
  else {
    const small = new ChatAnthropic({ model: "claude-haiku-5-5", maxTokens: 20, outputConfig: { effort: "low" }, clientOptions: { fetch: spy } });
    for await (const c of await small.stream("Write a 200 word story.")) m = m ? m.concat(c) : c;
  }
  console.log(`--- ${mode}`);
  console.log("raw stop_reason:", [...(await raw!).matchAll(/"stop_reason":\s*("[a-z_]+")/g)].map((x) => x[1]));
  console.log("response_metadata:", JSON.stringify(m.response_metadata));
  console.log("additional_kwargs:", JSON.stringify(m.additional_kwargs));
  console.log("usage_metadata:", JSON.stringify(m.usage_metadata));
}
