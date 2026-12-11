// A coordinator, main or system, as a graph:
//
//   read -> structure -> requirements -> interfaces -> details -> orientation -> write
//   (structure goes straight to write when it finds nothing beneath)
//
// What each reads is in agents/rootCoordinator.ts and agents/systemCoordinator.ts, the passes'
// tools and checks in agents/designPasses.ts, and the writing in agents/coordinator.ts.
import { HumanMessage, type BaseMessage } from "@langchain/core/messages";
import { END, START, StateGraph, StateSchema } from "@langchain/langgraph";
import { z } from "zod";
import { decided, loadPrompt, requirementList, writeDesigns, type CoordinatorRun } from "@/agents/coordinator";
import type { DesignChild, DesignInterface, DesignNote, DesignRequirement } from "@/agents/designDocumentFormat";
import {
  DETAILS_TOOL, INTERFACES_TOOL, REQUIREMENTS_TOOL, STRUCTURE_TOOL, cleanAssignments, cleanInterfaces,
  cleanNotes, cleanQuestions, cleanStructure, orientationTool,
  type DetailsAnswer, type InterfacesAnswer, type OrientationAnswer, type PassName,
  type RequirementsAnswer, type StructureAnswer,
} from "@/agents/designPasses";
import { readRoot } from "@/agents/rootCoordinator";
import { readSystem } from "@/agents/systemCoordinator";
import type { AgentContext, AgentFn, AgentResult } from "@/agents/types";
import { replyEnd } from "@/lib/ai/reply";
import { AgentRunContext, MAX_TOKENS, agentContext, askModel, toolUses, type AgentConfig } from "./agentShared";

const lc = (s: string) => s.trim().toLowerCase();

const CoordinatorState = new StateSchema({
  role: z.enum(["root-coordinator", "system-coordinator"]).default("root-coordinator"),
  partTreeId: z.number().optional(),
  prompt: z.string().optional(),
  /** The design document the coordinator starts from: for the root, the part tree's own id. */
  designDocumentId: z.number().optional(),
  /** A system coordinator's system. */
  targetId: z.number().optional(),

  run: z.any(),
  children: z.array(z.any()).default(() => []),
  assigned: z.array(z.any()).default(() => []),
  childInterfaces: z.array(z.any()).default(() => []),
  given: z.array(z.any()).default(() => []),
  intent: z.array(z.any()).default(() => []),
  questions: z.array(z.string()).default(() => []),
  ownOrientation: z.string().default(""),
  notices: z.array(z.string()).default(() => []),
  result: z.any(),
});

type State = typeof CoordinatorState.State;

/** One model call for one pass. One retry if the model answers in prose instead of calling the
 *  tool. tool_choice stays on auto: forcing a tool is rejected by some of the current models. */
async function callTool<T>(
  ctx: AgentContext, label: string, system: string, tool: typeof STRUCTURE_TOOL, userMessage: string,
): Promise<T> {
  const messages: BaseMessage[] = [new HumanMessage(userMessage)];
  let stopReason: string | null = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    const reply = await askModel(ctx, system, [tool], messages);
    stopReason = (reply.additional_kwargs?.stop_reason as string | undefined) ?? null;
    // A cut-off answer can still contain a half-written tool call; never use it.
    if (replyEnd(reply) === "cut_off") {
      throw new Error(`${label}: the model's answer was cut off at ${MAX_TOKENS} tokens.`);
    }
    const use = toolUses(reply).find((u) => u.name === tool.name);
    if (use) return use.input as T;

    messages.push(reply, new HumanMessage(`Call ${tool.name} now. It is your only output.`));
  }
  throw new Error(`${label}: the model did not call ${tool.name} (stopped: ${stopReason ?? "unknown"}).`);
}

/** Asks for one pass, showing it what the passes before it decided. */
async function ask<T>(
  state: State, config: AgentConfig, pass: PassName, tool: typeof STRUCTURE_TOOL, earlier: [string, unknown][],
): Promise<T> {
  const ctx = agentContext(config, state);
  const run = state.run as CoordinatorRun;
  ctx.emit({ type: "notice", message: `${run.scopeName}: ${pass} pass…` });
  const message = [
    `${run.context}\n\n# Requirements to assign (N is the id)\n${requirementList(run.requirements)}`,
    earlier.length ? `# Decided so far\n${decided(earlier)}` : "",
    `Do the ${pass} pass now.`,
  ].filter(Boolean).join("\n\n");
  return callTool<T>(ctx, `${run.scopeName} (${pass})`, loadPrompt(pass), tool, message);
}

const listed = (children: DesignChild[]) => children.map(({ name, kind, count, purpose }) => ({ name, kind, count, purpose }));

async function read(state: State, config: AgentConfig) {
  const ctx = agentContext(config, state);
  const task = { agent: state.role, designDocumentId: state.designDocumentId ?? ctx.partTreeId, targetId: state.targetId, dependsOn: [] };
  const run = state.role === "root-coordinator" ? await readRoot(task, ctx) : await readSystem(task, ctx);
  // Everything an earlier run in the same Studio conversation decided is cleared.
  return {
    run, children: [], assigned: [], childInterfaces: [], given: [], intent: [], questions: [], notices: [],
    ownOrientation: run.above?.orientation ?? "",
  };
}

/** Only which systems and parts exist directly beneath. */
async function structure(state: State, config: AgentConfig) {
  const run = state.run as CoordinatorRun;
  const answer = await ask<StructureAnswer>(state, config, "structure", STRUCTURE_TOOL, []);
  const children = cleanStructure(answer);
  const questions = cleanQuestions(answer.openQuestions);
  if (children.length > 0) return { children, questions };
  // Nothing beneath: every requirement stays with this system.
  const assigned = cleanAssignments({ assignments: [] }, run.requirements, children, [])
    .map((r) => ({ ...r, scope: "system" as const, children: [] }));
  return { children, questions, assigned, notices: ["The passes found no systems or parts beneath it."] };
}

/** Who each requirement applies to. */
async function requirements(state: State, config: AgentConfig) {
  const run = state.run as CoordinatorRun;
  const children = state.children as DesignChild[];
  const answer = await ask<RequirementsAnswer>(state, config, "requirements", REQUIREMENTS_TOOL, [["Structure", listed(children)]]);
  const notices = [...state.notices];
  const assigned = cleanAssignments(answer, run.requirements, children, notices);
  return { assigned, notices, questions: cleanQuestions(state.questions, answer.openQuestions) };
}

/** What each child needs and gives. */
async function interfaces(state: State, config: AgentConfig) {
  const children = state.children as DesignChild[];
  const answer = await ask<InterfacesAnswer>(state, config, "interfaces", INTERFACES_TOOL, [
    ["Structure", listed(children)], ["Requirement assignments", state.assigned as DesignRequirement[]],
  ]);
  const notices = [...state.notices];
  return { childInterfaces: cleanInterfaces(answer, children, notices), notices, questions: cleanQuestions(state.questions, answer.openQuestions) };
}

/** The given parameters and the design intent the documents state. */
async function details(state: State, config: AgentConfig) {
  const run = state.run as CoordinatorRun;
  const children = state.children as DesignChild[];
  const answer = await ask<DetailsAnswer>(state, config, "details", DETAILS_TOOL, [
    ["Structure", listed(children)], ["Requirement assignments", state.assigned], ["Interfaces", state.childInterfaces],
  ]);
  return {
    given: cleanNotes(answer.given, children, run.scopeName),
    intent: cleanNotes(answer.intent, children, run.scopeName),
    questions: cleanQuestions(state.questions, answer.openQuestions),
  };
}

/** Prose for the agent that picks each document up. */
async function orientation(state: State, config: AgentConfig) {
  const run = state.run as CoordinatorRun;
  const children = (state.children as DesignChild[]).map((c) => ({ ...c }));
  const answer = await ask<OrientationAnswer>(state, config, "orientation", orientationTool(run.kind === "root"), [
    ["Structure", listed(children)], ["Requirement assignments", state.assigned], ["Interfaces", state.childInterfaces],
    ["Given parameters", state.given as DesignNote[]], ["Design intent", state.intent as DesignNote[]],
  ]);
  for (const c of answer.children ?? []) {
    const child = children.find((x) => lc(x.name) === lc(String(c?.name ?? "")));
    if (child && typeof c.text === "string") child.orientation = c.text.trim();
  }
  const blank = children.filter((c) => !c.orientation).map((c) => c.name);
  return {
    children,
    ownOrientation: run.kind === "root" && typeof answer.system === "string" ? answer.system.trim() : state.ownOrientation,
    notices: blank.length ? [...state.notices, `No orientation was written for: ${blank.join(", ")}.`] : state.notices,
  };
}

async function write(state: State, config: AgentConfig) {
  const ctx = agentContext(config, state);
  const run = state.run as CoordinatorRun;
  state.notices.forEach((message) => ctx.emit({ type: "notice", message: `${run.scopeName}: ${message}` }));
  const result = await writeDesigns(run, {
    children: state.children as DesignChild[],
    assigned: state.assigned as DesignRequirement[],
    interfaces: state.childInterfaces as DesignInterface[],
    given: state.given as DesignNote[],
    intent: state.intent as DesignNote[],
    questions: state.questions,
    orientation: state.ownOrientation,
  }, ctx);
  ctx.emit({ type: "agent_done", agent: run.agent, fileId: result.designDocumentId });
  return { result };
}

export const coordinatorGraph = new StateGraph(CoordinatorState, AgentRunContext)
  .addNode("read", read)
  .addNode("structure", structure)
  .addNode("requirements", requirements)
  .addNode("interfaces", interfaces)
  .addNode("details", details)
  .addNode("orientation", orientation)
  .addNode("write", write)
  .addEdge(START, "read")
  .addEdge("read", "structure")
  .addConditionalEdges("structure", (s: State) => (s.children.length > 0 ? "requirements" : "write"), ["requirements", "write"])
  .addEdge("requirements", "interfaces")
  .addEdge("interfaces", "details")
  .addEdge("details", "orientation")
  .addEdge("orientation", "write")
  .addEdge("write", END)
  .compile();

/** The coordinator as the build starts it. */
export const coordinatorAgent: AgentFn = async (task, ctx) => {
  const final = await coordinatorGraph.invoke(
    {
      role: task.agent as "root-coordinator" | "system-coordinator",
      partTreeId: ctx.partTreeId,
      prompt: ctx.prompt,
      designDocumentId: task.designDocumentId,
      targetId: task.targetId,
    },
    { context: { agent: ctx } as never, recursionLimit: 25 },
  );
  return final.result as AgentResult;
};
