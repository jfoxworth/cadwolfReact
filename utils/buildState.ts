// Where the AI build is for each system and part of a part tree (PART_TREE_BUILD_PROCESS.md,
// "Status lights"). The build writes it as it goes (BuildRecorder); the tree and the build panel
// read it (getBuildStatus). "Out of date" is never stored: it is worked out here from edit times.
import { db } from "@/utils/db";
import { fetchDescendants } from "@/utils/fetchDescendants";
import { getDesignFor, isDesignDocument } from "@/agents/designDocument";
import type { BuildEvent } from "@/agents/types";

/** A running item or run whose last sign of life is older than this is reported as interrupted
 *  (the tab was closed, the server restarted). */
/** Run statuses that mean the run has not ended ("stopping": a stop was asked for and the run has not yet noticed). */
const ACTIVE_RUN = ["running", "stopping"];
export const HEARTBEAT_STALE_MS = 2 * 60 * 1000;
const BEAT_EVERY_MS = 5_000;

export type Light = "none" | "queued" | "running" | "done" | "stale" | "failed" | "interrupted";

export interface ItemStatus {
  fileId: number;
  light: Light;
  /** Plain words for the tooltip: the step while running, why it is out of date, or the error. */
  detail: string;
  builtAt: string | null;
  lastCost: number;
  designDocumentSlug: string | null;
}

export interface RunStatus {
  runId: string;
  status: "running" | "stopping" | "done" | "stopped" | "failed" | "interrupted";
  /** Started with "run in the background": it can be stopped from any tab. */
  background: boolean;
  startedAt: string;
  finishedAt: string | null;
  cost: number;
  done: number;
  running: number;
  failed: number;
  queued: number;
}

export interface BuildStatus {
  /** True once the tree has any build state, so the lights are worth showing. */
  hasState: boolean;
  items: ItemStatus[];
  run: RunStatus | null;
  /** A run is going on right now (its heartbeat is fresh). */
  active: boolean;
}

export interface TreeShape {
  rootId: number;
  /** Every system (a "Workspace" file) and the root, by id. */
  systems: Map<number, { id: number; name: string; parentId: number | null }>;
  /** Every part: a plain Document that is neither a requirements nor a design document. */
  parts: Map<number, { id: number; name: string; parentId: number | null }>;
  /** The design document of each system, part and the root, by the id it designs. */
  designs: Map<number, { id: number; slug: string; updatedAt: Date | null }>;
  /** Requirements documents by the system they sit directly in. */
  requirements: Map<number, number[]>;
  /** Parts and systems directly beneath each system, in order. */
  children: Map<number, number[]>;
}

function parseData(itemData: string | null): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(itemData || "{}");
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** The systems, parts, design documents and requirements documents of a part tree. */
export async function readTreeShape(partTreeId: number): Promise<TreeShape | null> {
  const root = await db.file.findUnique({ where: { id: partTreeId } });
  if (!root || root.deletedAt || !["PartTree", "Part Tree"].includes(root.fileTypeId)) return null;
  const all = await fetchDescendants(partTreeId);
  const shape: TreeShape = {
    rootId: partTreeId,
    systems: new Map([[partTreeId, { id: partTreeId, name: root.name, parentId: null }]]),
    parts: new Map(),
    designs: new Map(),
    requirements: new Map(),
    children: new Map([[partTreeId, []]]),
  };
  for (const f of all) {
    const data = parseData(f.itemData);
    if (f.fileTypeId === "Workspace") {
      shape.systems.set(f.id, { id: f.id, name: f.name, parentId: f.parentId });
      if (!shape.children.has(f.id)) shape.children.set(f.id, []);
      if (f.parentId !== null) (shape.children.get(f.parentId) ?? shape.children.set(f.parentId, []).get(f.parentId)!).push(f.id);
    } else if (f.fileTypeId === "Document") {
      if (isDesignDocument(f.itemData)) {
        const target = getDesignFor(f.itemData);
        if (target !== null) shape.designs.set(target, { id: f.id, slug: f.slug, updatedAt: f.updatedAt });
      } else if (data.isAnalysis === true) {
        if (f.parentId !== null) shape.requirements.set(f.parentId, [...(shape.requirements.get(f.parentId) ?? []), f.id]);
      } else {
        shape.parts.set(f.id, { id: f.id, name: f.name, parentId: f.parentId });
        if (f.parentId !== null) (shape.children.get(f.parentId) ?? shape.children.set(f.parentId, []).get(f.parentId)!).push(f.id);
      }
    }
  }
  return shape;
}

/** The newest edit among the given documents' blocks (edited, added or removed) and the
 *  documents themselves. */
async function newestEdit(fileIds: number[]): Promise<Date | null> {
  if (fileIds.length === 0) return null;
  const [files, comps] = await Promise.all([
    db.file.aggregate({ where: { id: { in: fileIds } }, _max: { updatedAt: true } }),
    db.component.aggregate({ where: { fileId: { in: fileIds } }, _max: { updatedAt: true, deletedAt: true } }),
  ]);
  const times = [files._max.updatedAt, comps._max.updatedAt, comps._max.deletedAt].filter((t): t is Date => !!t);
  return times.length ? new Date(Math.max(...times.map((t) => t.getTime()))) : null;
}

/** The newest change to anything this item is built from, with a plain-words reason. */
async function newestInput(id: number, shape: TreeShape): Promise<{ at: Date; reason: string } | null> {
  const found: { at: Date; reason: string }[] = [];
  const isSystem = shape.systems.has(id);
  if (isSystem) {
    const at = await newestEdit(shape.requirements.get(id) ?? []);
    if (at) found.push({ at, reason: "its requirements changed" });
    const parentId = shape.systems.get(id)!.parentId;
    const above = parentId === null ? undefined : shape.designs.get(parentId);
    if (above?.updatedAt) found.push({ at: above.updatedAt, reason: "the design above it changed" });
  } else {
    const own = shape.designs.get(id);
    if (own?.updatedAt) found.push({ at: own.updatedAt, reason: "its design document changed" });
  }
  if (found.length === 0) return null;
  return found.reduce((a, b) => (b.at > a.at ? b : a));
}

export async function getBuildStatus(partTreeId: number): Promise<BuildStatus> {
  const shape = await readTreeShape(partTreeId);
  const empty: BuildStatus = { hasState: false, items: [], run: null, active: false };
  if (!shape) return empty;
  const [states, latest] = await Promise.all([
    db.partTreeBuildState.findMany({ where: { partTreeId } }),
    db.partTreeBuildRun.findFirst({ where: { partTreeId }, orderBy: { startedAt: "desc" } }),
  ]);
  const byFile = new Map(states.map((s) => [s.fileId, s]));
  const now = Date.now();
  const fresh = (d: Date | null) => !!d && now - d.getTime() < HEARTBEAT_STALE_MS;
  const runActive = !!latest && ACTIVE_RUN.includes(latest.status) && fresh(latest.heartbeatAt ?? latest.startedAt);

  const items: ItemStatus[] = [];
  for (const id of [...shape.systems.keys(), ...shape.parts.keys()]) {
    const row = byFile.get(id);
    const slug = shape.designs.get(id)?.slug ?? null;
    let light: Light = "none";
    let detail = "";
    if (row) {
      if (row.state === "queued") {
        light = runActive && row.runId === latest?.runId ? "queued" : "none";
        detail = light === "queued" ? "Waiting for the item above it." : "";
      } else if (row.state === "running") {
        if (fresh(row.heartbeatAt)) { light = "running"; detail = row.step; }
        else { light = "interrupted"; detail = "The build stopped before this finished. Build again to continue."; }
      } else if (row.state === "failed") {
        light = "failed"; detail = row.error;
      } else if (row.state === "stopped") {
        light = "interrupted"; detail = "Stopped before it finished.";
      } else if (row.state === "done") {
        light = "done";
        const newest = row.builtAt ? await newestInput(id, shape) : null;
        if (row.builtAt && newest && newest.at.getTime() > row.builtAt.getTime()) {
          light = "stale";
          detail = `Out of date: ${newest.reason} after it was built.`;
        }
      }
    }
    items.push({
      fileId: id, light, detail,
      builtAt: row?.builtAt?.toISOString() ?? null,
      lastCost: row?.lastCost ?? 0,
      designDocumentSlug: slug,
    });
  }

  let run: RunStatus | null = null;
  if (latest) {
    const mine = states.filter((s) => s.runId === latest.runId);
    run = {
      runId: latest.runId,
      status: ACTIVE_RUN.includes(latest.status) && !runActive ? "interrupted" : (latest.status as RunStatus["status"]),
      background: parseData(latest.scope).background === true,
      startedAt: latest.startedAt.toISOString(),
      finishedAt: latest.finishedAt?.toISOString() ?? null,
      cost: latest.cost,
      done: mine.filter((s) => s.state === "done").length,
      running: mine.filter((s) => s.state === "running" && fresh(s.heartbeatAt)).length,
      failed: mine.filter((s) => s.state === "failed").length,
      queued: mine.filter((s) => s.state === "queued").length,
    };
  }
  return { hasState: states.length > 0 || !!latest, items, run, active: runActive };
}

/** The design document that designs `targetId`, or null. */
export async function designDocumentIdFor(targetId: number, partTreeId: number): Promise<number | null> {
  const shape = await readTreeShape(partTreeId);
  return shape?.designs.get(targetId)?.id ?? null;
}

export interface BranchCheck { ok: boolean; error?: string; head?: number }

/** One connected branch: every id is a system or part of this tree, exactly one of them has its
 *  parent outside the set (the head), and every other one sits directly under another member. */
export function checkBranch(shape: TreeShape, ids: number[]): BranchCheck {
  const set = new Set(ids);
  if (set.size === 0) return { ok: false, error: "Choose at least one system or part." };
  const parentOf = (id: number) => shape.systems.get(id)?.parentId ?? shape.parts.get(id)?.parentId ?? null;
  for (const id of set) {
    if (!shape.systems.has(id) && !shape.parts.has(id)) return { ok: false, error: "That item is not a system or part of this part tree." };
  }
  const heads = [...set].filter((id) => {
    const p = parentOf(id);
    return p === null || !set.has(p);
  });
  if (heads.length !== 1) return { ok: false, error: "The chosen systems and parts must be one connected branch." };
  return { ok: true, head: heads[0] };
}

/** True when a part's AI-built document was edited after the build wrote it. */
export async function editedAfterBuild(fileId: number): Promise<boolean> {
  const [file, state] = await Promise.all([
    db.file.findUnique({ where: { id: fileId }, select: { itemData: true } }),
    db.partTreeBuildState.findUnique({ where: { fileId }, select: { builtAt: true } }),
  ]);
  if (!file || parseData(file.itemData).aiBuilt !== true || !state?.builtAt) return false;
  const at = await newestEdit([fileId]);
  return !!at && at.getTime() > state.builtAt.getTime();
}

/** What the last builds of these items cost, in dollars; `unknown` counts items never built. */
export async function estimateCost(fileIds: number[]): Promise<{ dollars: number; unknown: number }> {
  const rows = await db.partTreeBuildState.findMany({ where: { fileId: { in: fileIds } }, select: { fileId: true, lastCost: true } });
  const known = new Map(rows.filter((r) => r.lastCost > 0).map((r) => [r.fileId, r.lastCost]));
  const dollars = [...known.values()].reduce((a, b) => a + b, 0);
  return { dollars, unknown: fileIds.filter((id) => !known.has(id)).length };
}

/** A run that is still alive on this tree and overlaps the chosen items (null ids = the whole
 *  tree). */
export async function conflictingRun(partTreeId: number, itemIds: number[] | null) {
  const runs = await db.partTreeBuildRun.findMany({ where: { partTreeId, status: { in: ACTIVE_RUN } } });
  const cutoff = Date.now() - HEARTBEAT_STALE_MS;
  for (const r of runs) {
    if ((r.heartbeatAt ?? r.startedAt).getTime() < cutoff) continue;
    const theirs = (parseData(r.scope).itemIds as number[] | null | undefined) ?? null;
    if (itemIds === null || theirs === null) return r;
    if (itemIds.some((id) => theirs.includes(id))) return r;
  }
  return null;
}

/** Writes the state of one run as the build goes. Failing to write never fails the build. */
export class BuildRecorder {
  private current: number | null = null;
  private lastBeat = 0;
  private chain: Promise<void> = Promise.resolve();
  constructor(readonly partTreeId: number, readonly userId: number, readonly runId: string) {}

  private async safe(fn: () => Promise<unknown>) {
    try { await fn(); } catch (err) { console.error("[part-tree/build] could not record build state:", err); }
  }

  async startRun(scope: { itemIds: number[] | null; mode: "everything" | "branch" | "missing"; background?: boolean }) {
    await this.safe(() => db.partTreeBuildRun.create({
      data: { runId: this.runId, partTreeId: this.partTreeId, userId: this.userId, scope: JSON.stringify(scope), status: "running", startedAt: new Date(), heartbeatAt: new Date() },
    }));
  }

  /** Remembers which item the next steps belong to and shows it as running. */
  async running(fileId: number, step = "starting") {
    this.current = fileId;
    const now = new Date();
    await this.safe(() => db.partTreeBuildState.upsert({
      where: { fileId },
      create: { fileId, partTreeId: this.partTreeId, state: "running", step, runId: this.runId, startedAt: now, heartbeatAt: now },
      update: { state: "running", step, error: "", runId: this.runId, startedAt: now, finishedAt: null, heartbeatAt: now },
    }));
  }

  async queue(fileId: number) {
    await this.safe(() => db.partTreeBuildState.upsert({
      where: { fileId },
      create: { fileId, partTreeId: this.partTreeId, state: "queued", runId: this.runId },
      update: { state: "queued", step: "", error: "", runId: this.runId },
    }));
  }

  async done(fileId: number, cost: number) {
    await this.chain;
    const now = new Date();
    await this.safe(() => db.partTreeBuildState.upsert({
      where: { fileId },
      create: { fileId, partTreeId: this.partTreeId, state: "done", runId: this.runId, finishedAt: now, builtAt: now, lastCost: cost, heartbeatAt: now },
      update: { state: "done", step: "", error: "", runId: this.runId, finishedAt: now, builtAt: now, lastCost: cost, heartbeatAt: now },
    }));
    if (this.current === fileId) this.current = null;
  }

  async failed(fileId: number, message: string) {
    await this.chain;
    const now = new Date();
    await this.safe(() => db.partTreeBuildState.upsert({
      where: { fileId },
      create: { fileId, partTreeId: this.partTreeId, state: "failed", error: message, runId: this.runId, finishedAt: now, heartbeatAt: now },
      update: { state: "failed", error: message, runId: this.runId, finishedAt: now, heartbeatAt: now },
    }));
    if (this.current === fileId) this.current = null;
  }

  /** Every event passes through here: it updates the step shown for the running item and keeps
   *  the heartbeat fresh. */
  onEvent(event: BuildEvent): Promise<void> {
    // One at a time and in order, so a late step update cannot land after the item is done.
    this.chain = this.chain.then(() => this.handle(event));
    return this.chain;
  }

  private async handle(event: BuildEvent) {
    if (event.type === "agent_start") {
      await this.running(event.fileId);
      return;
    }
    if (this.current === null) return;
    const now = Date.now();
    if (event.type !== "notice" && now - this.lastBeat < BEAT_EVERY_MS) return;
    this.lastBeat = now;
    const at = new Date(now);
    await this.safe(async () => {
      await db.partTreeBuildState.updateMany({
        where: { fileId: this.current! },
        data: { heartbeatAt: at, ...(event.type === "notice" ? { step: event.message.slice(0, 300) } : {}) },
      });
      await db.partTreeBuildRun.updateMany({ where: { runId: this.runId }, data: { heartbeatAt: at } });
    });
  }

  /** What the run has cost so far, shown in the run summary. */
  async progress(cost: number) {
    await this.chain;
    await this.safe(() => db.partTreeBuildRun.updateMany({ where: { runId: this.runId }, data: { cost } }));
  }

  /** The run is over: items still queued go back to "not built", items still running are stopped. */
  async finish(status: "done" | "stopped" | "failed", cost: number) {
    await this.chain;
    const now = new Date();
    await this.safe(async () => {
      await db.partTreeBuildState.deleteMany({ where: { runId: this.runId, state: "queued", builtAt: null } });
      await db.partTreeBuildState.updateMany({ where: { runId: this.runId, state: "queued" }, data: { state: "done", step: "" } });
      await db.partTreeBuildState.updateMany({ where: { runId: this.runId, state: "running" }, data: { state: "stopped", finishedAt: now } });
      await db.partTreeBuildRun.updateMany({ where: { runId: this.runId }, data: { status, finishedAt: now, heartbeatAt: now, cost } });
    });
  }
}

/** Asks the background run on this tree to stop. It stops at its next look (a few seconds), keeps what it built, and is
 *  charged for what it used. Returns how many runs were asked. A run tied to a tab is not touched: closing the tab stops it. */
export async function requestStop(partTreeId: number): Promise<number> {
  const runs = await db.partTreeBuildRun.findMany({ where: { partTreeId, status: "running" } });
  const ids = runs.filter((r) => parseData(r.scope).background === true).map((r) => r.runId);
  if (ids.length === 0) return 0;
  const done = await db.partTreeBuildRun.updateMany({ where: { runId: { in: ids }, status: "running" }, data: { status: "stopping" } });
  return done.count;
}
