// Plain code, not a model, starts each agent: an agent runs only once the files its document
// lists as inputs already exist (PART_TREE_BUILD_PROCESS.md, "Order"). No coordinator holds the
// state of the whole build — the documents do.
import { coordinatorAgent } from "@/graphs/coordinator";
import { partAgent } from "@/graphs/partAgent";
import { researchAgent } from "./researchAgent";
import type { AgentContext, AgentFn, AgentKind, AgentResult, AgentTask } from "./types";

const AGENTS: Record<AgentKind, AgentFn> = {
  "root-coordinator": coordinatorAgent,
  "system-coordinator": coordinatorAgent,
  "part-agent": partAgent,
  "research-agent": researchAgent,
};

/** True when every file the task depends on already exists. */
export function isReady(task: AgentTask, existingFileIds: ReadonlySet<number>): boolean {
  return task.dependsOn.every((id) => existingFileIds.has(id));
}

/** Runs one agent, or reports why it was skipped. Returns what the agent handed back, or null
 *  if it didn't run. */
export async function runTask(
  task: AgentTask,
  existingFileIds: ReadonlySet<number>,
  ctx: AgentContext,
): Promise<AgentResult | null> {
  if (ctx.signal.aborted) return null;
  if (task.agent === "part-agent" && ctx.designOnly) return null;
  if (!isReady(task, existingFileIds)) {
    ctx.emit({
      type: "notice",
      message: `Skipped ${task.agent}: its inputs don't exist yet.`,
    });
    return null;
  }
  return (await AGENTS[task.agent](task, ctx)) ?? null;
}
