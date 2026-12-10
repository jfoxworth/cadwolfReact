import { ChatAnthropic } from "@langchain/anthropic";
import { ChatOpenAI } from "@langchain/openai";
import { ChatXAI } from "@langchain/xai";
import { ChatGoogle } from "@langchain/google";
import * as chat from "@/app/api/chat/tools";
import * as build from "@/app/api/chat/documentBuild";
import * as design from "@/agents/designPasses";
import * as part from "@/agents/partAgentTools";
import * as gen from "@/app/api/part-tree/generate-document/tool";
import { writeFileSync } from "node:fs";

const all = new Map<string, any>();
const add = (where: string, t: any) => all.set(`${where}:${t.name}`, t);
for (const [n, list] of Object.entries({ doc: chat.CHAT_TOOLS, workspace: chat.WORKSPACE_TOOLS, parttree: chat.PART_TREE_TOOLS, dataset: chat.DATASET_TOOLS })) list.forEach((t) => add(n, t));
[chat.SEARCH_TOOL, chat.READ_DOCUMENT_TOOL, chat.READ_PART_TREE_TOOL].forEach((t) => add("server", t));
[build.CLASSIFY_TOOL, build.SOLVE_PROBLEM_TOOL, build.ADD_STEPS_TOOL, build.WRITE_DOCUMENT_TOOL].forEach((t) => add("build", t));
[design.STRUCTURE_TOOL, design.REQUIREMENTS_TOOL, design.INTERFACES_TOOL, design.DETAILS_TOOL, design.orientationTool(true)].forEach((t) => add("design", t));
[part.WRITE_CALCULATION_TOOL, part.WRITE_DOCUMENT_TOOL, part.LOOKUP_MATERIAL_TOOL].forEach((t) => add("part", t));
add("generate", gen.GENERATE_DOCUMENT_CONTENT_TOOL);

function problems(s: any, v: any, path = "args"): string[] {
  if (!s) return [];
  const type = Array.isArray(v) ? "array" : v === null ? "null" : typeof v === "number" && Number.isInteger(v) ? "integer" : typeof v;
  const want = s.type ? [s.type].flat() : [];
  if (want.length && !want.includes(type) && !(type === "integer" && want.includes("number"))) return [`${path} is ${type}, wanted ${want.join("|")}`];
  if (s.enum && !s.enum.includes(v)) return [`${path} not in enum`];
  if (type === "array") return v.flatMap((x: any, i: number) => problems(s.items, x, `${path}[${i}]`));
  if (type === "object") return [
    ...(s.required ?? []).filter((k: string) => !(k in v)).map((k: string) => `${path}.${k} missing`),
    ...Object.entries(v).flatMap(([k, x]) => problems(s.properties?.[k], x, `${path}.${k}`)),
  ];
  return [];
}

const models: Record<string, any> = {
  "deepseek-v4p1-flash-us": new ChatOpenAI({ model: "accounts/fireworks/routers/deepseek-v4p1-flash-us", maxTokens: 4000, apiKey: process.env.FIREWORKS_API_KEY || "missing", useResponsesApi: false, configuration: { baseURL: "https://us.api.fireworks.ai/inference/v1" } }),
  "grok-4.7": new ChatXAI({ model: "grok-4.7", maxTokens: 4000 }),
  "claude-haiku-5-5": new ChatAnthropic({ model: "claude-haiku-5-5", maxTokens: 4000, outputConfig: { effort: "low" } }),
  "gpt-6-luna": new ChatOpenAI({ model: "gpt-6-luna", maxTokens: 4000, useResponsesApi: true, reasoning: { effort: "low" } }),
  "gemini-3.5-flash-lite": new ChatGoogle({ model: "gemini-3.5-flash-lite", maxOutputTokens: 4000 }),
};
const only = process.env.ONLY ? new RegExp(process.env.ONLY) : null;
if (only) for (const k of [...all.keys()]) if (!only.test(k)) all.delete(k);
const record: any = {};
for (const [name, model] of Object.entries(models).filter(([n]) => n.startsWith(process.env.MODEL ?? ""))) {
  const fails: string[] = []; let ok = 0, input = 0, output = 0;
  const entries = [...all.entries()];
  for (let i = 0; i < entries.length; i += 5) await Promise.all(entries.slice(i, i + 5).map(async ([key, t]) => {
    try {
      const bound = model.bindTools([{ type: "function", function: { name: t.name, description: t.description, parameters: t.input_schema } }]);
      const m: any = await bound.invoke(`This is a test. Call the ${t.name} tool exactly once, with a short made-up example about a steel bracket. Fill in every required field. All ids are 12, all names are "bracket", the user has already confirmed, and nothing needs checking first. Current listing: id 12 is a Document named bracket and id 34 is a WORKSPACE-typed folder named parts, so move 12 into 34 if moving.`);
      input += m.usage_metadata?.input_tokens ?? 0; output += m.usage_metadata?.output_tokens ?? 0;
      const call = m.tool_calls?.[0];
      record[`${name} ${key}`] = { usage: m.usage_metadata, raw: m.response_metadata?.usage ?? m.response_metadata?.usage_metadata, call };
      if (!call) return fails.push(`${key}: no tool call (${m.invalid_tool_calls?.[0]?.error ?? m.response_metadata?.finish_reason ?? "?"})`);
      const p = problems(t.input_schema, call.args);
      if (call.name !== t.name || p.length) return fails.push(`${key}: ${p.slice(0, 3).join("; ") || "wrong name " + call.name}`);
      ok++;
    } catch (e: any) { fails.push(`${key}: ERROR ${String(e.message).slice(0, 250)}`); }
  }));
  console.log(`\n${name}: ${ok}/${all.size} passed, tokens in ${input} out ${output}`);
  fails.forEach((f) => console.log("  " + f));
}
writeFileSync(`phase0-checks/tools-record-${process.env.MODEL ?? "all"}.json`, JSON.stringify(record, null, 1));
