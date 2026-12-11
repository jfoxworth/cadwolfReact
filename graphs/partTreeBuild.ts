// A whole part tree build as a graph:
//
//   root -> next (a system coordinator or a part agent) -> next ... -> finish
//
// Plain code, not a model, starts each agent: an agent runs only once the files its document lists
// as inputs already exist (PART_TREE_BUILD_PROCESS.md, "Order"). No coordinator holds the state of
// the whole build — the documents do.
import { END, ReducedValue, START, StateGraph, StateSchema } from "@langchain/langgraph";
import type { RunnableConfig } from "@langchain/core/runnables";
import { z } from "zod";
import { runTask } from "@/agents/runner";
import type { AgentContext, AgentResult, ChildRef } from "@/agents/types";
import { checkPermission } from "@/utils/checkPermission";
import { AgentRunContext, agentContext, type AgentConfig } from "./agentShared";

/** A guard against a runaway build, not a design limit: systems nested deeper than this are
 *  left for the user to build from there. */
const MAX_SYSTEM_DEPTH = 8;

interface Item {
  child: ChildRef;
  parentDocumentId: number;
  depth: number;
}

const BuildState = new StateSchema({
  partTreeId: z.number().optional(),
  prompt: z.string().optional(),
  /** Write the design documents and create the structure, but don't build the parts. */
  designOnly: z.boolean().optional(),
  /** What is left to do, in order. */
  queue: z.array(z.any()).default(() => []),
  /** Files that exist, which later agents depend on. */
  existing: z.array(z.number()).default(() => []),
  /** Estimated dollars, shown in Studio and LangSmith. Added up step by step, because a run from
   *  Studio gets a new usage tally at each step. */
  cost: new ReducedValue(z.number().default(0), { reducer: (a: number, b: number) => a + b }),
});

type State = typeof BuildState.State;

/** What a coordinator created or found, as work to do, in the order it listed them (so nothing
 *  comes before what it needs). */
function beneath(parent: AgentResult, depth: number, ctx: AgentContext): Item[] {
  if (parent.children.length === 0) return [];
  if (depth > MAX_SYSTEM_DEPTH) {
    ctx.emit({ type: "notice", message: `Stopped at ${MAX_SYSTEM_DEPTH} levels of systems; the ones below were not designed.` });
    return [];
  }
  return parent.children.map((child) => ({ child, parentDocumentId: parent.designDocumentId, depth }));
}

async function root(state: State, config: AgentConfig) {
  const ctx = agentContext(config, state);
  // The build route checks this before it starts the graph; a run from Studio has not.
  if (!(config.context as { agent?: unknown } | undefined)?.agent && !(await checkPermission(ctx.partTreeId, ctx.userId, "edit"))) {
    throw new Error("That user may not edit that part tree.");
  }
  ctx.emit({ type: "start", partTreeId: ctx.partTreeId });
  const before = ctx.usage.cost;
  const result = await runTask(
    { agent: "root-coordinator", designDocumentId: ctx.partTreeId, dependsOn: [] },
    new Set<number>(),
    ctx,
  );
  const cost = ctx.usage.cost - before;
  if (!result) return { queue: [], existing: [], cost };
  return { queue: beneath(result, 1, ctx), existing: [result.designDocumentId], cost };
}

/** One system or part. A system's own subtree is finished before its siblings. A failure in one
 *  item is reported and does not stop the others. */
async function next(state: State, config: AgentConfig) {
  const ctx = agentContext(config, state);
  const [{ child, parentDocumentId, depth }, ...rest] = state.queue as Item[];
  const existing = new Set(state.existing);
  let queue = rest;
  const before = ctx.usage.cost;
  try {
    if (child.kind === "system") {
      const result = await runTask(
        { agent: "system-coordinator", designDocumentId: parentDocumentId, targetId: child.fileId, dependsOn: [parentDocumentId] },
        existing,
        ctx,
      );
      if (result) {
        existing.add(result.designDocumentId);
        queue = [...beneath(result, depth + 1, ctx), ...rest];
      }
    } else if (child.designDocumentId !== undefined && !ctx.designOnly) {
      existing.add(child.designDocumentId);
      await runTask(
        { agent: "part-agent", designDocumentId: child.designDocumentId, targetId: child.fileId, dependsOn: [child.designDocumentId] },
        existing,
        ctx,
      );
    }
  } catch (err) {
    if (ctx.signal.aborted) return { queue: [], cost: ctx.usage.cost - before };
    ctx.emit({ type: "error", message: `${child.name}: ${err instanceof Error ? err.message : String(err)}` });
  }
  return { queue, existing: [...existing], cost: ctx.usage.cost - before };
}

function finish(state: State, config: AgentConfig) {
  const ctx = agentContext(config, state);
  if (ctx.designOnly) ctx.emit({ type: "notice", message: "Design only: the part documents were not built." });
  return {};
}

function more(state: State, config: AgentConfig) {
  return state.queue.length > 0 && !agentContext(config, state).signal.aborted ? "next" : "finish";
}

export const partTreeBuildGraph = new StateGraph(BuildState, AgentRunContext)
  .addNode("root", root)
  .addNode("next", next)
  .addNode("finish", finish)
  .addEdge(START, "root")
  .addConditionalEdges("root", more, ["next", "finish"])
  .addConditionalEdges("next", more, ["next", "finish"])
  .addEdge("finish", END)
  .compile()
  // One step per system or part.
  .withConfig({ recursionLimit: 10_000 });

/** Starts a build: the main coordinator, working from the part tree's root, then everything
 *  beneath it. With designOnly, the part agents are not started. */
export async function runBuild(ctx: AgentContext, run: RunnableConfig = {}): Promise<void> {
  await partTreeBuildGraph.invoke(
    { partTreeId: ctx.partTreeId, prompt: ctx.prompt, designOnly: ctx.designOnly },
    // The build is not stopped through the graph: the agents watch ctx.signal, as each model call does.
    { ...run, context: { agent: ctx } as never },
  );
}
