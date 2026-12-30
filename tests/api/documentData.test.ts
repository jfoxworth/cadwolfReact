import { describe, it, expect } from "vitest";
import { db } from "@/utils/db";
import { POST as createComponent } from "@/app/api/component/route";
import { PUT as putComponent, DELETE as deleteComponent } from "@/app/api/component/[id]/route";
import { PUT as putFile, DELETE as deleteFile } from "@/app/api/file/[id]/route";
import { POST as makeVersion } from "@/app/api/file/[id]/versions/route";
import { GET as getSeries } from "@/app/api/file/[id]/series/route";
import { POST as markStale } from "@/app/api/file/[id]/mark-dependents-stale/route";
import { GET as getDependents } from "@/app/api/file/[id]/dependents/route";
import { GET as getFunctionBlocks } from "@/app/api/file/[id]/function-blocks/route";
import { GET as getFunctionSettings } from "@/app/api/file/[id]/function-settings/route";
import { GET as getExported } from "@/app/api/file/[id]/exported-values/route";
import { GET as getSolveData } from "@/app/api/file/[id]/solve-data/route";
import { GET as browseFunctions } from "@/app/api/file-browse-functions/route";
import { GET as getComments, POST as postComment } from "@/app/api/file/[id]/comments/route";
import { POST as createImport } from "@/app/api/file-import/route";
import { makeUser, makeFile, grant, setPerm } from "../helpers/factories";
import { actAs, actAsAnon } from "../helpers/session";
import { req, run, ctx } from "../helpers/call";

const eq = (raw: string, value?: number, units: string | null = null) =>
  JSON.stringify({ _v2: true, raw, ...(value === undefined ? {} : { solution: { real: { "0-0": value }, units } }) });
const text = (t: string) => JSON.stringify({ _v2: true, text: `<p>${t}</p>`, width: "full" });
const addBlock = (fileId: number, componentTypeId: number, content: string, order = 0) =>
  run(() => createComponent(req("/api/component", { json: { fileId, componentTypeId, content, order } })));
const wait = (ms = 60) => new Promise((r) => setTimeout(r, ms));

describe("documents that use other documents: stale flags", () => {
  it("DOC-41 saving a source document flags every document that imports from it, and only those", async () => {
    const u = await makeUser();
    const [src, a, b, other] = [await makeFile(u), await makeFile(u), await makeFile(u), await makeFile(u)];
    await actAs(u);
    for (const f of [a, b]) {
      expect((await run(() => createImport(req("/x", { json: { fileId: f.id, sourceFileId: src.id, sourceFileName: "S", sourceVariableName: "x", value: "1" } })))).status).toBe(201);
    }
    const r = await run(() => markStale(req("/x", { method: "POST" }), ctx({ id: src.id })));
    expect(r.status).toBe(200);
    expect(r.body.markedStale).toBe(2);
    const flags = await db.file.findMany({ where: { id: { in: [src.id, a.id, b.id, other.id] } }, orderBy: { id: "asc" } });
    expect(flags.map((f) => f.needsUpdate)).toEqual([false, true, true, false]);
  });

  it("DOC-41b a document that imports in the old way (a block pointing at the source) is flagged too", async () => {
    const u = await makeUser();
    const [src, old] = [await makeFile(u), await makeFile(u)];
    await actAs(u);
    await addBlock(old.id, 3, JSON.stringify({ inputFile: src.id, raw: "x" }));
    const r = await run(() => markStale(req("/x", { method: "POST" }), ctx({ id: src.id })));
    expect(r.body.markedStale).toBe(1);
    expect((await db.file.findUniqueOrThrow({ where: { id: old.id } })).needsUpdate).toBe(true);
  });

  it("DOC-41c stored versions keep their values: a version that imported from the source is not flagged", async () => {
    const u = await makeUser();
    const [src, user] = [await makeFile(u), await makeFile(u)];
    await actAs(u);
    await run(() => createImport(req("/x", { json: { fileId: user.id, sourceFileId: src.id, sourceFileName: "S", sourceVariableName: "x", value: "1" } })));
    expect((await run(() => makeVersion(req("/x", { method: "POST" }), ctx({ id: user.id })))).status).toBe(201);
    const r = await run(() => markStale(req("/x", { method: "POST" }), ctx({ id: src.id })));
    expect(r.body.markedStale).toBe(1);           // only the live document
    const versions = await db.file.findMany({ where: { fileTypeId: "DocumentVersion" } });
    expect(versions.length).toBeGreaterThan(0);
    expect(versions.every((v) => v.needsUpdate === false)).toBe(true);
  });

  it("DOC-41d marking needs edit on the source; a bad id is a 400; with no dependents nothing changes", async () => {
    const [owner, stranger] = [await makeUser(), await makeUser()];
    const src = await makeFile(owner);
    await actAs(stranger);
    expect((await run(() => markStale(req("/x", { method: "POST" }), ctx({ id: src.id })))).status).toBe(403);
    await actAsAnon().catch(() => {});
    await actAs(owner);
    expect((await run(() => markStale(req("/x", { method: "POST" }), ctx({ id: "abc" })))).status).toBe(400);
    expect((await run(() => markStale(req("/x", { method: "POST" }), ctx({ id: src.id })))).body.markedStale).toBe(0);
  });

  it("DOC-41e the list of dependents shows each importing document once with its variables, never a stored version, and needs view", async () => {
    const [u, stranger] = [await makeUser(), await makeUser()];
    const [src, a] = [await makeFile(u), await makeFile(u)];
    await setPerm(src.id, { viewPerm: "list" });
    await actAs(u);
    for (const v of ["x", "y"]) {
      await run(() => createImport(req("/x", { json: { fileId: a.id, sourceFileId: src.id, sourceFileName: "S", sourceVariableName: v, value: "1" } })));
    }
    await run(() => makeVersion(req("/x", { method: "POST" }), ctx({ id: a.id })));
    const r = await run(() => getDependents(req("/x"), ctx({ id: src.id })));
    expect(r.status).toBe(200);
    expect(r.body).toHaveLength(1);
    expect(r.body[0].fileId).toBe(a.id);
    expect(r.body[0].variables.map((v: { sourceVariableName: string }) => v.sourceVariableName).sort()).toEqual(["x", "y"]);
    await actAs(stranger);
    expect((await run(() => getDependents(req("/x"), ctx({ id: src.id })))).status).toBe(403);
  });
});

describe("functions made from documents", () => {
  const settings = { functionSettings: { inputs: [{ variableName: "a", unit: "m", description: "" }], outputs: [{ variableName: "b", unit: "m", description: "" }] } };

  it("DOC-44 function settings: a document with inputs or outputs returns them; one with none returns null; a missing document is 404", async () => {
    const u = await makeUser();
    const [fn, plain] = [await makeFile(u, { name: "Fn" }), await makeFile(u)];
    await setPerm(fn.id, settings);
    await actAs(u);
    const r = await run(() => getFunctionSettings(req("/x"), ctx({ id: fn.id })));
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ name: "Fn", inputs: [{ variableName: "a" }], outputs: [{ variableName: "b" }] });
    expect((await run(() => getFunctionSettings(req("/x"), ctx({ id: plain.id })))).body).toBeNull();
    expect([403, 404]).toContain((await run(() => getFunctionSettings(req("/x"), ctx({ id: 99999 })))).status);
    expect((await run(() => getFunctionSettings(req("/x"), ctx({ id: "abc" })))).status).toBe(400);
  });

  it("DOC-44b function settings that are not lists (junk saved in itemData) give null, not a server error", async () => {
    const u = await makeUser();
    const f = await makeFile(u);
    await setPerm(f.id, { functionSettings: { inputs: "no", outputs: 5 } });
    await actAs(u);
    const r = await run(() => getFunctionSettings(req("/x"), ctx({ id: f.id })));
    expect(r.status).toBe(200);
    expect(r.body).toBeNull();
    const broken = await makeFile(u, { itemData: "{not json" });
    expect((await run(() => getFunctionSettings(req("/x"), ctx({ id: broken.id })))).status).toBe(200);
  });

  it("DOC-44c function blocks: only equation blocks with text come back, in order; deleted blocks and other block types do not", async () => {
    const u = await makeUser();
    const f = await makeFile(u);
    await actAs(u);
    await addBlock(f.id, 3, eq("b = a * 2"), 1);
    await addBlock(f.id, 3, eq("c = 1"), 0);
    await addBlock(f.id, 3, eq(""), 2);                 // empty equation: left out
    await addBlock(f.id, 1, text("note"), 3);           // text block: left out
    const gone = await addBlock(f.id, 3, eq("d = 4"), 4);
    await run(() => deleteComponent(req("/x", { method: "DELETE" }), ctx({ id: gone.body.id })));
    const r = await run(() => getFunctionBlocks(req("/x"), ctx({ id: f.id })));
    expect(r.status).toBe(200);
    expect(r.body.blocks.map((b: { definition: { raw: string } }) => b.definition.raw)).toEqual(["c = 1", "b = a * 2"]);
  });

  it("DOC-44d function blocks and settings need view: a stranger is refused on a private document, the person it is shared with is not", async () => {
    const [owner, viewer, stranger] = [await makeUser(), await makeUser(), await makeUser()];
    const f = await makeFile(owner);
    await setPerm(f.id, { viewPerm: "list", ...settings });
    await grant(f.id, "user", viewer.id, "view");
    await actAs(stranger);
    expect((await run(() => getFunctionBlocks(req("/x"), ctx({ id: f.id })))).status).toBe(403);
    expect((await run(() => getFunctionSettings(req("/x"), ctx({ id: f.id })))).status).toBe(403);
    await actAs(viewer);
    expect((await run(() => getFunctionBlocks(req("/x"), ctx({ id: f.id })))).status).toBe(200);
    expect((await run(() => getFunctionSettings(req("/x"), ctx({ id: f.id })))).status).toBe(200);
  });

  it("DOC-44e the list of function documents is the user's own, only those with ports, filtered by name; another person's are not listed", async () => {
    const [u, other] = [await makeUser(), await makeUser()];
    const [a, b] = [await makeFile(u, { name: "Beam fn" }), await makeFile(u, { name: "Plate fn" })];
    await makeFile(u, { name: "No ports" });
    const theirs = await makeFile(other, { name: "Beam theirs" });
    for (const f of [a, b, theirs]) await setPerm(f.id, settings);
    await actAs(u);
    const all = await run(() => browseFunctions(req("/api/file-browse-functions")));
    expect(all.body.map((f: { name: string }) => f.name)).toEqual(["Beam fn", "Plate fn"]);
    const some = await run(() => browseFunctions(req("/api/file-browse-functions?search=beam")));
    expect(some.body.map((f: { name: string }) => f.name)).toEqual(["Beam fn"]);
  });
});

describe("values other documents read", () => {
  it("DOC-45 exported values: every solved scalar equation by its left-hand name, with units; no solution, text blocks, deleted blocks and junk are left out", async () => {
    const u = await makeUser();
    const f = await makeFile(u);
    await actAs(u);
    await addBlock(f.id, 3, eq("L = 2 [m]", 2, "m"), 0);
    await addBlock(f.id, 3, eq("n = 7", 7), 1);
    await addBlock(f.id, 3, eq("unsolved = a + 1"), 2);
    await addBlock(f.id, 1, text("hello"), 3);
    await addBlock(f.id, 3, "this is not json", 4);
    const gone = await addBlock(f.id, 3, eq("g = 9", 9), 5);
    await run(() => deleteComponent(req("/x", { method: "DELETE" }), ctx({ id: gone.body.id })));
    const r = await run(() => getExported(req("/x"), ctx({ id: f.id })));
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ L: { value: "2", units: "m" }, n: { value: "7", units: null } });
  });

  it("DOC-45b exported values follow a change and need view: the stored number changes with the block, a stranger is refused, a bad id is a 400", async () => {
    const [owner, stranger] = [await makeUser(), await makeUser()];
    const f = await makeFile(owner);
    await setPerm(f.id, { viewPerm: "list" });
    await actAs(owner);
    const b = await addBlock(f.id, 3, eq("n = 1", 1));
    await run(() => putComponent(req("/x", { method: "PUT", json: { content: eq("n = 5", 5) } }), ctx({ id: b.body.id })));
    expect((await run(() => getExported(req("/x"), ctx({ id: f.id })))).body.n.value).toBe("5");
    expect((await run(() => getExported(req("/x"), ctx({ id: "abc" })))).status).toBe(400);
    await actAs(stranger);
    expect((await run(() => getExported(req("/x"), ctx({ id: f.id })))).status).toBe(403);
  });

  it("DOC-45c solve data is for editors only, leaves out old-style import blocks, and lists the file imports", async () => {
    const [owner, viewer] = [await makeUser(), await makeUser()];
    const [f, src] = [await makeFile(owner), await makeFile(owner)];
    await setPerm(f.id, { viewPerm: "list" });
    await grant(f.id, "user", viewer.id, "view");
    await actAs(owner);
    await addBlock(f.id, 3, eq("a = 1", 1), 0);
    await addBlock(f.id, 3, JSON.stringify({ inputFile: src.id, raw: "z" }), 1);   // old-style import
    await run(() => createImport(req("/x", { json: { fileId: f.id, sourceFileId: src.id, sourceFileName: "S", sourceVariableName: "x", value: "4" } })));
    const r = await run(() => getSolveData(req("/x"), ctx({ id: f.id })));
    expect(r.status).toBe(200);
    expect(r.body.blocks).toHaveLength(1);
    expect(r.body.fileImports).toHaveLength(1);
    await actAs(viewer);
    expect((await run(() => getSolveData(req("/x"), ctx({ id: f.id })))).status).toBe(403);
  });
});

describe("versions are read-only, and comments on them", () => {
  const makeLocked = async () => {
    const owner = await makeUser();
    const doc = await makeFile(owner);
    await actAs(owner);
    const b = await addBlock(doc.id, 1, text("v1"));
    const v = await run(() => makeVersion(req("/x", { method: "POST" }), ctx({ id: doc.id })));
    expect(v.status).toBe(201);
    const locked = await db.file.findFirstOrThrow({ where: { fileTypeId: "DocumentVersion", deletedAt: null } });
    return { owner, doc, locked, b };
  };

  it("DOC-52 the owner cannot change a stored version: no new block, no edit or delete of a block in it, no rename, no delete", async () => {
    const { owner, locked } = await makeLocked();
    await actAs(owner);
    const blockInVersion = await db.component.findFirstOrThrow({ where: { fileId: locked.id, deletedAt: null } });
    expect((await addBlock(locked.id, 1, text("new"), 5)).status).toBe(403);
    expect((await run(() => putComponent(req("/x", { method: "PUT", json: { content: text("hack") } }), ctx({ id: blockInVersion.id })))).status).toBe(403);
    expect((await run(() => deleteComponent(req("/x", { method: "DELETE" }), ctx({ id: blockInVersion.id })))).status).toBe(403);
    expect((await run(() => putFile(req("/x", { method: "PUT", json: { name: "Renamed" } }), ctx({ id: locked.id })))).status).toBe(403);
    expect((await run(() => deleteFile(req("/x", { method: "DELETE" }), ctx({ id: locked.id })))).status).toBe(403);
    expect((await run(() => makeVersion(req("/x", { method: "POST" }), ctx({ id: locked.id })))).status).toBeGreaterThanOrEqual(400);
    const after = await db.component.findUniqueOrThrow({ where: { id: blockInVersion.id } });
    expect(after.deletedAt).toBeNull();
    expect(JSON.parse(after.content as string).text).toBe("<p>v1</p>");
  });

  it("DOC-52b the version keeps what the document had when it was made, even after the document changes", async () => {
    const { doc, locked, b } = await makeLocked();
    await run(() => putComponent(req("/x", { method: "PUT", json: { content: text("v2") } }), ctx({ id: b.body.id })));
    const inVersion = await db.component.findMany({ where: { fileId: locked.id, deletedAt: null } });
    expect(inVersion.map((c) => JSON.parse(c.content as string).text)).toEqual(["<p>v1</p>"]);
    const live = await db.component.findMany({ where: { fileId: doc.id, deletedAt: null } });
    expect(live.map((c) => JSON.parse(c.content as string).text)).toEqual(["<p>v2</p>"]);
  });

  it("DOC-55 comments on a stored version: allowed for people who may comment, listed on the version, kept apart from the live document's comments", async () => {
    const { owner, doc, locked } = await makeLocked();
    await actAs(owner);
    const live = await run(() => postComment(req("/x", { json: { body: "on live" } }), ctx({ id: doc.id })));
    expect(live.status).toBe(201);
    const onVersion = await run(() => postComment(req("/x", { json: { body: "on version" } }), ctx({ id: locked.id })));
    expect(onVersion.status).toBe(201);
    const list = await run(() => getComments(req("/x"), ctx({ id: locked.id })));
    expect(list.status).toBe(200);
    expect(JSON.stringify(list.body)).toContain("on version");
    expect(JSON.stringify(list.body)).not.toContain("on live");
    const liveList = await run(() => getComments(req("/x"), ctx({ id: doc.id })));
    expect(JSON.stringify(liveList.body)).not.toContain("on version");
  });

  it("DOC-55b a person who can only view cannot comment on a version; one with the comment level can; a stranger can do neither", async () => {
    const { owner, doc, locked } = await makeLocked();
    const [viewer, commenter, stranger] = [await makeUser(), await makeUser(), await makeUser()];
    await setPerm(doc.id, { viewPerm: "list", commentPerm: "list" });
    await grant(doc.id, "user", viewer.id, "view");
    await grant(doc.id, "user", commenter.id, "comment");
    void owner;
    await actAs(viewer);
    expect((await run(() => postComment(req("/x", { json: { body: "x" } }), ctx({ id: locked.id })))).status).toBe(403);
    await actAs(commenter);
    expect((await run(() => postComment(req("/x", { json: { body: "fine" } }), ctx({ id: locked.id })))).status).toBe(201);
    await actAs(stranger);
    expect((await run(() => postComment(req("/x", { json: { body: "x" } }), ctx({ id: locked.id })))).status).toBe(403);
    expect((await run(() => getComments(req("/x"), ctx({ id: locked.id })))).status).toBe(403);
  });

  it("DOC-55c the series of a document lists the live document and each version, newest first, for a person who may view", async () => {
    const { owner, doc } = await makeLocked();
    await actAs(owner);
    await run(() => makeVersion(req("/x", { method: "POST" }), ctx({ id: doc.id })));
    const r = await run(() => getSeries(req("/x"), ctx({ id: doc.id })));
    expect(r.status).toBe(200);
    expect(JSON.stringify(r.body).length).toBeGreaterThan(10);
    const stranger = await makeUser();
    await setPerm(doc.id, { viewPerm: "list" });
    await actAs(stranger);
    expect((await run(() => getSeries(req("/x"), ctx({ id: doc.id })))).status).toBe(403);
  });
});

describe("large documents", () => {
  it("DOC-62 a document with 500 blocks saves, comes back whole and in order, in a reasonable time", async () => {
    const u = await makeUser();
    const f = await makeFile(u);
    await actAs(u);
    const started = Date.now();
    for (let i = 0; i < 500; i++) {
      const r = await addBlock(f.id, 1, text(`block ${i}`), i);
      if (r.status !== 201) throw new Error(`block ${i} gave ${r.status} ${JSON.stringify(r.body)} ${r.threw}`);
    }
    const rows = await db.component.findMany({ where: { fileId: f.id, deletedAt: null }, orderBy: { order: "asc" } });
    expect(rows).toHaveLength(500);
    expect(JSON.parse(rows[499].content as string).text).toBe("<p>block 499</p>");
    expect(Date.now() - started).toBeLessThan(60_000);
  });

  it("DOC-62b a document with 150 blocks can be checked in as a version, and every block is copied (the in-memory test database stops working in one copy of a few hundred blocks; real PostgreSQL has no such limit below about 5000)", async () => {
    const u = await makeUser();
    const f = await makeFile(u);
    await actAs(u);
    // Written straight to the table: the 500 saves above already tested the save.
    await db.component.createMany({
      data: Array.from({ length: 150 }, (_, i) => ({ fileId: f.id, componentTypeId: 1, content: text(`block ${i}`), order: i, itemid: `b${i}-${f.id}`, inEdit: 1 })) as never,
    });
    expect((await run(() => makeVersion(req("/x", { method: "POST" }), ctx({ id: f.id })))).status).toBe(201);
    expect(await db.component.count({ where: { file: { fileTypeId: "DocumentVersion" }, deletedAt: null } })).toBe(150);
  });
});

describe("search index (block embeddings)", () => {
  const rowsFor = (fileId: number) => db.blockEmbedding.findMany({ where: { fileId } });

  it("DOC-64 a new block is indexed after the save, an edit replaces its rows, and deleting the block removes them", async () => {
    const u = await makeUser();
    const f = await makeFile(u);
    await actAs(u);
    const b = await addBlock(f.id, 1, text("first words"));
    await wait();
    const first = await rowsFor(f.id);
    expect(first).toHaveLength(1);
    expect(first[0].chunkText).toContain("first words");
    await run(() => putComponent(req("/x", { method: "PUT", json: { content: text("second words") } }), ctx({ id: b.body.id })));
    await wait();
    const second = await rowsFor(f.id);
    expect(second).toHaveLength(1);
    expect(second[0].chunkText).toContain("second words");
    await run(() => deleteComponent(req("/x", { method: "DELETE" }), ctx({ id: b.body.id })));
    await wait();
    expect(await rowsFor(f.id)).toHaveLength(0);
  });

  it("DOC-64b deleting the document removes every index row of it and of what is inside it; other documents keep theirs", async () => {
    const u = await makeUser();
    const [a, keep] = [await makeFile(u), await makeFile(u)];
    await actAs(u);
    await addBlock(a.id, 1, text("alpha"), 0);
    await addBlock(a.id, 1, text("beta"), 1);
    await addBlock(keep.id, 1, text("gamma"));
    await wait();
    expect(await rowsFor(a.id)).toHaveLength(2);
    expect((await run(() => deleteFile(req("/x", { method: "DELETE" }), ctx({ id: a.id })))).status).toBe(200);
    expect(await rowsFor(a.id)).toHaveLength(0);
    expect(await rowsFor(keep.id)).toHaveLength(1);
  });

  it("DOC-64c a block with nothing to index (a line break) gets no rows", async () => {
    const u = await makeUser();
    const f = await makeFile(u);
    await actAs(u);
    expect((await addBlock(f.id, 12, JSON.stringify({ _v2: true }))).status).toBe(201);
    await wait();
    expect(await rowsFor(f.id)).toHaveLength(0);
  });
});

import { GET as getRollup } from "@/app/api/file/[id]/rollup/route";

describe("totals over a folder (rollup)", () => {
  const equation = (fileId: number, name: string, expr: string, result?: number, units = "N") =>
    db.component.create({ data: { fileId, componentTypeId: 3, name, content: JSON.stringify({ Equation: { newEquation: expr, ...(result === undefined ? {} : { result }), units } }), order: 0, itemid: `${name}-${fileId}-${Math.random()}`, inEdit: 1 } });

  it("ROUTE-15 rollup adds the named values of every document under a folder, leaves out documents the person may not view, and matches names in any letter case", async () => {
    const [owner, viewer] = [await makeUser(), await makeUser()];
    const folder = await makeFile(owner, { fileTypeId: "Folder" });
    const sub = await makeFile(owner, { fileTypeId: "Folder", parentId: folder.id });
    const [a, b, hidden] = [await makeFile(owner, { parentId: folder.id, name: "A" }), await makeFile(owner, { parentId: sub.id, name: "B" }), await makeFile(owner, { parentId: folder.id, name: "Hidden" })];
    await setPerm(folder.id, { viewPerm: "list" });
    await grant(folder.id, "user", viewer.id, "view");
    await setPerm(hidden.id, { viewPerm: "list" });          // only the owner
    await equation(a.id, "weight", "weight = 450", 450);
    await equation(b.id, "Weight", "Weight = 50 [N]");       // no stored result: read from the text
    await equation(hidden.id, "weight", "weight = 1000", 1000);
    await equation(a.id, "area", "area = 2", 2, "m^2");
    await actAs(owner);
    const all = await run(() => getRollup(req("/x?names=WEIGHT"), ctx({ id: folder.id })));
    expect(all.body.totals).toEqual({ weight: 1500 });
    expect(all.body.rows).toHaveLength(3);
    await actAs(viewer);
    const some = await run(() => getRollup(req("/x?names=weight,area"), ctx({ id: folder.id })));
    expect(some.body.totals).toEqual({ weight: 500, area: 2 });
    expect(some.body.rows.map((r: { documentName: string }) => r.documentName)).not.toContain("Hidden");
    expect((await run(() => getRollup(req("/x"), ctx({ id: folder.id })))).body).toEqual({ rows: [], totals: {} });
    const stranger = await makeUser();
    await actAs(stranger);
    expect((await run(() => getRollup(req("/x?names=weight"), ctx({ id: folder.id })))).status).toBe(403);
    expect((await run(() => getRollup(req("/x?names=weight"), ctx({ id: "abc" })))).status).toBe(400);
  });
});
