// Part tree build: rebuilding one branch, the status lights, the plan (dry run) and the safety
// rules. The agents are replaced by a fake that writes real design documents and part documents
// but never calls a model.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { resetRateLimits } from "@/utils/rateLimit";
import { db } from "@/utils/db";

const fake = vi.hoisted(() => ({
  calls: [] as { agent: string; target: number }[],
  fail: new Set<number>(),
  abortAfter: null as null | { n: number; controller: AbortController },
  cost: 0.1,
  holdUntilStopped: false,
}));

vi.mock("@/agents/runner", async () => {
  const real = await vi.importActual<typeof import("@/agents/runner")>("@/agents/runner");
  const { writeDesignDocument } = await import("@/agents/writeDesignDocument");
  const { writePartDocument } = await import("@/agents/writePartDocument");
  const { getDesignFor, isDesignDocument } = await import("@/agents/designDocument");
  return {
    ...real,
    runTask: async (task: import("@/agents/types").AgentTask, existing: ReadonlySet<number>, ctx: import("@/agents/types").AgentContext) => {
      if (ctx.signal.aborted) return null;
      if (!real.isReady(task, existing)) return null;
      const target = task.targetId ?? ctx.partTreeId;
      fake.calls.push({ agent: task.agent, target });
      ctx.emit({ type: "agent_start", agent: task.agent, fileId: target });
      ctx.emit({ type: "notice", message: `step for ${target}` });
      ctx.usage.cost += fake.cost; ctx.usage.input += 100; ctx.usage.output += 50;
      const entry = ctx.usage.byModel[0];
      if (entry) { entry.input += 100; entry.output += 50; entry.cost += fake.cost; }
      else ctx.usage.byModel.push({ provider: "anthropic", model: "sonnet", modelId: "claude-sonnet-5-5", input: 100, cacheRead: 0, cacheWrite: 0, output: 50, reasoning: 0, cost: fake.cost, rates: [] } as never);
      if (fake.holdUntilStopped) {
        for (let i = 0; i < 400 && !ctx.signal.aborted; i++) await new Promise((r) => setTimeout(r, 25));
        return null;
      }
      if (fake.abortAfter && fake.calls.length >= fake.abortAfter.n) { fake.abortAfter.controller.abort(); return null; }
      if (fake.fail.has(target)) throw new Error("the model refused");
      if (task.agent === "part-agent") {
        await writePartDocument({ fileId: target, blocks: [{ type: "header", text: "Built", level: 1 }], imports: [] });
        return null;
      }
      const doc = await writeDesignDocument({ userId: ctx.userId, parentId: target, designFor: target, name: "Design", blocks: [{ type: "header", text: "Design", level: 1 }] });
      const kids = await db.file.findMany({ where: { parentId: target, deletedAt: null }, orderBy: { order: "asc" } });
      const children: import("@/agents/types").ChildRef[] = [];
      for (const k of kids) {
        if (isDesignDocument(k.itemData) || (JSON.parse(k.itemData || "{}").isAnalysis === true)) continue;
        if (k.fileTypeId === "Workspace") children.push({ kind: "system", fileId: k.id, name: k.name });
        else if (k.fileTypeId === "Document") {
          const d = await writeDesignDocument({ userId: ctx.userId, parentId: target, designFor: k.id, name: `Design of ${k.name}`, blocks: [{ type: "header", text: "Part design", level: 1 }] });
          children.push({ kind: "part", fileId: k.id, name: k.name, designDocumentId: d.fileId });
        }
      }
      void getDesignFor;
      return { designDocumentId: doc.fileId, children };
    },
  };
});

import { POST as build } from "@/app/api/part-tree/build/route";
import { GET as status } from "@/app/api/part-tree/[id]/build-status/route";
import { POST as stop } from "@/app/api/part-tree/[id]/build-stop/route";
import { grantCredits, getBalanceUnits } from "@/utils/aiCredits";
import { makeUser, makeFile, grant, setPerm } from "../helpers/factories";
import { actAs } from "../helpers/session";
import { req, run, ctx } from "../helpers/call";

let ref = 0;
const sleep = (ms = 8) => new Promise((r) => setTimeout(r, ms));

async function world() {
  const owner = await makeUser();
  process.env.ALLOWED_CHAT_USER_ID = String(owner.id);
  await grantCredits({ userId: owner.id, teamId: null, units: BigInt(50_000_000), source: "manual", reference: `c${++ref}` });
  await actAs(owner);
  const tree = await makeFile(owner, { fileTypeId: "PartTree", name: "Truss", parentId: null });
  const A = await makeFile(owner, { fileTypeId: "Workspace", name: "A", parentId: tree.id, order: 0 });
  const B = await makeFile(owner, { fileTypeId: "Workspace", name: "B", parentId: A.id, order: 0 });
  const a1 = await makeFile(owner, { fileTypeId: "Document", name: "a1", parentId: A.id, order: 1 });
  const b1 = await makeFile(owner, { fileTypeId: "Document", name: "b1", parentId: B.id, order: 0 });
  const reqDoc = await makeFile(owner, { fileTypeId: "Document", name: "A requirements", parentId: A.id, order: 2, itemData: JSON.stringify({ isAnalysis: true }) });
  const block = await db.component.create({ data: { fileId: reqDoc.id, componentTypeId: 1, order: 0, itemid: "r1", content: JSON.stringify({ text: "span 5 m" }), isRequirement: true, createdAt: new Date(), updatedAt: new Date() } });
  return { owner, tree, A, B, a1, b1, reqDoc, block };
}
type W = Awaited<ReturnType<typeof world>>;

const go = (w: W, body: Record<string, unknown> = {}, signal?: AbortSignal) => {
  const r = req("/api/part-tree/build", { json: { partTreeId: w.tree.id, prompt: "Build", designOnly: false, ...body } });
  const request = signal ? new NextRequest(r.url, { method: "POST", headers: r.headers, body: JSON.stringify({ partTreeId: w.tree.id, prompt: "Build", designOnly: false, ...body }), signal }) : r;
  return run(() => build(request));
};
const getStatus = async (w: W) => {
  const r = await run(() => status(req(`/api/part-tree/${w.tree.id}/build-status`), ctx({ id: w.tree.id })));
  return r;
};
const light = (r: { body: any }, id: number) => r.body.items.find((i: any) => i.fileId === id)?.light;
const called = () => fake.calls.map((c) => `${c.agent}:${c.target}`);

beforeEach(() => { resetRateLimits(); fake.calls = []; fake.fail = new Set(); fake.abortAfter = null; fake.cost = 0.1; fake.holdUntilStopped = false; process.env.PART_TREE_STOP_CHECK_MS = "50"; });

describe("a first build records where each system and part is", () => {
  it("PT-20 every system and part is built (green), with what each cost, and the run is done", async () => {
    const w = await world();
    expect((await getStatus(w)).body.hasState).toBe(false);
    expect((await go(w)).status).toBe(200);
    const s = await getStatus(w);
    for (const id of [w.tree.id, w.A.id, w.B.id, w.a1.id, w.b1.id]) expect(light(s, id)).toBe("done");
    expect(s.body.items.find((i: any) => i.fileId === w.a1.id).lastCost).toBeCloseTo(0.1);
    expect(s.body.run).toMatchObject({ status: "done", done: 5, failed: 0, running: 0, queued: 0 });
    expect(s.body.run.cost).toBeCloseTo(0.5);
    expect(s.body.active).toBe(false);
  });

  it("PT-21 a part that fails shows red with the reason, and the others still finish", async () => {
    const w = await world();
    fake.fail.add(w.a1.id);
    await go(w);
    const s = await getStatus(w);
    expect(light(s, w.a1.id)).toBe("failed");
    expect(s.body.items.find((i: any) => i.fileId === w.a1.id).detail).toContain("the model refused");
    expect(light(s, w.b1.id)).toBe("done");
    expect(s.body.run.failed).toBe(1);
  });

  it("PT-22 the usage of a run is charged once, to the person who ran it", async () => {
    const w = await world();
    const before = await getBalanceUnits({ userId: w.owner.id, teamId: null });
    await go(w);
    const after = await getBalanceUnits({ userId: w.owner.id, teamId: null });
    expect(Number(before - after)).toBeGreaterThan(0);
    expect(await db.aiUsageLog.count({ where: { userId: w.owner.id } })).toBe(1);
  });
});

describe("rebuilding part of the tree", () => {
  it("PT-23 one chosen part runs one part agent and nothing else", async () => {
    const w = await world(); await go(w); fake.calls = [];
    await sleep();
    expect((await go(w, { scope: { itemIds: [w.a1.id], replaceEdits: true } })).status).toBe(200);
    expect(called()).toEqual([`part-agent:${w.a1.id}`]);
  });

  it("PT-24 a chosen system and what is beneath it run in order; nothing above it is rewritten", async () => {
    const w = await world(); await go(w); fake.calls = [];
    await sleep();
    await go(w, { scope: { itemIds: [w.B.id, w.b1.id], replaceEdits: true } });
    expect(called()).toEqual([`system-coordinator:${w.B.id}`, `part-agent:${w.b1.id}`]);
  });

  it("PT-25 a redesigned system leaves the children it was not told to rebuild amber, and rebuilding them clears it", async () => {
    const w = await world(); await go(w);
    await sleep(); fake.calls = [];
    await go(w, { scope: { itemIds: [w.A.id] } });
    expect(called()).toEqual([`system-coordinator:${w.A.id}`]);
    let s = await getStatus(w);
    expect(light(s, w.A.id)).toBe("done");
    expect(light(s, w.B.id)).toBe("stale");
    expect(light(s, w.a1.id)).toBe("stale");
    expect(s.body.items.find((i: any) => i.fileId === w.a1.id).detail).toMatch(/out of date/i);
    await sleep();
    await go(w, { scope: { itemIds: [w.B.id, w.b1.id], replaceEdits: true } });
    await go(w, { scope: { itemIds: [w.a1.id], replaceEdits: true } });
    s = await getStatus(w);
    expect(light(s, w.B.id)).toBe("done");
    expect(light(s, w.a1.id)).toBe("done");
  });

  it("PT-26 editing a system's requirements turns it amber", async () => {
    const w = await world(); await go(w);
    await sleep();
    await db.component.update({ where: { id: w.block.id }, data: { content: JSON.stringify({ text: "span 6 m" }), updatedAt: new Date() } });
    const s = await getStatus(w);
    expect(light(s, w.A.id)).toBe("stale");
    expect(s.body.items.find((i: any) => i.fileId === w.A.id).detail).toMatch(/requirements changed/);
    expect(light(s, w.tree.id)).toBe("done");
  });

  it("PT-27 \"missing or out of date\" builds nothing when everything is current, and only what changed otherwise", async () => {
    const w = await world(); await go(w); fake.calls = [];
    await sleep();
    await go(w, { scope: { missing: true } });
    expect(called()).toEqual([]);
    await db.component.update({ where: { id: w.block.id }, data: { content: JSON.stringify({ text: "span 6 m" }), updatedAt: new Date() } });
    await sleep();
    await go(w, { scope: { missing: true, replaceEdits: true } });
    expect(called()).not.toContain(`root-coordinator:${w.tree.id}`);
    expect(called()[0]).toBe(`system-coordinator:${w.A.id}`);
    const s = await getStatus(w);
    for (const id of [w.A.id, w.B.id, w.a1.id, w.b1.id]) expect(light(s, id)).toBe("done");
  });

  it("PT-28 a part document the user edited after the build is not replaced unless they say so", async () => {
    const w = await world(); await go(w);
    await sleep();
    const comp = await db.component.findFirstOrThrow({ where: { fileId: w.a1.id, deletedAt: null } });
    await db.component.update({ where: { id: comp.id }, data: { updatedAt: new Date() } });
    fake.calls = [];
    const refused = await go(w, { scope: { itemIds: [w.a1.id] } });
    expect(refused.status).toBe(200);
    expect(called()).toEqual([]);
    expect(refused.body).toContain("edited after the build");
    await go(w, { scope: { itemIds: [w.a1.id], replaceEdits: true } });
    expect(called()).toEqual([`part-agent:${w.a1.id}`]);
  });
});

describe("what may be chosen", () => {
  it("PT-29 two branches that are not connected, or an item that is not in the tree, are refused with 400 and nothing runs", async () => {
    const w = await world();
    const other = await makeFile(w.owner, { fileTypeId: "Workspace", name: "Elsewhere", parentId: null });
    expect((await go(w, { scope: { itemIds: [w.a1.id, w.b1.id] } })).status).toBe(400);
    expect((await go(w, { scope: { itemIds: [other.id] } })).status).toBe(400);
    expect((await go(w, { scope: { itemIds: [] } })).status).toBe(400);
    expect((await go(w, { scope: { itemIds: ["x"] } })).status).toBe(400);
    expect((await go(w, { scope: { itemIds: [w.a1.id], missing: true } })).status).toBe(400);
    expect(fake.calls).toEqual([]);
  });

  it("PT-30 a branch whose top has no design document above it yet is refused in plain words", async () => {
    const w = await world();
    const r = await go(w, { scope: { itemIds: [w.B.id] } });
    expect(r.body).toContain("does not exist yet");
    expect(fake.calls).toEqual([]);
  });

  it("PT-31 someone who cannot edit one of the chosen items is refused", async () => {
    const w = await world();
    await go(w);
    const other = await makeUser();
    process.env.ALLOWED_CHAT_USER_ID = String(other.id);
    await grantCredits({ userId: other.id, teamId: null, units: BigInt(5_000_000), source: "manual", reference: `c${++ref}` });
    await setPerm(w.tree.id, { viewPerm: "everyone", editPerm: "list", adminPerm: "list" });
    await actAs(other);
    expect((await go(w, { scope: { itemIds: [w.a1.id] } })).status).toBe(403);
    await grant(w.tree.id, "user", other.id, "view");
    expect((await go(w, { scope: { itemIds: [w.a1.id] } })).status).toBe(403);
  });
});

describe("the plan before paying (dry run)", () => {
  it("PT-32 lists what would be built and the last recorded cost, calls no model and charges nothing", async () => {
    const w = await world(); await go(w);
    const before = await getBalanceUnits({ userId: w.owner.id, teamId: null });
    fake.calls = [];
    const r = await go(w, { dryRun: true, scope: { itemIds: [w.B.id, w.b1.id] } });
    expect(r.status).toBe(200);
    expect(r.body.items.map((i: any) => i.name)).toEqual(["B", "b1"]);
    expect(r.body.estimate.dollars).toBeCloseTo(0.2);
    expect(r.body.estimate.unknown).toBe(0);
    expect(fake.calls).toEqual([]);
    expect(await getBalanceUnits({ userId: w.owner.id, teamId: null })).toBe(before);
  });

  it("PT-33 items never built count as unknown, and edited documents are listed for confirmation", async () => {
    const w = await world();
    const fresh = await go(w, { dryRun: true });
    expect(fresh.body.estimate).toEqual({ dollars: 0, unknown: 5 });
    await go(w);
    await sleep();
    const comp = await db.component.findFirstOrThrow({ where: { fileId: w.b1.id, deletedAt: null } });
    await db.component.update({ where: { id: comp.id }, data: { updatedAt: new Date() } });
    const r = await go(w, { dryRun: true, scope: { itemIds: [w.B.id, w.b1.id] } });
    expect(r.body.editedAfterBuild).toEqual([{ id: w.b1.id, name: "b1" }]);
  });
});

describe("two runs at once, stopping, and a closed tab", () => {
  it("PT-34 a second run that overlaps one that is alive is refused with 409; a different branch, or a run gone quiet, is not", async () => {
    const w = await world(); await go(w);
    await db.partTreeBuildRun.create({ data: { runId: "live", partTreeId: w.tree.id, userId: w.owner.id, scope: JSON.stringify({ itemIds: [w.B.id, w.b1.id] }), status: "running", startedAt: new Date(), heartbeatAt: new Date() } });
    expect((await go(w, { scope: { itemIds: [w.b1.id] } })).status).toBe(409);
    expect((await go(w)).status).toBe(409);
    expect((await go(w, { scope: { itemIds: [w.a1.id], replaceEdits: true } })).status).toBe(200);
    await db.partTreeBuildRun.update({ where: { runId: "live" }, data: { heartbeatAt: new Date(Date.now() - 10 * 60_000) } });
    expect((await go(w, { scope: { itemIds: [w.b1.id], replaceEdits: true } })).status).toBe(200);
  });

  it("PT-35 a run that stops partway is marked stopped, and what it was doing shows as interrupted", async () => {
    const w = await world();
    const controller = new AbortController();
    fake.abortAfter = { n: 3, controller };
    await go(w, {}, controller.signal);
    const s = await getStatus(w);
    expect(s.body.run.status).toBe("stopped");
    expect(light(s, w.tree.id)).toBe("done");
    expect(light(s, w.A.id)).toBe("done");
    expect(light(s, w.B.id)).toBe("interrupted");
    expect(light(s, w.a1.id)).toBe("none");
    expect(light(s, w.b1.id)).toBe("none");
  });

  it("PT-36 a run whose tab closed (no sign of life for two minutes) is reported interrupted, and a fresh one is running", async () => {
    const w = await world();
    const now = Date.now();
    await db.partTreeBuildRun.create({ data: { runId: "r1", partTreeId: w.tree.id, userId: w.owner.id, status: "running", startedAt: new Date(now - 600_000), heartbeatAt: new Date(now - 300_000) } });
    await db.partTreeBuildState.create({ data: { fileId: w.A.id, partTreeId: w.tree.id, state: "running", step: "interfaces pass", runId: "r1", heartbeatAt: new Date(now - 300_000) } });
    let s = await getStatus(w);
    expect(s.body.run.status).toBe("interrupted");
    expect(s.body.active).toBe(false);
    expect(light(s, w.A.id)).toBe("interrupted");
    await db.partTreeBuildRun.update({ where: { runId: "r1" }, data: { heartbeatAt: new Date() } });
    await db.partTreeBuildState.update({ where: { fileId: w.A.id }, data: { heartbeatAt: new Date() } });
    s = await getStatus(w);
    expect(s.body.active).toBe(true);
    expect(light(s, w.A.id)).toBe("running");
    expect(s.body.items.find((i: any) => i.fileId === w.A.id).detail).toBe("interfaces pass");
  });
});

describe("who may read the lights", () => {
  it("PT-37 anyone who can view the tree can read them; a stranger cannot; a file that is not a part tree is 404", async () => {
    const w = await world(); await go(w);
    const stranger = await makeUser();
    await setPerm(w.tree.id, { viewPerm: "list", editPerm: "list", adminPerm: "list" });
    await actAs(stranger);
    expect((await getStatus(w)).status).toBe(404);
    await grant(w.tree.id, "user", stranger.id, "view");
    expect((await getStatus(w)).status).toBe(200);
    const r = await run(() => status(req(`/api/part-tree/${w.A.id}/build-status`), ctx({ id: w.A.id })));
    expect(r.status).toBe(404);
    expect((await run(() => status(req(`/api/part-tree/abc/build-status`), ctx({ id: "abc" })))).status).toBe(400);
  });
});

describe("running in the background", () => {
  const waitFor = async (check: () => Promise<boolean>, ms = 8000) => {
    for (let t = 0; t < ms; t += 25) { if (await check()) return true; await sleep(25); }
    return false;
  };
  const doStop = (w: W) => run(() => stop(req(`/api/part-tree/${w.tree.id}/build-stop`, { method: "POST" }), ctx({ id: w.tree.id })));

  it("PT-38 a background run answers at once with a run id, goes on without the request, builds everything and charges once", async () => {
    const w = await world();
    const before = await getBalanceUnits({ userId: w.owner.id, teamId: null });
    const started = await go(w, { background: true });
    expect(started.status).toBe(202);
    expect(started.body).toMatchObject({ background: true });
    expect(typeof started.body.runId).toBe("string");
    expect(await waitFor(async () => (await getStatus(w)).body.run?.status === "done")).toBe(true);
    const s = await getStatus(w);
    for (const id of [w.tree.id, w.A.id, w.B.id, w.a1.id, w.b1.id]) expect(light(s, id)).toBe("done");
    expect(s.body.run).toMatchObject({ runId: started.body.runId, background: true, done: 5 });
    expect(await waitFor(async () => (await db.aiUsageLog.count({ where: { userId: w.owner.id } })) === 1)).toBe(true);
    expect(Number(before - (await getBalanceUnits({ userId: w.owner.id, teamId: null })))).toBeGreaterThan(0);
  });

  it("PT-39 the stop route stops a background run within moments: it is marked stopped, keeps what it built and is charged", async () => {
    const w = await world();
    fake.holdUntilStopped = true;
    expect((await go(w, { background: true })).status).toBe(202);
    expect(await waitFor(async () => (await getStatus(w)).body.run?.status === "running" && fake.calls.length > 0)).toBe(true);
    expect((await go(w, { background: true })).status).toBe(409);   // another run on the same tree is refused while it goes
    const asked = await doStop(w);
    expect(asked.body).toEqual({ stopping: 1 });
    expect(["stopping", "stopped"]).toContain((await getStatus(w)).body.run.status);
    expect(await waitFor(async () => (await getStatus(w)).body.run?.status === "stopped")).toBe(true);
    expect(await waitFor(async () => (await db.aiUsageLog.count({ where: { userId: w.owner.id } })) === 1)).toBe(true);
    expect((await doStop(w)).body).toEqual({ stopping: 0 });   // nothing left to stop
  });

  it("PT-40b a build tied to a tab is not touched by the stop route; a stranger or a viewer cannot stop one", async () => {
    const w = await world();
    await db.partTreeBuildRun.create({ data: { runId: "tab", partTreeId: w.tree.id, userId: w.owner.id, scope: JSON.stringify({ itemIds: null }), status: "running", startedAt: new Date(), heartbeatAt: new Date() } });
    expect((await doStop(w)).body).toEqual({ stopping: 0 });
    expect((await db.partTreeBuildRun.findUniqueOrThrow({ where: { runId: "tab" } })).status).toBe("running");
    await db.partTreeBuildRun.create({ data: { runId: "bg", partTreeId: w.tree.id, userId: w.owner.id, scope: JSON.stringify({ itemIds: null, background: true }), status: "running", startedAt: new Date(), heartbeatAt: new Date() } });
    const stranger = await makeUser();
    const viewer = await makeUser();
    await setPerm(w.tree.id, { viewPerm: "list" }); await grant(w.tree.id, "user", viewer.id, "view");
    for (const who of [stranger, viewer]) {
      await actAs(who);
      expect((await doStop(w)).status).toBe(403);
    }
    expect((await db.partTreeBuildRun.findUniqueOrThrow({ where: { runId: "bg" } })).status).toBe("running");
    await actAs(w.owner);
    expect((await run(() => stop(req("/x", { method: "POST" }), ctx({ id: "abc" })))).status).toBe(400);
    expect((await doStop(w)).body).toEqual({ stopping: 1 });
  });
});
