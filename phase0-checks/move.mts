import { ChatOpenAI } from "@langchain/openai";
import { WORKSPACE_TOOLS } from "@/app/api/chat/tools";
async function main() {
  const t: any = WORKSPACE_TOOLS.find((x) => x.name === "move_file");
  const model = new ChatOpenAI({ model: "accounts/fireworks/routers/deepseek-v4p1-flash-us", maxTokens: 4000, apiKey: process.env.FIREWORKS_API_KEY, useResponsesApi: false, configuration: { baseURL: "https://us.api.fireworks.ai/inference/v1" } });
  const m = await model.bindTools([{ type: "function", function: { name: t.name, description: t.description, parameters: t.input_schema } }])
    .invoke("Call move_file once: move the file with id 12 into the folder with id 34. The user has already confirmed. Current listing: id 12 is a Document named bracket; id 34 is a WORKSPACE-typed folder named parts.");
  console.log("tool calls:", JSON.stringify(m.tool_calls?.map((c) => [c.name, c.args])), "| text:", String(m.content).slice(0, 300));
}
main();
