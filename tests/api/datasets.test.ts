// Datasets in the app are File rows of type "Dataset", edited through /api/file (the dataset page and
// DatasetEdit use that). The older /api/dataset and /api/datapoint routes use a separate table that no
// screen calls; they are tested as "legacy" at the bottom.
import { describe, it, expect } from "vitest";
import { db } from "@/utils/db";
import { POST as createFile } from "@/app/api/file/route";
import { PUT as putFile, DELETE as deleteFile } from "@/app/api/file/[id]/route";
import { GET as importsGet, POST as importsPost } from "@/app/api/dataset-import/route";
import { POST as legacyCreate } from "@/app/api/dataset/route";
import { PUT as importPut, DELETE as importDelete } from "@/app/api/dataset-import/[id]/route";
import { GET as resolveDataset } from "@/app/api/file-browse/resolve/route";
import { POST as copyFile } from "@/app/api/file/[id]/copy/route";
import { PUT as legacyPut, DELETE as legacyDelete } from "@/app/api/dataset/[id]/route";
import { POST as legacyPoint } from "@/app/api/datapoint/route";
import { parseDataset, computeSizeString } from "@/utils/parseDataset";
import { makeUser, makeFile, makeTeam, grant, setPerm } from "../helpers/factories";
import { actAs, actAsAnon } from "../helpers/session";
import { req, run, ctx } from "../helpers/call";

async function workspaceWith(owner: { id: number }) {
  const ws = await makeFile(owner, { fileTypeId: "Workspace" });
  await setPerm(ws.id, { viewPerm: "list", editPerm: "list", adminPerm: "list" });
  return ws;
}
const mk = (parentId: number | undefined, name = "Data") => run(() => createFile(req("/api/file", { json: { fileTypeId: "Dataset", name, parentId } })));
const save = (id: number, itemData: object) => run(() => putFile(req("/x", { method: "PUT", json: { itemData: JSON.stringify(itemData) } }), ctx({ id })));

describe("datasets (File rows)", () => {
  it("DS-01 the owner creates a dataset in a workspace, saves data into it, renames and deletes it", async () => {
    const owner = await makeUser();
    const ws = await workspaceWith(owner);
    await actAs(owner);
    const c = await mk(ws.id);
    expect(c.status).toBe(201);
    const id = Number(c.body.id);
    const data = { rawText: "1,2,3\n4,5,6", parsers: [{ separator: "," }, { separator: "\\n" }] };
    expect((await save(id, data)).status).toBe(200);
    expect(JSON.parse((await db.file.findUniqueOrThrow({ where: { id } })).itemData)).toMatchObject(data);
    expect((await run(() => putFile(req("/x", { method: "PUT", json: { name: "Renamed" } }), ctx({ id })))).status).toBe(200);
    expect((await run(() => deleteFile(req("/x", { method: "DELETE" }), ctx({ id })))).status).toBe(200);
    expect((await db.file.findUniqueOrThrow({ where: { id } })).deletedAt).not.toBeNull();
  });

  it("DS-03 an outsider cannot create in, edit or delete a dataset in someone else's workspace", async () => {
    const owner = await makeUser();
    const ws = await workspaceWith(owner);
    const ds = await makeFile(owner, { fileTypeId: "Dataset", parentId: ws.id });
    await actAs(await makeUser());
    expect((await mk(ws.id)).status).toBe(403);
    expect((await save(ds.id, { rawText: "x" })).status).toBe(403);
    expect((await run(() => deleteFile(req("/x", { method: "DELETE" }), ctx({ id: ds.id })))).status).toBe(403);
  });

  it.each(["view", "comment"] as const)("PERM-49 a person granted only %s cannot change the dataset", async (level) => {
    const owner = await makeUser();
    const ws = await workspaceWith(owner);
    const ds = await makeFile(owner, { fileTypeId: "Dataset", parentId: ws.id });
    const p = await makeUser();
    await grant(ws.id, "user", p.id, level);
    await actAs(p);
    expect((await save(ds.id, { rawText: "x" })).status).toBe(403);
  });

  it("PERM-49b a person granted edit on the workspace can edit datasets inside it but not delete them", async () => {
    const owner = await makeUser();
    const ws = await workspaceWith(owner);
    const ds = await makeFile(owner, { fileTypeId: "Dataset", parentId: ws.id });
    const p = await makeUser();
    await grant(ws.id, "user", p.id, "edit");
    await actAs(p);
    expect((await save(ds.id, { rawText: "x" })).status).toBe(200);
    expect((await run(() => deleteFile(req("/x", { method: "DELETE" }), ctx({ id: ds.id })))).status).toBe(403);
  });

  it("PERM-49c a member of a team granted edit can edit the dataset; once removed from the team they cannot", async () => {
    const owner = await makeUser();
    const ws = await workspaceWith(owner);
    const ds = await makeFile(owner, { fileTypeId: "Dataset", parentId: ws.id });
    const m = await makeUser();
    const team = await makeTeam(owner, [m]);
    await grant(ws.id, "team", team.id, "edit");
    await actAs(m);
    expect((await save(ds.id, { rawText: "x" })).status).toBe(200);
    await db.teamMember.delete({ where: { teamId_userId: { teamId: team.id, userId: m.id } } });
    expect((await save(ds.id, { rawText: "y" })).status).toBe(403);
  });

  it("DS-09 only people who can view a dataset can list its imports; only editors can add one", async () => {
    const owner = await makeUser();
    const ws = await workspaceWith(owner);
    const doc = await makeFile(owner, { parentId: ws.id });
    const viewer = await makeUser(); const outsider = await makeUser();
    await grant(ws.id, "user", viewer.id, "view");
    await actAs(viewer);
    expect((await run(() => importsGet(req(`/api/dataset-import?fileId=${doc.id}`)))).status).toBe(200);
    expect((await run(() => importsPost(req("/x", { json: { fileId: doc.id, datasetId: 1, datasetName: "d" } })))).status).toBe(403);
    await actAs(outsider);
    expect((await run(() => importsGet(req(`/api/dataset-import?fileId=${doc.id}`)))).status).toBe(403);
    await actAs(owner);
    const ds = await makeFile(owner, { fileTypeId: "Dataset", parentId: ws.id });
    expect((await run(() => importsPost(req("/x", { json: { fileId: doc.id, datasetId: ds.id, datasetName: "d" } })))).status).toBe(201);
  });

  it("DS-12 dataset-import without a file id is a 400, and with no login is refused", async () => {
    await actAs(await makeUser());
    expect((await run(() => importsGet(req("/api/dataset-import")))).status).toBe(400);
    await actAsAnon();
    expect((await run(() => importsGet(req("/api/dataset-import?fileId=1")))).status).toBe(401);
  });
});

describe("dataset parsing (DS-04)", () => {
  const comma = [{ separator: "," }, { separator: "\\n" }] as never;
  it("DS-04 splits rows and values, ignoring empty rows", () => {
    expect(parseDataset("1,2,3\n4,5,6\n\n", comma)).toEqual([["1", "2", "3"], ["4", "5", "6"]]);
  });
  it("DS-04b empty text and no parsers return the text unchanged", () => {
    expect(parseDataset("", comma)).toBe("");
    expect(parseDataset("1,2", [] as never)).toBe("1,2");
  });
  it("DS-04c a single column, a single value and ragged rows do not throw", () => {
    expect(() => parseDataset("1\n2\n3", comma)).not.toThrow();
    expect(() => parseDataset("5", comma)).not.toThrow();
    expect(() => parseDataset("1,2\n3", comma)).not.toThrow();
    expect(typeof computeSizeString(parseDataset("1,2\n3", comma) as never)).toBe("string");
  });
  it("DS-04d a large dataset (100,000 rows) parses in under 3 seconds", () => {
    const text = Array.from({ length: 100_000 }, (_, i) => `${i},${i * 2},${i * 3}`).join("\n");
    const t = Date.now();
    const out = parseDataset(text, comma) as unknown[];
    expect(out).toHaveLength(100_000);
    expect(Date.now() - t).toBeLessThan(3000);
  });
});

describe("legacy dataset routes (not used by any screen)", () => {
  it("DS-L1 only the owner can change or delete through the legacy routes", async () => {
    const owner = await makeUser();
    const ds = await db.dataset.create({ data: { name: "old", description: "", userId: owner.id, lft: 0, rgt: 0 } });
    await actAs(await makeUser());
    expect((await run(() => legacyPut(req("/x", { method: "PUT", json: { name: "x" } }), ctx({ id: ds.id })))).status).toBe(403);
    expect((await run(() => legacyDelete(req("/x", { method: "DELETE" }), ctx({ id: ds.id })))).status).toBe(403);
    expect((await run(() => legacyPoint(req("/x", { json: { datasetId: ds.id, content: "1" } })))).status).toBe(403);
    await actAs(owner);
    expect((await run(() => legacyPut(req("/x", { method: "PUT", json: { name: "x" } }), ctx({ id: ds.id })))).status).toBe(200);
  });

  it("DS-L2 creating a legacy dataset without a description works", async () => {
    await actAs(await makeUser());
    expect((await run(() => legacyCreate(req("/x", { json: { name: "n" } })))).status).toBe(201);
  });
});


// ---- what the app really does with datasets: cells live in the file's itemData, documents hold a copy ----
const cells = { real: { "0-0": "1", "0-1": "2", "1-0": "3", "1-1": "4" }, size: "2x2", rawText: "1,2\n3,4", parsers: [{ separator: "," }, { separator: "\\n" }] };
const readData = async (id: number) => JSON.parse((await db.file.findUniqueOrThrow({ where: { id } })).itemData);
const resolve = (q: string) => run(() => resolveDataset(req(`/api/file-browse/resolve?${q}`)));
const importJson = (o: object) => run(() => importsPost(req("/x", { json: o })));

describe("saving dataset cells", () => {
  it("DS-02 adding, changing and removing cells and a whole column are stored exactly as sent", async () => {
    const owner = await makeUser(); const ws = await workspaceWith(owner);
    await actAs(owner);
    const id = Number((await mk(ws.id)).body.id);
    await save(id, cells);
    expect((await readData(id)).real).toEqual(cells.real);
    await save(id, { ...cells, real: { ...cells.real, "0-1": "20" } });                      // change a cell
    expect((await readData(id)).real["0-1"]).toBe("20");
    await save(id, { ...cells, real: { "0-0": "1", "1-0": "3" }, size: "2x1" });               // remove a column
    expect((await readData(id))).toMatchObject({ real: { "0-0": "1", "1-0": "3" }, size: "2x1" });
    await save(id, { ...cells, real: { ...cells.real, "2-0": "5", "2-1": "6" }, size: "3x2" }); // add a row
    expect(Object.keys((await readData(id)).real)).toHaveLength(6);
  });

  it("DS-02b a save that is not a JSON object is refused and the stored data stays", async () => {
    const owner = await makeUser(); const ws = await workspaceWith(owner);
    await actAs(owner);
    const id = Number((await mk(ws.id)).body.id);
    await save(id, cells);
    for (const bad of ["not json", "[1,2]", "5", "null"]) {
      const r = await run(() => putFile(req("/x", { method: "PUT", json: { itemData: bad } }), ctx({ id })));
      expect(r.status, bad).toBe(400);
    }
    expect((await readData(id)).real).toEqual(cells.real);
  });

  it("DS-05 text, numbers, units and dates are kept as the text typed (parsing is in the page); the sharing settings cannot be changed by a save", async () => {
    const owner = await makeUser(); const ws = await workspaceWith(owner);
    await actAs(owner);
    const id = Number((await mk(ws.id)).body.id);
    const real = { "0-0": "12.5 m", "0-1": "2026-01-31", "1-0": "hello wörld", "1-1": "1e-3", "2-0": "", "2-1": "-0" };
    await save(id, { real, size: "3x2", viewPerm: "everyone", editPerm: "everyone" });
    const stored = await readData(id);
    expect(stored.real).toEqual(real);
    expect(stored.viewPerm).toBeUndefined();
    expect(stored.editPerm).toBeUndefined();
  });

  it("DS-13 two people saving the same dataset: the later save replaces the earlier one whole (no warning)", async () => {
    const owner = await makeUser(); const editor = await makeUser(); const ws = await workspaceWith(owner);
    await grant(ws.id, "user", editor.id, "edit");
    await actAs(owner);
    const id = Number((await mk(ws.id)).body.id);
    await save(id, cells);
    await actAs(editor);
    await save(id, { ...cells, real: { ...cells.real, "0-0": "100" } });  // made from the data both opened
    await actAs(owner);
    await save(id, { ...cells, real: { ...cells.real, "1-1": "400" } });  // made from the same starting data
    const real = (await readData(id)).real;
    expect(real["1-1"]).toBe("400");
    expect(real["0-0"]).toBe("1"); // the editor's change is gone
  });
});

describe("finding a dataset to import (file-browse/resolve)", () => {
  it("DS-14 by id and by slug it gives name, cells and size to someone who may view it, and refuses the others", async () => {
    const owner = await makeUser(); const stranger = await makeUser(); const ws = await workspaceWith(owner);
    const ds = await makeFile(owner, { fileTypeId: "Dataset", parentId: ws.id, name: "Loads", slug: "loadSlug01", itemData: JSON.stringify(cells) });
    await actAs(owner);
    for (const q of [`id=${ds.id}`, "slug=loadSlug01"]) {
      const r = await resolve(q);
      expect(r.body).toMatchObject({ id: ds.id, name: "Loads", size: "2x2", datapointCount: 4, real: cells.real });
    }
    await actAs(stranger);
    expect((await resolve(`id=${ds.id}`)).status).toBe(403);
    expect((await resolve("slug=loadSlug01")).status).toBe(403);
    await actAsAnon();
    expect((await resolve(`id=${ds.id}`)).status).toBe(401);
    await actAs(owner);
    const doc = await makeFile(owner, { parentId: ws.id });
    expect((await resolve(`id=${doc.id}`)).status).toBe(404);   // not a dataset
    expect((await resolve("id=999999")).status).toBe(404);
    await db.file.update({ where: { id: ds.id }, data: { deletedAt: new Date() } });
    expect((await resolve(`id=${ds.id}`)).status).toBe(404);
  });
});

describe("a document's copy of a dataset (dataset-import)", () => {
  async function setup() {
    const owner = await makeUser(); const ws = await workspaceWith(owner);
    const doc = await makeFile(owner, { parentId: ws.id });
    const ds = await makeFile(owner, { fileTypeId: "Dataset", parentId: ws.id, name: "Loads", itemData: JSON.stringify(cells) });
    await actAs(owner);
    return { owner, ws, doc, ds };
  }

  it("DS-06 changing the dataset marks the document's copy stale; the copy keeps its old values; re-saving the same data, renaming, and locked versions do not flag", async () => {
    const { owner, doc, ds, ws } = await setup();
    const version = await makeFile(owner, { fileTypeId: "DocumentVersion", parentId: doc.id });
    const imp = (fileId: number) => importJson({ fileId, datasetId: ds.id, datasetName: "Loads", localAlias: "Loads", cachedValues: JSON.stringify({ real: cells.real, size: "2x2" }), datapointCount: 4, matrixSize: "2x2" });
    expect((await imp(doc.id)).status).toBe(201);
    await db.datasetImport.create({ data: { fileId: version.id, datasetId: ds.id, datasetName: "Loads", localAlias: "Loads", cachedValues: "[1]" } });
    const flags = async () => (await db.datasetImport.findMany({ orderBy: { id: "asc" } })).map((i) => i.needsUpdate);
    expect(await flags()).toEqual([false, false]);
    // Same data, keys in another order; and a rename: nothing changes.
    await save(ds.id, { parsers: cells.parsers, rawText: cells.rawText, size: cells.size, real: cells.real });
    await run(() => putFile(req("/x", { method: "PUT", json: { name: "Loads v2" } }), ctx({ id: ds.id })));
    expect(await flags()).toEqual([false, false]);
    // A real change: the live document's copy is flagged, the locked version's is not.
    await save(ds.id, { ...cells, real: { ...cells.real, "0-0": "999" } });
    expect(await flags()).toEqual([true, false]);
    const list = await run(() => importsGet(req(`/api/dataset-import?fileId=${doc.id}`)));
    expect(JSON.parse(list.body[0].cachedValues).real["0-0"]).toBe("1");
    // Importing it again gives a fresh, not-stale copy.
    expect((await imp(doc.id)).status).toBe(201);
    expect((await db.datasetImport.findMany({ where: { fileId: doc.id }, orderBy: { id: "asc" } })).map((i) => i.needsUpdate)).toEqual([true, false]);
    void ws;
  });

  it("DS-06b a document can mark its own copy fresh again", async () => {
    const { doc, ds } = await setup();
    const id = (await importJson({ fileId: doc.id, datasetId: ds.id, datasetName: "Loads" })).body.id;
    await save(ds.id, { ...cells, real: { "0-0": "5" } });
    expect((await db.datasetImport.findUniqueOrThrow({ where: { id } })).needsUpdate).toBe(true);
    expect((await run(() => importPut(req("/x", { method: "PUT", json: { needsUpdate: false } }), ctx({ id })))).status).toBe(200);
    expect((await db.datasetImport.findUniqueOrThrow({ where: { id } })).needsUpdate).toBe(false);
  });

  it("DS-07 deleting the dataset leaves the document's copy as it was; the dataset can no longer be imported", async () => {
    const { doc, ds } = await setup();
    await importJson({ fileId: doc.id, datasetId: ds.id, datasetName: "Loads", cachedValues: "[1,2,3]" });
    expect((await run(() => deleteFile(req("/x", { method: "DELETE" }), ctx({ id: ds.id })))).status).toBe(200);
    const list = await run(() => importsGet(req(`/api/dataset-import?fileId=${doc.id}`)));
    expect(list.body).toHaveLength(1);
    expect(list.body[0].cachedValues).toBe("[1,2,3]");
    expect((await importJson({ fileId: doc.id, datasetId: ds.id, datasetName: "Loads" })).status).toBe(404);
  });

  it("DS-12 an import is refused with a plain 400 for missing or wrong-typed fields, never a server error", async () => {
    const { doc, ds } = await setup();
    const bad: object[] = [
      { fileId: doc.id },                                            // no dataset
      { fileId: doc.id, datasetId: "abc" },
      { fileId: doc.id, datasetId: -1 },
      { fileId: "x", datasetId: ds.id },
      { fileId: doc.id, datasetId: ds.id, localAlias: 5 },
      { fileId: doc.id, datasetId: ds.id, localAlias: "x".repeat(300) },
      { fileId: doc.id, datasetId: ds.id, cachedValues: { a: 1 } },
      { fileId: doc.id, datasetId: ds.id, datapointCount: "many" },
      { fileId: doc.id, datasetId: ds.id, datapointCount: -3 },
      { fileId: doc.id, datasetId: ds.id, matrixSize: [2, 2] },
    ];
    for (const b of bad) {
      const r = await importJson(b);
      expect({ b, status: r.status, threw: r.threw }).toMatchObject({ status: 400 });
    }
    expect(await db.datasetImport.count({ where: { fileId: doc.id } })).toBe(0);
    // A file id sent as numeric text still works, as the page may send it that way.
    expect((await importJson({ fileId: String(doc.id), datasetId: ds.id, datasetName: "Loads" })).status).toBe(201);
  });

  it("DS-12b a dataset the person may not view, or a document that is not a dataset, cannot be imported", async () => {
    const { owner, doc, ds } = await setup();
    const other = await makeUser(); const otherWs = await makeFile(other, { fileTypeId: "Workspace" });
    await setPerm(otherWs.id, { viewPerm: "list", editPerm: "list" });
    const secret = await makeFile(other, { fileTypeId: "Dataset", parentId: otherWs.id });
    expect((await importJson({ fileId: doc.id, datasetId: secret.id })).status).toBe(404);
    expect((await importJson({ fileId: doc.id, datasetId: doc.id })).status).toBe(404);
    expect((await importJson({ fileId: doc.id, datasetId: ds.id })).status).toBe(201);
    void owner;
  });

  it("DS-12c changing and deleting an import: edit permission only, values checked, a missing one is 404", async () => {
    const { doc, ds } = await setup();
    const id = (await importJson({ fileId: doc.id, datasetId: ds.id, datasetName: "Loads", localAlias: "L" })).body.id;
    const put = (json: object, who?: { id: number }) => run(() => importPut(req("/x", { method: "PUT", json }), ctx({ id })));
    expect((await put({ localAlias: "Renamed" })).status).toBe(200);
    expect((await db.datasetImport.findUniqueOrThrow({ where: { id } })).localAlias).toBe("Renamed");
    for (const b of [{ localAlias: 7 }, { cachedValues: [1] }, { needsUpdate: "yes" }, { datapointCount: 1.5 }]) {
      expect({ b, status: (await put(b)).status }).toMatchObject({ status: 400 });
    }
    const viewer = await makeUser();
    await grant(doc.id, "user", viewer.id, "view"); await setPerm(doc.id, { viewPerm: "list" });
    await actAs(viewer);
    expect((await put({ localAlias: "Hacked" })).status).toBe(403);
    expect((await run(() => importDelete(req("/x", { method: "DELETE" }), ctx({ id })))).status).toBe(403);
    expect((await run(() => importDelete(req("/x", { method: "DELETE" }), ctx({ id: 999999 })))).status).toBe(404);
    expect(await db.datasetImport.count({ where: { fileId: doc.id } })).toBe(1);
  });
});

describe("moving and copying datasets", () => {
  it("DS-08 a dataset moves to another folder with edit on both; a copy is not offered (only documents can be copied)", async () => {
    const owner = await makeUser(); const other = await makeUser();
    const ws = await workspaceWith(owner);
    const a = await makeFile(owner, { fileTypeId: "Folder", parentId: ws.id });
    const b = await makeFile(owner, { fileTypeId: "Folder", parentId: ws.id });
    const ds = await makeFile(owner, { fileTypeId: "Dataset", parentId: a.id, itemData: JSON.stringify(cells) });
    await actAs(owner);
    expect((await run(() => putFile(req("/x", { method: "PUT", json: { parentId: b.id } }), ctx({ id: ds.id })))).status).toBe(200);
    expect((await db.file.findUniqueOrThrow({ where: { id: ds.id } })).parentId).toBe(b.id);
    expect((await readData(ds.id)).real).toEqual(cells.real);
    expect((await run(() => copyFile(req("/x", { method: "POST" }), ctx({ id: ds.id })))).status).toBe(400);
    const theirs = await makeFile(other, { fileTypeId: "Workspace" });
    expect((await run(() => putFile(req("/x", { method: "PUT", json: { parentId: theirs.id } }), ctx({ id: ds.id })))).status).toBe(403);
  });
});


describe("dataset storage (DS-11)", () => {
  const userUsed = async (id: number) => Number((await db.user.findUniqueOrThrow({ where: { id } })).storageUsed);
  const teamUsed = async (id: number) => Number((await db.team.findUniqueOrThrow({ where: { id } })).storageUsed);
  const bytes = (o: object) => Buffer.byteLength(JSON.stringify(o), "utf8");

  it("DS-11 the data's size is counted for the owner, follows later saves up and down, and is given back on delete", async () => {
    const owner = await makeUser(); const ws = await workspaceWith(owner);
    await actAs(owner);
    const id = Number((await mk(ws.id)).body.id);
    expect(await userUsed(owner.id)).toBe(0);
    const big = { ...cells, rawText: "x".repeat(5000) };
    await save(id, big);
    const first = await userUsed(owner.id);
    expect(first).toBeGreaterThanOrEqual(bytes(big));
    expect(first).toBeLessThan(bytes(big) + 200);
    await save(id, { ...cells, rawText: "x".repeat(10000) });
    expect(await userUsed(owner.id)).toBeGreaterThan(first + 4900);
    await save(id, cells);
    expect(await userUsed(owner.id)).toBeLessThan(bytes(cells) + 200);
    await save(id, cells); // the same again changes nothing
    const steady = await userUsed(owner.id);
    await save(id, cells);
    expect(await userUsed(owner.id)).toBe(steady);
    expect((await run(() => deleteFile(req("/x", { method: "DELETE" }), ctx({ id })))).status).toBe(200);
    expect(await userUsed(owner.id)).toBe(0);
  });

  it("DS-11b a dataset counts for the person who made it (as pictures do), and deleting the workspace around it gives the space back to them", async () => {
    const owner = await makeUser(); const editor = await makeUser(); const ws = await workspaceWith(owner);
    await grant(ws.id, "user", editor.id, "edit");
    const folder = await makeFile(owner, { fileTypeId: "Folder", parentId: ws.id });
    await actAs(editor);
    const id = Number((await mk(folder.id)).body.id);
    await save(id, { ...cells, rawText: "y".repeat(3000) });
    expect(await userUsed(owner.id)).toBe(0);
    expect(await userUsed(editor.id)).toBeGreaterThan(3000);
    await actAs(owner);
    expect((await run(() => deleteFile(req("/x", { method: "DELETE" }), ctx({ id: ws.id })))).status).toBe(200);
    expect(await userUsed(editor.id)).toBe(0);
  });

  it("DS-11c on a Business team the data counts in the team's pool, and stays there if the owner leaves the team", async () => {
    const owner = await makeUser(); const member = await makeUser(); const ws = await workspaceWith(member);
    const team = await makeTeam(owner, [member]);
    await db.team.update({ where: { id: team.id }, data: { tier: "business" } });
    await actAs(member);
    const id = Number((await mk(ws.id)).body.id);
    await save(id, { ...cells, rawText: "z".repeat(2000) });
    const inTeam = await teamUsed(team.id);
    expect(inTeam).toBeGreaterThan(2000);
    expect(await userUsed(member.id)).toBe(0);
    await db.teamMember.deleteMany({ where: { teamId: team.id, userId: member.id } });
    await save(id, { ...cells, rawText: "z".repeat(4000) });
    expect(await teamUsed(team.id)).toBeGreaterThan(inTeam + 1900);
    expect(await userUsed(member.id)).toBe(0);
    await run(() => deleteFile(req("/x", { method: "DELETE" }), ctx({ id })));
    expect(await teamUsed(team.id)).toBe(0);
  });

  it("DS-11d a save cannot choose or erase which pool the file is counted in", async () => {
    const owner = await makeUser(); const ws = await workspaceWith(owner);
    const other = await makeTeam(await makeUser(), []);
    await actAs(owner);
    const id = Number((await mk(ws.id)).body.id);
    await save(id, { ...cells, storageTeamId: other.id });
    expect(await teamUsed(other.id)).toBe(0);
    expect((await readData(id)).storageTeamId).toBeUndefined();
    expect(await userUsed(owner.id)).toBeGreaterThan(0);
  });
});
