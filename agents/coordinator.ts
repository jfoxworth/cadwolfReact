// What the main coordinator and every system coordinator share: five focused passes over the same
// material (structure, requirements, interfaces, details, orientation), then the writing of that
// location's design document, the creation of its children, and a design document for each child
// that is a part. rootCoordinator.ts and systemCoordinator.ts differ only in what they read. The
// order of the passes is the graph in graphs/coordinator.ts; their checks are in designPasses.ts.
// This file holds what a coordinator is given and the writing of what it decided.
import { readFileSync } from "fs";
import { join } from "path";
import { createTreeItem } from "./createTreeItem";
import { designBlocks, type DesignChild, type DesignData, type DesignInterface, type DesignNote, type DesignRequirement } from "./designDocumentFormat";
import type { PassName, RequirementInput } from "./designPasses";
import { writeDesignDocument } from "./writeDesignDocument";
import type { AgentContext, AgentKind, AgentResult, ChildRef } from "./types";

/** What a system was handed by the design above it. */
export interface DesignAbove {
  orientation: string;
  count: number;
  siblings: string[];
  interfaces: DesignInterface | null;
  given: DesignNote[];
  intent: DesignNote[];
}

export interface CoordinatorRun {
  agent: Extract<AgentKind, "root-coordinator" | "system-coordinator">;
  kind: "root" | "system";
  /** The part tree or system this coordinator works for. Its design document lives inside it. */
  scopeId: number;
  scopeName: string;
  /** Names from the part tree down to this scope, inclusive. */
  path: string[];
  /** Everything the passes read: the build request, the documents, the design above, the
   *  structure as it exists. The requirements to assign are added to it. */
  context: string;
  /** Every requirement the passes may cite: the ones handed down plus the ones in this
   *  location's own requirements documents. */
  requirements: RequirementInput[];
  /** Null for the root, which has nothing above it. */
  above: DesignAbove | null;
}

const lc = (s: string) => s.trim().toLowerCase();

export function loadPrompt(pass: PassName): string {
  const dir = join(process.cwd(), "prompts", "agents");
  return `${readFileSync(join(dir, "coordinator.md"), "utf-8")}\n\n${readFileSync(join(dir, "passes", `${pass}.md`), "utf-8")}`;
}

export function decided(sections: [string, unknown][]): string {
  return sections.map(([title, value]) => `## ${title}\n${JSON.stringify(value, null, 2)}`).join("\n\n");
}

export function requirementList(requirements: RequirementInput[]): string {
  if (requirements.length === 0) return "(none)";
  return requirements
    .map((r) => `- [requirement ${r.id}] ${r.text.replace(/\s*\n\s*/g, " ")}${r.source ? ` (from "${r.source}")` : ""}`)
    .join("\n");
}

/** What the five passes settled. */
export interface Decisions {
  children: DesignChild[];
  assigned: DesignRequirement[];
  interfaces: DesignInterface[];
  given: DesignNote[];
  intent: DesignNote[];
  questions: string[];
  orientation: string;
}

/** Writes this location's design document, creates its children and writes each part's design
 *  document. */
export async function writeDesigns(run: CoordinatorRun, decisions: Decisions, ctx: AgentContext): Promise<AgentResult> {
  const scope = run.scopeName;
  const { children, assigned, interfaces, given, intent, questions } = decisions;

  // Own interface, given parameters and design intent were handed down from above; they are
  // carried into this document so it can be read on its own.
  const self = (n: { node: string }) => ({ ...n, node: scope });
  const data: DesignData = {
    name: scope,
    kind: run.kind,
    path: run.path,
    count: run.above?.count ?? 1,
    siblings: run.above?.siblings ?? [],
    children,
    orientation: decisions.orientation,
    requirements: assigned,
    interfaces: [...(run.above?.interfaces ? [self(run.above.interfaces)] : []), ...interfaces] as DesignInterface[],
    given: [...(run.above?.given ?? []).map(self), ...given] as DesignNote[],
    intent: [...(run.above?.intent ?? []).map(self), ...intent] as DesignNote[],
    openQuestions: questions,
  };

  const name = `Design: ${scope}`;
  const written = await writeDesignDocument({
    userId: ctx.userId, parentId: run.scopeId, designFor: run.scopeId, name, blocks: designBlocks(data),
  });
  ctx.emit({ type: "design_document", agent: run.agent, fileId: written.fileId, slug: written.slug, name, replaced: written.replaced });

  // The systems and parts directly beneath. Existing ones are kept as they are, with their own
  // kind. A part gets its design document now, next to it; a system's is written by that
  // system's own coordinator, which reads this document.
  const refs: ChildRef[] = [];
  for (const child of children) {
    const item = await createTreeItem({
      userId: ctx.userId, parentId: run.scopeId, kind: child.kind, name: child.name,
    });
    if (item.kind !== child.kind) {
      ctx.emit({ type: "notice", message: `${scope}: "${child.name}" already exists as a ${item.kind}; kept as a ${item.kind}.` });
    }
    ctx.emit({ type: "item", kind: item.kind, name: child.name, fileId: item.fileId, created: item.created });

    if (item.kind === "system") {
      refs.push({ kind: "system", fileId: item.fileId, name: child.name });
      continue;
    }
    const partData: DesignData = {
      name: child.name,
      kind: "part",
      path: [...run.path, child.name],
      count: child.count,
      siblings: children.filter((c) => c !== child).map((c) => c.name),
      children: [],
      orientation: child.orientation,
      requirements: assigned.filter(
        (r) => r.scope === "all" || (r.scope === "children" && r.children.some((n) => lc(n) === lc(child.name))),
      ),
      interfaces: interfaces.filter((i) => lc(i.node) === lc(child.name)),
      given: given.filter((n) => lc(n.node) === lc(child.name)),
      intent: intent.filter((n) => lc(n.node) === lc(child.name)),
      openQuestions: [],
    };
    const partName = `Design: ${child.name}`;
    const partDoc = await writeDesignDocument({
      userId: ctx.userId, parentId: run.scopeId, designFor: item.fileId, name: partName, blocks: designBlocks(partData),
    });
    ctx.emit({ type: "design_document", agent: run.agent, fileId: partDoc.fileId, slug: partDoc.slug, name: partName, replaced: partDoc.replaced });
    refs.push({ kind: "part", fileId: item.fileId, name: child.name, designDocumentId: partDoc.fileId });
  }

  return { designDocumentId: written.fileId, children: refs };
}
