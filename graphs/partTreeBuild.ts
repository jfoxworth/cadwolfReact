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
import { checkBranch, editedAfterBuild, getBuildStatus, readTreeShape, type TreeShape } from "@/utils/buildState";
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

/** Whether this run covers the item: a scoped run covers one branch, a whole-tree run covers all. */
function inScope(ctx: AgentContext, fileId: number): boolean {
  const ids = ctx.scope?.itemIds;
  return !ids || ids.includes(fileId);
}

/** What a coordinator created or found, as work to do, in the order it listed them (so nothing
 *  comes before what it needs). Children outside the run's scope are left alone. */
async function beneath(parent: AgentResult, depth: number, ctx: AgentContext): Promise<Item[]> {
  const children = parent.children.filter((c) => inScope(ctx, c.fileId));
  if (children.length === 0) return [];
  if (depth > MAX_SYSTEM_DEPTH) {
    ctx.emit({ type: "notice", message: `Stopped at ${MAX_SYSTEM_DEPTH} levels of systems; the ones below were not designed.` });
    return [];
  }
  // A run for "what is missing" leaves built, current items as they are (green) instead of queueing them.
  const current = ctx.scope?.onlyMissing
    ? new Set((await getBuildStatus(ctx.partTreeId)).items.filter((i) => i.light === "done").map((i) => i.fileId))
    : new Set<number>();
  for (const c of children) {
    if ((c.kind === "system" || !ctx.designOnly) && !current.has(c.fileId)) await ctx.recorder?.queue(c.fileId);
  }
  return children.map((child) => ({ child, parentDocumentId: parent.designDocumentId, depth }));
}

/** The systems and parts that already exist beneath a system, as work to do. */
function existingBeneath(shape: TreeShape, systemId: number): ChildRef[] {
  return (shape.children.get(systemId) ?? []).flatMap((id): ChildRef[] => {
    const system = shape.systems.get(id);
    if (system) return [{ kind: "system", fileId: id, name: system.name }];
    const part = shape.parts.get(id);
    return part ? [{ kind: "part", fileId: id, name: part.name, designDocumentId: shape.designs.get(id)?.id }] : [];
  });
}

/** Starts the run: the main coordinator for a whole-tree run; for a chosen branch, its first
 *  system or part, working from the design document that already exists above it. */
async function root(state: State, config: AgentConfig) {
  const ctx = agentContext(config, state);
  // The build route checks this before it starts the graph; a run from Studio has not.
  if (!(config.context as { agent?: unknown } | undefined)?.agent && !(await checkPermission(ctx.partTreeId, ctx.userId, "edit"))) {
    throw new Error("That user may not edit that part tree.");
  }
  ctx.emit({ type: "start", partTreeId: ctx.partTreeId });
  const shape = await readTreeShape(ctx.partTreeId);
  if (!shape) throw new Error("That id isn't a part tree.");

  // A chosen branch that does not start at the top.
  const ids = ctx.scope?.itemIds ?? null;
  if (ids) {
    const branch = checkBranch(shape, ids);
    if (!branch.ok) throw new Error(branch.error);
    const head = branch.head!;
    if (head !== ctx.partTreeId) {
      const parentId = shape.systems.get(head)?.parentId ?? shape.parts.get(head)?.parentId ?? null;
      const above = parentId === null ? undefined : shape.designs.get(parentId);
      const system = shape.systems.get(head);
      const part = shape.parts.get(head);
      if (system) {
        if (!above) throw new Error(`The design document above "${system.name}" does not exist yet. Build the system above it first.`);
        await ctx.recorder?.queue(head);
        return { queue: [{ child: { kind: "system", fileId: head, name: system.name }, parentDocumentId: above.id, depth: 1 }], existing: [above.id], cost: 0 };
      }
      const own = shape.designs.get(head);
      if (!own) throw new Error(`"${part?.name}" has no design document yet. Build the system above it first.`);
      await ctx.recorder?.queue(head);
      return { queue: [{ child: { kind: "part", fileId: head, name: part!.name, designDocumentId: own.id }, parentDocumentId: above?.id ?? own.id, depth: 1 }], existing: above ? [above.id, own.id] : [own.id], cost: 0 };
    }
  }

  const before = ctx.usage.cost;
  // "What is missing": a current main design document is not written again.
  const rootDesign = shape.designs.get(ctx.partTreeId);
  if (ctx.scope?.onlyMissing && rootDesign && (await isCurrent(ctx, ctx.partTreeId))) {
    ctx.emit({ type: "notice", message: "The main design document is up to date; it was not rewritten." });
    const queue = await beneath({ designDocumentId: rootDesign.id, children: existingBeneath(shape, ctx.partTreeId) }, 1, ctx);
    return { queue, existing: [rootDesign.id], cost: 0 };
  }
  let result: AgentResult | null;
  try {
    result = await runTask(
      { agent: "root-coordinator", designDocumentId: ctx.partTreeId, dependsOn: [] },
      new Set<number>(),
      ctx,
    );
  } catch (err) {
    if (!ctx.signal.aborted) await ctx.recorder?.failed(ctx.partTreeId, err instanceof Error ? err.message : String(err));
    throw err;
  }
  const cost = ctx.usage.cost - before;
  if (!result) return { queue: [], existing: [], cost };
  await ctx.recorder?.done(ctx.partTreeId, cost);
  return { queue: await beneath(result, 1, ctx), existing: [result.designDocumentId], cost };
}

/** Whether an item is built and nothing it is built from has changed since. */
async function isCurrent(ctx: AgentContext, fileId: number): Promise<boolean> {
  const status = await getBuildStatus(ctx.partTreeId);
  return status.items.find((i) => i.fileId === fileId)?.light === "done";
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
      const shape = ctx.scope?.onlyMissing ? await readTreeShape(ctx.partTreeId) : null;
      const ownDesign = shape?.designs.get(child.fileId);
      if (shape && ownDesign && (await isCurrent(ctx, child.fileId))) {
        // Built and nothing it is built from changed: do not pay for it again, but look beneath it.
        existing.add(ownDesign.id);
        queue = [...(await beneath({ designDocumentId: ownDesign.id, children: existingBeneath(shape, child.fileId) }, depth + 1, ctx)), ...rest];
      } else {
        const result = await runTask(
          { agent: "system-coordinator", designDocumentId: parentDocumentId, targetId: child.fileId, dependsOn: [parentDocumentId] },
          existing,
          ctx,
        );
        if (result) {
          existing.add(result.designDocumentId);
          await ctx.recorder?.done(child.fileId, ctx.usage.cost - before);
          queue = [...(await beneath(result, depth + 1, ctx)), ...rest];
        }
      }
    } else if (child.designDocumentId !== undefined && !ctx.designOnly) {
      existing.add(child.designDocumentId);
      if (ctx.scope?.onlyMissing && (await isCurrent(ctx, child.fileId))) {
        // Already built and current.
      } else if (!ctx.scope?.replaceEdits && (await editedAfterBuild(child.fileId))) {
        ctx.emit({ type: "notice", message: `${child.name}: not rebuilt. Its document was edited after the build; choose "Replace my edits" to rebuild it.` });
      } else {
        await runTask(
          { agent: "part-agent", designDocumentId: child.designDocumentId, targetId: child.fileId, dependsOn: [child.designDocumentId] },
          existing,
          ctx,
        );
        await ctx.recorder?.done(child.fileId, ctx.usage.cost - before);
      }
    }
  } catch (err) {
    if (ctx.signal.aborted) return { queue: [], cost: ctx.usage.cost - before };
    const message = err instanceof Error ? err.message : String(err);
    ctx.emit({ type: "error", message: `${child.name}: ${message}` });
    await ctx.recorder?.failed(child.fileId, message);
  }
  await ctx.recorder?.progress(ctx.usage.cost);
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
