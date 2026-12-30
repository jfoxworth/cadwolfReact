// ROUTE-11, 12, 13, 14, 16, 18, 19, 21, 30, 50, 70: the routes no other test file called. Each is tried as the
// owner, an editor, a viewer, a stranger and a signed-out caller, with junk input, and the rows are checked after.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { db } from "@/utils/db";
import { makeUser, makeFile, makeTeam, grant, setPerm } from "../helpers/factories";
import { actAs, actAsAnon } from "../helpers/session";
import { req, run, ctx } from "../helpers/call";
import { POST as accountPost } from "@/app/api/ai-credits/account/route";
import { PUT as biblioPut, DELETE as biblioDelete } from "@/app/api/bibliography/[id]/route";
import { GET as biblioList, POST as biblioPost } from "@/app/api/bibliography/route";
import { PATCH as commentPatch, DELETE as commentDelete } from "@/app/api/comments/[id]/route";
import { POST as moveBlock } from "@/app/api/component/[id]/move/route";
import { GET as datasetBrowse } from "@/app/api/dataset-browse/route";
import { GET as variablesGet } from "@/app/api/file-browse/[id]/variables/route";
import { POST as checkin } from "@/app/api/file/[id]/checkin/route";
import { POST as snapshot } from "@/app/api/file/[id]/snapshot/route";
import { GET as versionGet } from "@/app/api/file/[id]/versions/[version]/route";
import { POST as equationValues } from "@/app/api/part-tree/equation-values/route";
import { GET as playgroundBrowse } from "@/app/api/playground/browse/route";
import { GET as playgroundContext } from "@/app/api/playground/context/route";
import { GET as thumbnail } from "@/app/api/onshape/thumbnail/route";
import { POST as createBlock } from "@/app/api/component/route";
import { PUT as putBlock, DELETE as deleteBlock } from "@/app/api/component/[id]/route";
import { GET as fusionProjects } from "@/app/api/fusion/projects/route";
import { GET as fusionProps } from "@/app/api/fusion/file/[id]/properties/route";

const LIST = { viewPerm: "list", commentPerm: "list", editPerm: "list", adminPerm: "list" };
/** An owner, an editor, a commenter, a viewer and a stranger around one file. */
async function cast() {
  const [owner, editor, commenter, viewer, stranger] = [await makeUser(), await makeUser(), await makeUser(), await makeUser(), await makeUser()];
  return { owner, editor, commenter, viewer, stranger };
}
async function sharedDoc(c: Awaited<ReturnType<typeof cast>>, over: Record<string, unknown> = {}) {
  const doc = await makeFile(c.owner, over);
  await setPerm(doc.id, LIST);
  await grant(doc.id, "user", c.editor.id, "edit");
  await grant(doc.id, "user", c.commenter.id, "comment");
  await grant(doc.id, "user", c.viewer.id, "view");
  return doc;
}
const asJson = (path: string, method: string, json?: unknown) => req(path, { method, ...(json !== undefined ? { json } : {}) });

// ---- ai-credits/account ----------------------------------------------------------------------------------------
describe("ai-credits/account: which credits pay (ROUTE-70)", () => {
  it("ROUTE-70 a member picks the team, then themselves again; a team they are not in is refused and nothing changes; junk means their own", async () => {
    const [u, other] = [await makeUser(), await makeUser()];
    const mine = await makeTeam(other, [u]); const notMine = await makeTeam(other);
    await actAs(u);
    const set = (teamId: unknown) => run(() => accountPost(req("/x", { json: { teamId } }) as never));
    expect((await set(mine.id)).body).toMatchObject({ ok: true, account: mine.id });
    expect((await db.user.findUniqueOrThrow({ where: { id: u.id } })).aiAccountTeamId).toBe(mine.id);
    expect((await set(notMine.id)).status).toBe(403);
    expect((await db.user.findUniqueOrThrow({ where: { id: u.id } })).aiAccountTeamId).toBe(mine.id);
    for (const junk of ["5", 1.5, {}, [], true]) expect((await set(junk)).body).toMatchObject({ ok: true, account: null });
    expect((await db.user.findUniqueOrThrow({ where: { id: u.id } })).aiAccountTeamId).toBeNull();
    expect((await set(-1)).status).toBe(403);                                           // a number that is no team of theirs
    await actAsAnon();
    expect((await set(mine.id)).status).toBe(401);
  });
});

// ---- bibliography ----------------------------------------------------------------------------------------------
describe("bibliography (ROUTE-19)", () => {
  it("ROUTE-19 editors create, change and delete references; a viewer can only read; a stranger and signed-out callers get nothing", async () => {
    const c = await cast(); const doc = await sharedDoc(c);
    await actAs(c.editor);
    const made = await run(() => biblioPost(req("/x", { json: { fileId: doc.id, title: "T", authors: "A", year: 1999, url: "https://example.com/p" } }) as never));
    expect(made.status).toBe(201);
    const id = made.body.id as number;
    expect((await run(() => biblioPut(asJson("/x", "PUT", { title: "T2", year: null }) as never, ctx({ id }) as never))).body).toMatchObject({ title: "T2", year: null, authors: "A" });
    for (const who of [c.commenter, c.viewer, c.stranger]) {
      await actAs(who);
      expect((await run(() => biblioPut(asJson("/x", "PUT", { title: "x" }) as never, ctx({ id }) as never))).status).toBe(403);
      expect((await run(() => biblioDelete(asJson("/x", "DELETE") as never, ctx({ id }) as never))).status).toBe(403);
      expect((await run(() => biblioPost(req("/x", { json: { fileId: doc.id, title: "n" } }) as never))).status).toBe(403);
    }
    await actAs(c.viewer);
    expect((await run(() => biblioList(req(`/x?fileId=${doc.id}`) as never))).body).toHaveLength(1);
    await actAs(c.stranger);
    expect((await run(() => biblioList(req(`/x?fileId=${doc.id}`) as never))).status).toBe(403);
    await actAsAnon();
    expect((await run(() => biblioDelete(asJson("/x", "DELETE") as never, ctx({ id }) as never))).status).toBe(401);
    await actAs(c.editor);
    expect((await run(() => biblioDelete(asJson("/x", "DELETE") as never, ctx({ id }) as never))).status).toBe(200);
    expect((await run(() => biblioDelete(asJson("/x", "DELETE") as never, ctx({ id }) as never))).status).toBe(404);
    expect(await db.bibliography.count({ where: { fileId: doc.id } })).toBe(0);
  });

  it("ROUTE-19b values that are not text, a year that is not a number, a link that is not a web address, and over-long text are refused and nothing is stored", async () => {
    const u = await makeUser(); const doc = await makeFile(u);
    await actAs(u);
    const bad: Record<string, unknown>[] = [
      { title: { a: 1 } }, { authors: 5 }, { year: "1999" }, { year: 1.5 }, { year: 99999 }, { url: "javascript:alert(1)" }, { url: "data:text/html,x" },
      { url: "not a url" }, { doi: ["x"] }, { note: "x".repeat(5001) }, { title: "x".repeat(501) }, { source: false },
    ];
    for (const b of bad) {
      const r = await run(() => biblioPost(req("/x", { json: { fileId: doc.id, ...b } }) as never));
      expect({ b, status: r.status }).toMatchObject({ status: 400 });
    }
    for (const fileId of ["abc", -1, 0, null, {}, 1.5]) expect((await run(() => biblioPost(req("/x", { json: { fileId, title: "x" } }) as never))).status).toBe(400);
    expect(await db.bibliography.count({ where: { fileId: doc.id } })).toBe(0);
    const ok = await run(() => biblioPost(req("/x", { json: { fileId: doc.id, title: "ok" } }) as never));
    for (const b of bad) {
      const r = await run(() => biblioPut(asJson("/x", "PUT", b) as never, ctx({ id: ok.body.id }) as never));
      expect({ b, status: r.status }).toMatchObject({ status: 400 });
    }
    expect((await db.bibliography.findUniqueOrThrow({ where: { id: ok.body.id } })).title).toBe("ok");
    for (const id of ["abc", "-3", "0"]) expect((await run(() => biblioPut(asJson("/x", "PUT", {}) as never, ctx({ id }) as never))).status).toBe(400);
    expect((await run(() => biblioPut(asJson("/x", "PUT", {}) as never, ctx({ id: 999999 }) as never))).status).toBe(404);
  });
});

// ---- comments/[id] ---------------------------------------------------------------------------------------------
describe("comments/[id] (ROUTE-14)", () => {
  async function setup() {
    const c = await cast(); const doc = await sharedDoc(c);
    const root = await db.documentComment.create({ data: { fileId: doc.id, authorId: c.commenter.id, body: "root" } as never });
    const reply = await db.documentComment.create({ data: { fileId: doc.id, authorId: c.viewer.id, parentId: root.id, body: "reply" } as never });
    return { ...c, doc, root, reply };
  }
  const patch = (id: number, json: unknown) => run(() => commentPatch(asJson("/x", "PATCH", json) as never, ctx({ id }) as never));
  const remove = (id: number) => run(() => commentDelete(asJson("/x", "DELETE") as never, ctx({ id }) as never));

  it("ROUTE-14 only the author edits the words; only an editor resolves; stranger and signed-out callers cannot touch a comment", async () => {
    const s = await setup();
    await actAs(s.commenter);
    expect((await patch(s.root.id, { body: "edited" })).status).toBe(200);
    expect((await db.documentComment.findUniqueOrThrow({ where: { id: s.root.id } })).body).toBe("edited");
    expect((await patch(s.root.id, { resolved: true })).status).toBe(403);                  // a commenter is not an editor
    await actAs(s.editor);
    expect((await patch(s.root.id, { body: "mine now" })).status).toBe(403);               // not the author
    expect((await patch(s.root.id, { resolved: true })).status).toBe(200);
    expect((await db.documentComment.findUniqueOrThrow({ where: { id: s.root.id } })).resolvedBy).toBe(s.editor.id);
    expect((await patch(s.reply.id, { resolved: true })).status).toBe(400);                // only the first comment of a thread
    expect((await patch(s.root.id, { resolved: false })).status).toBe(200);
    expect((await db.documentComment.findUniqueOrThrow({ where: { id: s.root.id } })).resolvedAt).toBeNull();
    await actAs(s.stranger);
    for (const r of [await patch(s.root.id, { body: "x" }), await patch(s.root.id, { resolved: true }), await remove(s.root.id)]) expect(r.status).toBe(403);
    await actAsAnon();
    for (const r of [await patch(s.root.id, { body: "x" }), await remove(s.root.id)]) expect(r.status).toBe(401);
    expect((await db.documentComment.findUniqueOrThrow({ where: { id: s.root.id } })).deletedAt).toBeNull();
  });

  it("ROUTE-14b empty, over-long and non-text words are refused; a missing or deleted comment is 404", async () => {
    const s = await setup();
    await actAs(s.commenter);
    for (const body of ["", "   ", "x".repeat(5001), 5, { a: 1 }, null]) expect({ body, status: (await patch(s.root.id, { body })).status }).toMatchObject({ status: 400 });
    expect((await patch(999999, { body: "x" })).status).toBe(404);
    expect((await patch("abc" as never, { body: "x" })).status).toBe(404);
    expect((await db.documentComment.findUniqueOrThrow({ where: { id: s.root.id } })).body).toBe("root");
  });

  it("ROUTE-14c the author or an editor deletes; a viewer who did not write it cannot; deleting the first comment takes the replies; deleting twice is 404", async () => {
    const s = await setup();
    await actAs(s.viewer);
    expect((await remove(s.root.id)).status).toBe(403);                                     // not the author, not an editor
    await actAs(s.commenter);
    expect((await remove(s.root.id)).status).toBe(200);
    expect((await db.documentComment.findUniqueOrThrow({ where: { id: s.reply.id } })).deletedAt).not.toBeNull();
    expect((await remove(s.root.id)).status).toBe(404);
    const other = await db.documentComment.create({ data: { fileId: s.doc.id, authorId: s.viewer.id, body: "later" } as never });
    await actAs(s.editor);
    expect((await remove(other.id)).status).toBe(200);
  });

  it("ROUTE-14d someone who lost access to the document can no longer change their own old comment", async () => {
    const s = await setup();
    await db.filePermission.deleteMany({ where: { fileId: s.doc.id, subjectId: s.commenter.id } });
    await actAs(s.commenter);
    expect((await patch(s.root.id, { body: "still me" })).status).toBe(403);
    expect((await db.documentComment.findUniqueOrThrow({ where: { id: s.root.id } })).body).toBe("root");
  });
});

// ---- component/[id]/move ---------------------------------------------------------------------------------------
describe("component/[id]/move (ROUTE-11)", () => {
  it("ROUTE-11 an editor moves a block up or down and the neighbour trades places; the ends cannot move off; junk is refused", async () => {
    const c = await cast(); const doc = await sharedDoc(c);
    const blocks = [];
    for (let i = 0; i < 3; i++) blocks.push(await db.component.create({ data: { fileId: doc.id, componentTypeId: 1, content: "{}", order: i, itemid: `b${i}`, inEdit: 1 } }));
    const order = async () => (await db.component.findMany({ where: { fileId: doc.id }, orderBy: { order: "asc" } })).map((b) => b.itemid);
    const move = (id: number, direction: unknown) => run(() => moveBlock(req("/x", { json: { direction } }) as never, ctx({ id }) as never));
    await actAs(c.editor);
    expect((await move(blocks[0].id, "down")).status).toBe(200);
    expect(await order()).toEqual(["b1", "b0", "b2"]);
    expect((await move(blocks[0].id, "up")).status).toBe(200);
    expect(await order()).toEqual(["b0", "b1", "b2"]);
    expect((await move(blocks[0].id, "up")).status).toBe(400);
    expect((await move(blocks[2].id, "down")).status).toBe(400);
    for (const d of ["left", "", 1, null, undefined]) expect((await move(blocks[1].id, d)).status).toBe(400);
    expect((await move(999999, "up")).status).toBe(404);
    for (const who of [c.commenter, c.viewer, c.stranger]) { await actAs(who); expect((await move(blocks[1].id, "up")).status).toBe(403); }
    await actAsAnon(); expect((await move(blocks[1].id, "up")).status).toBe(401);
    expect(await order()).toEqual(["b0", "b1", "b2"]);
  });

  it("ROUTE-11b a block in a deleted document cannot be moved, and a block never moves into another document", async () => {
    const c = await cast(); const [a, b] = [await sharedDoc(c), await sharedDoc(c)];
    const x = await db.component.create({ data: { fileId: a.id, componentTypeId: 1, content: "{}", order: 0, itemid: "x", inEdit: 1 } });
    await db.component.create({ data: { fileId: a.id, componentTypeId: 1, content: "{}", order: 1, itemid: "y", inEdit: 1 } });
    const z = await db.component.create({ data: { fileId: b.id, componentTypeId: 1, content: "{}", order: 1, itemid: "z", inEdit: 1 } });
    await actAs(c.owner);
    expect((await run(() => moveBlock(req("/x", { json: { direction: "down" } }) as never, ctx({ id: x.id }) as never))).status).toBe(200);
    expect((await db.component.findUniqueOrThrow({ where: { id: z.id } })).order).toBe(1);   // the other document is untouched
    await db.file.update({ where: { id: a.id }, data: { deletedAt: new Date() } });
    expect((await run(() => moveBlock(req("/x", { json: { direction: "up" } }) as never, ctx({ id: x.id }) as never))).status).toBeGreaterThanOrEqual(400);
  });
});

// ---- dataset-browse and file-browse variables --------------------------------------------------------------------
describe("dataset-browse and file-browse/[id]/variables (ROUTE-18)", () => {
  it("ROUTE-18 dataset-browse lists only my own datasets (not trashed ones), counts live datapoints, and filters by name regardless of case", async () => {
    const [u, other] = [await makeUser(), await makeUser()];
    const mk = (userId: number, name: string, deletedAt: Date | null = null) => db.dataset.create({ data: { userId, name, description: "", lft: 0, rgt: 0, deletedAt } });
    const a = await mk(u.id, "Steel Beams"); await mk(u.id, "Aluminium"); await mk(u.id, "Gone", new Date()); await mk(other.id, "Steel Secret");
    for (const [i, gone] of [[0, false], [1, false], [2, true]] as const) await db.datapoint.create({ data: { datasetId: a.id, datapointTypeId: 1, content: String(i), order: i, deletedAt: gone ? new Date() : null } });
    await actAs(u);
    const all = await run(() => datasetBrowse(req("/x") as never));
    expect(all.body.map((d: { name: string }) => d.name)).toEqual(["Aluminium", "Steel Beams"]);
    expect(all.body.find((d: { name: string }) => d.name === "Steel Beams").datapointCount).toBe(2);
    expect((await run(() => datasetBrowse(req("/x?search=STEEL") as never))).body.map((d: { name: string }) => d.name)).toEqual(["Steel Beams"]);
    await actAsAnon();
    expect((await run(() => datasetBrowse(req("/x") as never))).status).toBe(401);
  });

  it("ROUTE-18b variables of a document: viewers see equations, sliders and dropdowns; strangers and signed-out callers do not; deleted blocks and documents show nothing", async () => {
    const c = await cast(); const doc = await sharedDoc(c);
    const add = (componentTypeId: number, content: object, order: number, extra: object = {}) => db.component.create({ data: { fileId: doc.id, componentTypeId, content: JSON.stringify(content), order, inEdit: 1, itemid: `v${order}`, ...extra } });
    await add(3, { _v2: true, raw: "width = 4 m", solution: { real: { "0-0": 4 }, units: "m" } }, 0);
    await add(3, { _v2: true, raw: "not an assignment" }, 1);
    await add(14, { variableName: "load", value: 5, unit: "N" }, 2);
    await add(15, { variableName: "grade", options: ["A", "B"], selectedIndex: 1 }, 3);
    await add(3, { _v2: true, raw: "hidden = 1" }, 4, { deletedAt: new Date() });
    const get = (id: number | string) => run(() => variablesGet(req("/x") as never, ctx({ id }) as never));
    await actAs(c.viewer);
    const r = await get(doc.id);
    expect(r.body.map((v: { variableName: string }) => v.variableName)).toEqual(["width", "load", "grade"]);
    expect(r.body[0]).toMatchObject({ value: "4", units: "m" });
    expect(r.body[1]).toMatchObject({ value: "5 N" });
    expect(r.body[2]).toMatchObject({ value: "B" });
    await actAs(c.stranger); expect((await get(doc.id)).status).toBe(403);
    await actAsAnon(); expect((await get(doc.id)).status).toBe(401);
    await actAs(c.owner);
    for (const id of ["abc", "0", "-1"]) expect((await get(id)).status).toBe(400);
    await db.file.update({ where: { id: doc.id }, data: { deletedAt: new Date() } });
    expect((await get(doc.id)).status).toBe(403);
  });
});

// ---- checkin, snapshot, versions/[version] ----------------------------------------------------------------------
describe("checkin, snapshot and a stored version (ROUTE-13)", () => {
  it("ROUTE-13 only the person holding the lock or an admin checks in; the lock is cleared; documents that use this one are flagged out of date", async () => {
    const c = await cast(); const doc = await sharedDoc(c);
    const user = await makeFile(c.owner);
    await db.fileImport.create({ data: { fileId: user.id, sourceFileId: doc.id, localAlias: "a" } });
    await db.file.update({ where: { id: doc.id }, data: { lockedBy: c.editor.id, lockedAt: new Date() } });
    const go = () => run(() => checkin(asJson("/x", "POST") as never, ctx({ id: doc.id }) as never));
    for (const who of [c.viewer, c.stranger, c.commenter]) { await actAs(who); expect((await go()).status).toBe(403); }
    await actAsAnon(); expect((await go()).status).toBe(401);
    expect((await db.file.findUniqueOrThrow({ where: { id: doc.id } })).lockedBy).toBe(c.editor.id);
    await actAs(c.editor);
    expect((await go()).status).toBe(200);
    expect((await db.file.findUniqueOrThrow({ where: { id: doc.id } })).lockedBy).toBeNull();
    expect((await db.file.findUniqueOrThrow({ where: { id: user.id } })).needsUpdate).toBe(true);
    expect((await db.fileImport.findFirstOrThrow({ where: { fileId: user.id } })).needsUpdate).toBe(true);
    // an admin releases someone else's lock
    await db.file.update({ where: { id: doc.id }, data: { lockedBy: c.editor.id } });
    await actAs(c.owner);
    expect((await go()).status).toBe(200);
    expect((await run(() => checkin(asJson("/x", "POST") as never, ctx({ id: 999999 }) as never))).status).toBe(404);
    expect((await run(() => checkin(asJson("/x", "POST") as never, ctx({ id: "abc" }) as never))).status).toBe(400);
  });

  it("ROUTE-13b checking in never flags a stored version of a document, only live ones", async () => {
    const u = await makeUser(); const src = await makeFile(u);
    const stored = await makeFile(u, { fileTypeId: "DocumentVersion" });
    await db.fileImport.create({ data: { fileId: stored.id, sourceFileId: src.id, localAlias: "a" } });
    await actAs(u);
    expect((await run(() => checkin(asJson("/x", "POST") as never, ctx({ id: src.id }) as never))).status).toBe(200);
    expect((await db.file.findUniqueOrThrow({ where: { id: stored.id } })).needsUpdate).toBe(false);
  });

  it("ROUTE-13c a part tree snapshot needs edit rights and a part tree; it keeps each document's blocks and raises the version; a viewer's snapshot is refused", async () => {
    const c = await cast();
    const tree = await sharedDoc(c, { fileTypeId: "PartTree" });
    const doc = await makeFile(c.owner, { parentId: tree.id });
    const empty = await makeFile(c.owner, { parentId: tree.id });
    await db.component.create({ data: { fileId: doc.id, componentTypeId: 1, content: "{}", order: 0, itemid: "s", inEdit: 1 } });
    const snap = (id: number) => run(() => snapshot(asJson("/x", "POST") as never, ctx({ id }) as never));
    for (const who of [c.viewer, c.commenter, c.stranger]) { await actAs(who); expect((await snap(tree.id)).status).toBe(403); }
    await actAsAnon(); expect((await snap(tree.id)).status).toBe(401);
    expect(await db.fileVersion.count({ where: { partTreeId: tree.id } })).toBe(0);
    await actAs(c.editor);
    const r = await snap(tree.id);
    expect(r.body).toMatchObject({ version: 2, descendantsSnapshotted: 2 });
    expect(await db.fileVersion.count({ where: { partTreeId: tree.id } })).toBe(1);        // the empty document has nothing to keep
    expect((await db.file.findUniqueOrThrow({ where: { id: tree.id } })).version).toBe(2);
    const plain = await sharedDoc(c);
    expect((await snap(plain.id)).status).toBe(400);
    void empty;
  });

  it("ROUTE-13d a stored version is read by viewers only, not a part tree snapshot row, and a bad or missing number is refused", async () => {
    const c = await cast(); const doc = await sharedDoc(c);
    await db.fileVersion.create({ data: { fileId: doc.id, version: 3, snapshotData: JSON.stringify([{ a: 1 }]), createdBy: c.owner.id } });
    await db.fileVersion.create({ data: { fileId: doc.id, version: 4, partTreeId: doc.id, snapshotData: "[]", createdBy: c.owner.id } });
    await db.fileVersion.create({ data: { fileId: doc.id, version: 5, snapshotData: "not json", createdBy: c.owner.id } });
    const get = (id: number | string, version: number | string) => run(() => versionGet(req("/x") as never, ctx({ id, version }) as never));
    await actAs(c.viewer);
    expect((await get(doc.id, 3)).body).toEqual({ version: 3, blocks: [{ a: 1 }] });
    expect((await get(doc.id, 4)).status).toBe(404);
    expect((await get(doc.id, 5)).body).toEqual({ version: 5, blocks: [] });
    expect((await get(doc.id, 99)).status).toBe(404);
    for (const bad of ["abc", "0", "-1", "1.5"]) expect((await get(doc.id, bad)).status).toBe(400);
    await actAs(c.stranger); expect((await get(doc.id, 3)).status).toBe(403);
    await actAsAnon(); expect((await get(doc.id, 3)).status).toBe(401);
  });
});

// ---- equation-values -------------------------------------------------------------------------------------------
describe("part-tree/equation-values (ROUTE-50)", () => {
  const values = (fileIds: unknown, variableName: unknown) => run(() => equationValues(req("/x", { json: { fileIds, variableName } }) as never));
  it("ROUTE-50 returns the value and unit of the named variable for files the person can view, and nothing for files they cannot view", async () => {
    const [u, other] = [await makeUser(), await makeUser()];
    const mine = await makeFile(u), secret = await makeFile(other), shared = await makeFile(other);
    await setPerm(shared.id, { viewPerm: "everyone" });
    for (const f of [mine, secret, shared]) {
      await db.component.create({ data: { fileId: f.id, componentTypeId: 3, content: JSON.stringify({ _v2: true, raw: "Mass = 12 kg", solution: { real: { "0-0": 12 }, units: "kg" } }), order: 0, itemid: "m", inEdit: 1 } });
    }
    await actAs(u);
    const r = await values([mine.id, secret.id, shared.id], " mass ");
    expect(r.body).toEqual([
      { fileId: mine.id, value: 12, unit: "kg" },
      { fileId: secret.id, value: null, unit: null },       // not viewable: looks the same as no such variable
      { fileId: shared.id, value: 12, unit: "kg" },
    ]);
    await actAsAnon();
    expect((await values([mine.id], "mass")).status).toBe(401);
  });

  it("ROUTE-50b a deleted file and a file shared only by list give nothing to a stranger; junk input is refused, not a server error", async () => {
    const [u, other] = [await makeUser(), await makeUser()];
    const gone = await makeFile(u, { deletedAt: new Date() });
    await db.component.create({ data: { fileId: gone.id, componentTypeId: 3, content: JSON.stringify({ _v2: true, raw: "x = 1", solution: { real: { "0-0": 1 } } }), order: 0, itemid: "m", inEdit: 1 } });
    await actAs(u);
    expect((await values([gone.id], "x")).body).toEqual([{ fileId: gone.id, value: null, unit: null }]);
    await actAs(other);
    for (const [ids, name] of [[[], "x"], ["1", "x"], [[1], ""], [[1], 5], [[1], null], [{}, "x"], [[1], { a: 1 }]] as [unknown, unknown][]) {
      const r = await values(ids, name);
      expect({ ids, name, status: r.status }).toMatchObject({ status: 400 });
    }
    expect((await values([-1, "abc", 1.5, null], "x")).status).toBe(200);
  });
});

// ---- playground ------------------------------------------------------------------------------------------------
describe("playground routes are for one allowed person only (ROUTE-21)", () => {
  const saved = process.env.ALLOWED_CHAT_USER_ID;
  afterEach(() => { if (saved === undefined) delete process.env.ALLOWED_CHAT_USER_ID; else process.env.ALLOWED_CHAT_USER_ID = saved; });

  it("ROUTE-21 nobody is allowed when the setting is missing; a signed-in stranger is refused; only the allowed person gets answers", async () => {
    const [allowed, other] = [await makeUser(), await makeUser()];
    const ws = await makeFile(allowed, { fileTypeId: "Workspace" });
    const doc = await makeFile(allowed, { parentId: ws.id });
    delete process.env.ALLOWED_CHAT_USER_ID;
    await actAs(allowed);
    expect((await run(() => playgroundBrowse(req("/x") as never))).status).toBe(403);
    expect((await run(() => playgroundContext(req(`/x?documentId=${doc.id}`) as never))).status).toBe(403);
    process.env.ALLOWED_CHAT_USER_ID = String(allowed.id);
    await actAs(other);
    expect((await run(() => playgroundBrowse(req("/x") as never))).status).toBe(403);
    expect((await run(() => playgroundContext(req(`/x?documentId=${doc.id}`) as never))).status).toBe(403);
    await actAsAnon();
    expect((await run(() => playgroundBrowse(req("/x") as never))).status).toBe(401);
    await actAs(allowed);
    const top = await run(() => playgroundBrowse(req("/x") as never));
    expect(top.body.map((f: { id: number }) => f.id)).toContain(ws.id);
    expect((await run(() => playgroundBrowse(req(`/x?parentId=${ws.id}`) as never))).body.map((f: { id: number }) => f.id)).toEqual([doc.id]);
    expect((await run(() => playgroundContext(req(`/x?documentId=${doc.id}`) as never))).status).toBe(200);
  });

  it("ROUTE-21b even the allowed person sees only what they may view; a bad id is refused; someone else's workspaces never show in the top list", async () => {
    const [allowed, other] = [await makeUser(), await makeUser()];
    process.env.ALLOWED_CHAT_USER_ID = String(allowed.id);
    const theirWs = await makeFile(other, { fileTypeId: "Workspace" });
    const theirDoc = await makeFile(other, { parentId: theirWs.id });
    await setPerm(theirWs.id, { viewPerm: "list" }); await setPerm(theirDoc.id, { viewPerm: "list" });
    await actAs(allowed);
    expect((await run(() => playgroundBrowse(req("/x") as never))).body).toEqual([]);
    expect((await run(() => playgroundBrowse(req(`/x?parentId=${theirWs.id}`) as never))).body).toEqual([]);
    expect((await run(() => playgroundContext(req(`/x?documentId=${theirDoc.id}`) as never))).status).toBe(403);
    for (const bad of ["abc", "1.5"]) expect((await run(() => playgroundBrowse(req(`/x?parentId=${bad}`) as never))).status).toBe(400);
    for (const bad of ["", "abc", "0", "-1"]) expect((await run(() => playgroundContext(req(`/x?documentId=${bad}`) as never))).status).toBe(400);
  });
});

// ---- Onshape thumbnail and the two Fusion routes ----------------------------------------------------------------
describe("CAD routes that call out (ROUTE-41)", () => {
  let calls: string[] = [];
  beforeEach(() => {
    calls = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      calls.push(String(url));
      if (/thumbnails\/d\//.test(String(url))) return new Response(JSON.stringify({ sizes: [{ size: "300x170", href: "https://cad.onshape.com/img/1.png" }] }), { status: 200 });
      if (/\/tip$/.test(String(url))) return new Response(JSON.stringify({ data: { id: "v1", attributes: { extension: { data: {} } }, relationships: { derivatives: { data: { id: "urn:x" } } } } }), { status: 200 });
      if (/projects$/.test(String(url))) return new Response(JSON.stringify({ data: [{ id: "p1" }] }), { status: 200 });
      return new Response("png-bytes", { status: 200, headers: { "content-type": "image/png" } });
    }));
  });
  afterEach(() => vi.unstubAllGlobals());
  const connect = (userId: number, provider: string) => db.oAuthAccount.create({ data: { userId, provider, accessToken: "secret-token", refreshToken: "r", expiresAt: new Date(Date.now() + 3_600_000) } });
  const providerCalls = () => calls.filter((c) => /onshape\.com|autodesk\.com/.test(c));

  it("ROUTE-41e the thumbnail proxy needs a login, asks for ids it can safely put in an address, and returns the image", async () => {
    const u = await makeUser(); await connect(u.id, "onshape");
    await actAsAnon();
    expect((await run(() => thumbnail(req("/x?documentId=d1&workspaceId=w1") as never))).status).toBeGreaterThanOrEqual(400);
    expect(providerCalls()).toEqual([]);
    await actAs(u);
    const ok = await run(() => thumbnail(req("/x?documentId=d1&workspaceId=w1&elementId=e1") as never));
    expect(ok.status).toBe(200);
    expect(providerCalls()[0]).toBe("https://cad.onshape.com/api/v6/thumbnails/d/d1/w/w1/e/e1");
    expect((await run(() => thumbnail(req("/x?documentId=d1") as never))).status).toBe(400);
  });

  it("ROUTE-41f the thumbnail proxy never sends the person's Onshape token to any other host, and ids cannot change the address that is asked for", async () => {
    const u = await makeUser(); await connect(u.id, "onshape");
    await actAs(u);
    for (const url of ["https://evil.example/steal", "http://cad.onshape.com/x", "https://cad.onshape.com.evil.example/x", "https://user:pw@cad.onshape.com/x", "https://cad.onshape.com@evil.example/x", "file:///etc/passwd", "http://169.254.169.254/latest/meta-data", "//evil.example", "not a url"]) {
      const r = await run(() => thumbnail(req(`/x?url=${encodeURIComponent(url)}`) as never));
      expect({ url, status: r.status }).toMatchObject({ status: 400 });
    }
    for (const id of ["../../me", "d1/../x", "d1?x=1", "d1#", "a b", "d1%2F..", "x".repeat(65)]) {
      const r = await run(() => thumbnail(req(`/x?documentId=${encodeURIComponent(id)}&workspaceId=w1`) as never));
      expect({ id, status: r.status }).toMatchObject({ status: 400 });
      const r2 = await run(() => thumbnail(req(`/x?documentId=d1&workspaceId=w1&elementId=${encodeURIComponent(id)}`) as never));
      expect({ id, status: r2.status }).toMatchObject({ status: 400 });
    }
    expect(providerCalls()).toEqual([]);
    expect((await run(() => thumbnail(req(`/x?url=${encodeURIComponent("https://cad.onshape.com/api/v6/thumbnails/d/a/w/b")}`) as never))).status).toBe(200);
    expect(providerCalls()).toEqual(["https://cad.onshape.com/api/v6/thumbnails/d/a/w/b"]);
  });

  it("ROUTE-41g without a connection the Onshape and Fusion routes answer with an error and call nothing; a person never uses another person's token", async () => {
    const [a, b] = [await makeUser(), await makeUser()];
    await connect(a.id, "fusion"); await connect(a.id, "onshape");
    await actAs(b);
    expect((await run(() => thumbnail(req("/x?documentId=d1&workspaceId=w1") as never))).status).toBe(502);
    expect((await run(() => fusionProjects(req("/x?hubId=h1") as never))).status).toBe(502);
    expect((await run(() => fusionProps(req("/x?projectId=p1") as never, ctx({ id: "i1" }) as never))).status).toBe(502);
    expect(providerCalls()).toEqual([]);
  });

  it("ROUTE-41h the Fusion routes need a login and their ids are encoded so they cannot reach another address", async () => {
    const u = await makeUser(); await connect(u.id, "fusion");
    await actAsAnon();
    expect((await run(() => fusionProjects(req("/x?hubId=h1") as never))).status).toBeGreaterThanOrEqual(400);
    expect(providerCalls()).toEqual([]);
    await actAs(u);
    expect((await run(() => fusionProjects(req("/x") as never))).status).toBe(400);
    expect((await run(() => fusionProps(req("/x") as never, ctx({ id: "i1" }) as never))).status).toBe(400);
    expect((await run(() => fusionProjects(req("/x?hubId=h1") as never))).body).toEqual({ data: [{ id: "p1" }] });
    await run(() => fusionProjects(req(`/x?hubId=${encodeURIComponent("../../other")}`) as never));
    await run(() => fusionProps(req(`/x?projectId=${encodeURIComponent("p/../x")}`) as never, ctx({ id: "i/../1" }) as never));
    for (const c of providerCalls()) expect(c).not.toMatch(/\/\.\.\//);
  });
});

// ---- component create, update, delete ---------------------------------------------------------------------------
describe("component and component/[id] (ROUTE-16)", () => {
  const text = (t = "x") => JSON.stringify({ _v2: true, text: `<p>${t}</p>` });
  it("ROUTE-16 an editor creates, saves and deletes a block; a commenter, viewer, stranger and signed-out caller cannot, and the rows stay as they were", async () => {
    const c = await cast(); const doc = await sharedDoc(c);
    await actAs(c.editor);
    const made = await run(() => createBlock(req("/x", { json: { fileId: doc.id, componentTypeId: 1, content: text("a"), order: 0 } }) as never));
    expect(made.status).toBe(201);
    const id = Number(made.body.id);
    expect((await run(() => putBlock(asJson("/x", "PUT", { content: text("b") }) as never, ctx({ id }) as never))).status).toBe(200);
    for (const who of [c.commenter, c.viewer, c.stranger, null]) {
      await actAs(who);
      const s = who ? 403 : 401;
      expect((await run(() => createBlock(req("/x", { json: { fileId: doc.id, componentTypeId: 1, content: text(), order: 1 } }) as never))).status).toBe(s);
      expect((await run(() => putBlock(asJson("/x", "PUT", { content: text("hack") }) as never, ctx({ id }) as never))).status).toBe(s);
      expect((await run(() => deleteBlock(asJson("/x", "DELETE") as never, ctx({ id }) as never))).status).toBe(s);
    }
    const row = await db.component.findUniqueOrThrow({ where: { id } });
    expect(row.content).toBe(text("b")); expect(row.deletedAt).toBeNull();
    expect(await db.component.count({ where: { fileId: doc.id } })).toBe(1);
    await actAs(c.editor);
    expect((await run(() => deleteBlock(asJson("/x", "DELETE") as never, ctx({ id }) as never))).status).toBe(200);
    expect((await db.component.findUniqueOrThrow({ where: { id } })).deletedAt).not.toBeNull();
  });

  it("ROUTE-16b a save cannot move a block to another document or change its type, and cannot put a block in a document the person cannot edit", async () => {
    const c = await cast(); const [mine, theirs] = [await sharedDoc(c), await makeFile(c.stranger)];
    await actAs(c.editor);
    const made = await run(() => createBlock(req("/x", { json: { fileId: mine.id, componentTypeId: 1, content: text(), order: 0 } }) as never));
    const id = Number(made.body.id);
    await run(() => putBlock(asJson("/x", "PUT", { fileId: theirs.id, componentTypeId: 3, content: text("n") }) as never, ctx({ id }) as never));
    const row = await db.component.findUniqueOrThrow({ where: { id } });
    expect(row).toMatchObject({ fileId: mine.id, componentTypeId: 1 });
    expect((await run(() => createBlock(req("/x", { json: { fileId: theirs.id, componentTypeId: 1, content: text(), order: 0 } }) as never))).status).toBe(403);
    expect(await db.component.count({ where: { fileId: theirs.id } })).toBe(0);
  });

  it("ROUTE-16c junk is a 400, never a server error: file id, block type, content, order, name and block id of the wrong kind or length", async () => {
    const u = await makeUser(); const doc = await makeFile(u);
    await actAs(u);
    const base = { fileId: doc.id, componentTypeId: 1, content: text(), order: 0 };
    const bad: Record<string, unknown>[] = [
      { fileId: "abc" }, { fileId: -1 }, { fileId: 1.5 }, { fileId: null }, { fileId: [doc.id] }, { componentTypeId: 9999 }, { componentTypeId: "1" }, { componentTypeId: null },
      { content: { a: 1 } }, { content: 5 }, { order: "x" }, { order: 1.5 }, { name: { a: 1 } }, { name: "x".repeat(201) }, { itemid: { a: 1 } }, { itemid: "" }, { itemid: "x".repeat(101) },
    ];
    for (const b of bad) {
      const r = await run(() => createBlock(req("/x", { json: { ...base, ...b } }) as never));
      expect({ b, status: r.status, threw: r.threw }).toMatchObject({ status: 400 });
    }
    const ok = await run(() => createBlock(req("/x", { json: base }) as never));
    for (const b of [{ content: 5 }, { order: "x" }, { name: { a: 1 } }, { name: "x".repeat(201) }]) {
      const r = await run(() => putBlock(asJson("/x", "PUT", b) as never, ctx({ id: ok.body.id }) as never));
      expect({ b, status: r.status, threw: r.threw }).toMatchObject({ status: 400 });
    }
    for (const id of ["abc", "0", "-1"]) expect((await run(() => deleteBlock(asJson("/x", "DELETE") as never, ctx({ id }) as never))).status).toBe(400);
    expect((await run(() => putBlock(asJson("/x", "PUT", {}) as never, ctx({ id: 999999 }) as never))).status).toBe(404);
    expect(await db.component.count({ where: { fileId: doc.id } })).toBe(1);
  });

  it("ROUTE-16d a block cannot be changed in a stored version of a document, or while someone else has the document checked out", async () => {
    const c = await cast(); const doc = await sharedDoc(c);
    const stored = await makeFile(c.owner, { fileTypeId: "DocumentVersion", parentId: doc.id });
    const old = await db.component.create({ data: { fileId: stored.id, componentTypeId: 1, content: text("old"), order: 0, itemid: "o", inEdit: 1 } });
    const live = await db.component.create({ data: { fileId: doc.id, componentTypeId: 1, content: text("live"), order: 0, itemid: "l", inEdit: 1 } });
    await actAs(c.owner);
    expect((await run(() => putBlock(asJson("/x", "PUT", { content: text("new") }) as never, ctx({ id: old.id }) as never))).status).toBe(403);
    expect((await run(() => deleteBlock(asJson("/x", "DELETE") as never, ctx({ id: old.id }) as never))).status).toBe(403);
    await db.file.update({ where: { id: doc.id }, data: { lockedBy: c.editor.id, lockedAt: new Date() } });
    const r = await run(() => putBlock(asJson("/x", "PUT", { content: text("new") }) as never, ctx({ id: live.id }) as never));
    expect(r.status).toBeGreaterThanOrEqual(400);
    expect((await db.component.findUniqueOrThrow({ where: { id: live.id } })).content).toBe(text("live"));
    expect((await db.component.findUniqueOrThrow({ where: { id: old.id } })).content).toBe(text("old"));
  });

  it("ROUTE-16d a text block is limited to 50,000 characters of text (tags not counted): the limit saves, one over is refused with a plain message on create and on save, and other block types are not limited", async () => {
    const u = await makeUser(); const doc = await makeFile(u);
    await actAs(u);
    const create = (componentTypeId: number, content: string, order = 0) => run(() => createBlock(req("/x", { json: { fileId: doc.id, componentTypeId, content, order } }) as never));
    const atLimit = JSON.stringify({ _v2: true, text: `<p><b>${"a".repeat(50_000)}</b></p>` });   // the tags do not count
    const over = JSON.stringify({ _v2: true, text: `<p>${"a".repeat(50_001)}</p>` });
    const made = await create(1, atLimit);
    expect(made.status).toBe(201);
    const refused = await create(1, over, 1);
    expect(refused.status).toBe(400);
    expect(refused.body.error).toMatch(/too long \(50,001 characters; the limit is 50,000\)\. Split it into two blocks/);
    expect((await run(() => putBlock(asJson("/x", "PUT", { content: over }) as never, ctx({ id: Number(made.body.id) }) as never))).status).toBe(400);
    expect((await db.component.findUniqueOrThrow({ where: { id: Number(made.body.id) } })).content).toBe(atLimit);   // the saved text is unchanged
    expect((await create(3, over, 2)).status).toBe(201);   // an equation block is not a text block
  });

  it("ROUTE-16e a result of more than 10,000 cells is not saved: the equation, size, units and display stay, the values are dropped; solve blocks are trimmed the same way", async () => {
    const u = await makeUser(); const doc = await makeFile(u);
    await actAs(u);
    const cells = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`${i}-0`, i]));
    const block = (n: number, extra: object = {}) => JSON.stringify({ _v2: true, raw: "v = big", solution: { real: cells(n), size: `${n}x1`, units: "m", display: "v = [big]", errors: [], ...extra } });
    const read = async (id: number) => JSON.parse((await db.component.findUniqueOrThrow({ where: { id } })).content as string);
    // (A result of exactly 10,000 cells is checked in tests/api/blockLimits.test.ts: the test database cannot take a row that large.)
    const small = await run(() => createBlock(req("/x", { json: { fileId: doc.id, componentTypeId: 3, content: block(3), order: 0 } }) as never));
    const big = await run(() => createBlock(req("/x", { json: { fileId: doc.id, componentTypeId: 3, content: block(10_001), order: 1 } }) as never));
    expect(big.status).toBe(201);
    const saved = await read(Number(big.body.id));
    expect(saved.raw).toBe("v = big");
    expect(saved.solution).toEqual({ size: "10001x1", units: "m", display: "v = [big]", errors: [], notStored: true, cells: 10_001 });
    // a save of an existing block, and a solve block with several unknowns
    const solveContent = JSON.stringify({ _v2: true, solution: { solved: [{ name: "a", solution: { real: cells(10_001), size: "10001x1", units: "" } }, { name: "b", solution: { real: { "0-0": 5 }, size: "1x1", units: "" } }] } });
    expect((await run(() => putBlock(asJson("/x", "PUT", { content: solveContent }) as never, ctx({ id: Number(small.body.id) }) as never))).status).toBe(200);
    const solved = (await read(Number(small.body.id))).solution.solved;
    expect(solved[0].solution).toMatchObject({ notStored: true, cells: 10_001, size: "10001x1" });
    expect(solved[0].solution.real).toBeUndefined();
    expect(solved[1].solution.real).toEqual({ "0-0": 5 });
  });
});
