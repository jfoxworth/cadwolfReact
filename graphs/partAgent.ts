// A part agent as a graph:
//
//   gather -> calculate <-> checkCalculation -> startDocument -> write <-> checkDocument -> save
//   (gather ends at once for a part the build may not overwrite)
//
// What it may import, its checks and its prompts are in agents/partAgent.ts.
import { HumanMessage, ToolMessage, type AIMessageChunk, type BaseMessage } from "@langchain/core/messages";
import { END, START, StateGraph, StateSchema } from "@langchain/langgraph";
import { z } from "zod";
import { designText, readDesignDocument } from "@/agents/designDocumentFormat";
import {
  MAX_CALCULATION_ROUNDS, MAX_DOCUMENT_ROUNDS, calculationPrompt, evaluateCalculation, evaluateDocument,
  formatOptions, formatSteps, importOptions, plainDocument, readPrompt,
  type Calculation, type ImportOption,
} from "@/agents/partAgent";
import {
  LOOKUP_MATERIAL_TOOL, LOOKUP_MATERIAL_TOOL_NAME, WRITE_CALCULATION_TOOL, WRITE_CALCULATION_TOOL_NAME,
  WRITE_DOCUMENT_TOOL, WRITE_DOCUMENT_TOOL_NAME, lookupMaterial,
  type WriteCalculationInput, type WriteDocumentInput,
} from "@/agents/partAgentTools";
import type { AgentContext, AgentFn } from "@/agents/types";
import { partDocumentIsWritable, writePartDocument } from "@/agents/writePartDocument";
import type { DesignBlock } from "@/agents/writeDesignDocument";
import { replyEnd } from "@/lib/ai/reply";
import { db } from "@/utils/db";
import { AgentRunContext, MAX_TOKENS, agentContext, askModel, toolUses, type AgentConfig } from "./agentShared";

const AGENT = "part-agent" as const;

const PartState = new StateSchema({
  partTreeId: z.number().optional(),
  /** The part's file, and its design document. */
  targetId: z.number().optional(),
  designDocumentId: z.number().optional(),

  partName: z.string().default(""),
  /** The part already has content the build did not write, so it is left alone. */
  skipped: z.boolean().default(false),
  header: z.array(z.string()).default(() => []),
  options: z.array(z.any()).default(() => []),
  /** The current stage's conversation. */
  work: z.array(z.any()).default(() => []),
  round: z.number().default(0),
  nudged: z.boolean().default(false),
  stageDone: z.boolean().default(false),
  calculation: z.any().default(null),
  /** The finished document's blocks, once the model has written a valid one. */
  blocks: z.array(z.any()).default(() => []),
});

type State = typeof PartState.State;

const newStage = (message: string) => ({ work: [new HumanMessage(message)], round: 0, nudged: false, stageDone: false });
const lastReply = (state: State) => state.work[state.work.length - 1] as AIMessageChunk;
const result = (id: string, content: string, isError = false) =>
  new ToolMessage({ tool_call_id: id, content, ...(isError ? { status: "error" as const } : {}) });

async function gather(state: State, config: AgentConfig) {
  const ctx = agentContext(config, state);
  const partId = state.targetId;
  if (partId === undefined) throw new Error("A part agent needs the part it works for.");
  ctx.emit({ type: "agent_start", agent: AGENT, fileId: partId });

  const part = await db.file.findUnique({ where: { id: partId }, select: { name: true, parentId: true } });
  if (!part) throw new Error(`Part ${partId} doesn't exist.`);

  if (!(await partDocumentIsWritable(partId))) {
    ctx.emit({ type: "notice", message: `${part.name}: it already has content that was not written by the build, so it was left as it is.` });
    ctx.emit({ type: "agent_done", agent: AGENT, fileId: partId });
    return { skipped: true };
  }

  const design = await readDesignDocument(state.designDocumentId!);
  const options = await importOptions(
    design.requirements.map((r) => ({ componentId: r.id, kind: r.kind, summary: r.text })),
    partId,
    part.parentId,
  );
  const container = part.parentId
    ? await db.file.findUnique({ where: { id: part.parentId }, select: { name: true } })
    : null;

  const header = [
    `Part: ${part.name}`,
    container ? `Contained in: ${container.name}` : null,
    "",
    `Design document for this part ("Design: ${design.name}"), in full. Read the Orientation first; the other sections are structured data:`,
    designText(design),
  ].filter((l): l is string => l !== null);

  ctx.emit({ type: "notice", message: `${part.name}: calculation…` });
  return {
    partName: part.name, header, options, skipped: false, calculation: null, blocks: [],
    ...newStage([...header, "", "Available imports (use `imports` with the source id and name exactly as listed):", formatOptions(options)].join("\n")),
  };
}

/** One call for either stage. A cut-off answer can hold a half-written tool call, so it is never
 *  used: the part fails. */
async function askStage(ctx: AgentContext, state: State, label: string, system: string, tools: (typeof WRITE_DOCUMENT_TOOL)[]) {
  const reply = await askModel(ctx, system, tools, state.work as BaseMessage[]);
  if (replyEnd(reply) === "cut_off") {
    throw new Error(`${state.partName} (${label}): the model's answer was cut off at ${MAX_TOKENS} tokens.`);
  }
  return reply;
}

// ─── stage 1: the calculation ──────────────────────────────────────────────

async function calculate(state: State, config: AgentConfig) {
  const ctx = agentContext(config, state);
  if (ctx.signal.aborted) return { stageDone: true };
  const reply = await askStage(ctx, state, "calculation", calculationPrompt(), [WRITE_CALCULATION_TOOL, LOOKUP_MATERIAL_TOOL]);
  return { work: [...state.work, reply] };
}

async function checkCalculation(state: State) {
  if (state.stageDone) return {};
  const reply = lastReply(state);
  const again = (work: BaseMessage[], extra: object = {}) =>
    ({ work, round: state.round + 1, stageDone: state.round + 1 >= MAX_CALCULATION_ROUNDS, ...extra });

  const uses = toolUses(reply);
  if (uses.length === 0) {
    if (state.nudged) return { stageDone: true };
    return again([...state.work, new HumanMessage(`Call ${WRITE_CALCULATION_TOOL_NAME} now. It is your only output.`)], { nudged: true });
  }

  let calculation = state.calculation as Calculation | null;
  const results: ToolMessage[] = [];
  for (const use of uses) {
    if (use.name === LOOKUP_MATERIAL_TOOL_NAME) {
      results.push(result(use.id, lookupMaterial(String(use.input.query ?? ""))));
    } else if (use.name === WRITE_CALCULATION_TOOL_NAME) {
      calculation = await evaluateCalculation(use.input as unknown as WriteCalculationInput, state.options as ImportOption[]);
      results.push(result(use.id, calculation.text));
    } else {
      results.push(result(use.id, "Unknown tool.", true));
    }
  }
  const next = again([...state.work, ...results], { calculation });
  return calculation && calculation.problems.length === 0 ? { ...next, stageDone: true } : next;
}

// ─── stage 2: the document ─────────────────────────────────────────────────

function startDocument(state: State, config: AgentConfig) {
  const ctx = agentContext(config, state);
  const calc = state.calculation as Calculation | null;
  if (!calc || calc.steps.length === 0) {
    throw new Error(`The part agent did not return a calculation for "${state.partName}".`);
  }
  ctx.emit({
    type: "notice",
    message: calc.problems.length === 0
      ? `${state.partName}: calculation solved (${calc.steps.length} steps).`
      : `${state.partName}: calculation has ${calc.problems.length} unresolved problem${calc.problems.length === 1 ? "" : "s"}: ${calc.problems.slice(0, 3).join(" | ")}`,
  });

  ctx.emit({ type: "notice", message: `${state.partName}: writing the document…` });
  const imported = calc.imports.length
    ? calc.imports.map((i) => `- ${i.localAlias} = ${i.value}${i.units ? " " + i.units : ""} (from "${i.sourceFileName}", ${i.sourceVariableName})`).join("\n")
    : "(none)";
  return newStage([
    ...state.header,
    "",
    "Values imported from elsewhere:",
    imported,
    "",
    "The solved calculation, in order. Place each step once, as an equation block, by its number:",
    formatSteps(calc),
    calc.problems.length
      ? `\nUnresolved problems with this calculation. State them plainly in the document:\n${calc.problems.join("\n")}`
      : "",
  ].join("\n"));
}

async function write(state: State, config: AgentConfig) {
  const ctx = agentContext(config, state);
  if (ctx.signal.aborted) return { stageDone: true };
  const reply = await askStage(ctx, state, "document", readPrompt("part-document.md"), [WRITE_DOCUMENT_TOOL]);
  return { work: [...state.work, reply] };
}

function checkDocument(state: State) {
  if (state.stageDone) return {};
  const reply = lastReply(state);
  const again = (work: BaseMessage[], extra: object = {}) =>
    ({ work, round: state.round + 1, stageDone: state.round + 1 >= MAX_DOCUMENT_ROUNDS, ...extra });

  const uses = toolUses(reply);
  if (uses.length === 0) {
    if (state.nudged) return { stageDone: true };
    return again([...state.work, new HumanMessage(`Call ${WRITE_DOCUMENT_TOOL_NAME} now. It is your only output.`)], { nudged: true });
  }

  const results: ToolMessage[] = [];
  let accepted: DesignBlock[] | null = null;
  for (const use of uses) {
    if (use.name !== WRITE_DOCUMENT_TOOL_NAME) {
      results.push(result(use.id, "Unknown tool.", true));
      continue;
    }
    const draft = evaluateDocument(use.input as unknown as WriteDocumentInput, state.calculation as Calculation);
    if (draft.problems.length === 0) accepted = draft.blocks;
    results.push(result(use.id, draft.problems.length
      ? `Problems:\n${draft.problems.join("\n")}\n\nFix them and call ${WRITE_DOCUMENT_TOOL_NAME} again with the whole document.`
      : "No problems. The document is saved."));
  }
  if (accepted) return { blocks: accepted, stageDone: true };
  return again([...state.work, ...results]);
}

async function save(state: State, config: AgentConfig) {
  const ctx = agentContext(config, state);
  const partId = state.targetId!;
  const calc = state.calculation as Calculation;
  let blocks = state.blocks as DesignBlock[];
  if (blocks.length === 0) {
    blocks = plainDocument(state.partName, calc);
    ctx.emit({ type: "notice", message: `${state.partName}: the writing stage did not produce a valid document, so a plain one was built from the steps and their reasons.` });
  }

  await writePartDocument({ fileId: partId, blocks, imports: calc.imports });
  ctx.emit({
    type: "notice",
    message: `${state.partName}: document written (${blocks.length} blocks, ${calc.imports.length} imports${calc.problems.length ? `, ${calc.problems.length} unresolved problem${calc.problems.length === 1 ? "" : "s"}` : ""}).`,
  });
  ctx.emit({ type: "agent_done", agent: AGENT, fileId: partId });
  return { blocks };
}

export const partAgentGraph = new StateGraph(PartState, AgentRunContext)
  .addNode("gather", gather)
  .addNode("calculate", calculate)
  .addNode("checkCalculation", checkCalculation)
  .addNode("startDocument", startDocument)
  .addNode("write", write)
  .addNode("checkDocument", checkDocument)
  .addNode("save", save)
  .addEdge(START, "gather")
  .addConditionalEdges("gather", (s: State) => (s.skipped ? END : "calculate"), ["calculate", END])
  .addEdge("calculate", "checkCalculation")
  .addConditionalEdges("checkCalculation", (s: State) => (s.stageDone ? "startDocument" : "calculate"), ["calculate", "startDocument"])
  .addEdge("startDocument", "write")
  .addEdge("write", "checkDocument")
  .addConditionalEdges("checkDocument", (s: State) => (s.stageDone ? "save" : "write"), ["write", "save"])
  .addEdge("save", END)
  .compile();

/** The part agent as the build starts it. */
export const partAgent: AgentFn = async (task, ctx) => {
  await partAgentGraph.invoke(
    { partTreeId: ctx.partTreeId, targetId: task.targetId, designDocumentId: task.designDocumentId },
    { context: { agent: ctx } as never, recursionLimit: 40 },
  );
};
