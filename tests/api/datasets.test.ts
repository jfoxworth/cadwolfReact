// Datasets in the app are File rows of type "Dataset", edited through /api/file (the dataset page and
// DatasetEdit use that). The older /api/dataset and /api/datapoint routes use a separate table that no
// screen calls; they are tested as "legacy" at the bottom.
import { describe, it, expect } from "vitest";
import { db } from "@/utils/db";
import { POST as createFile } from "@/app/api/file/route";
import { PUT as putFile, DELETE as deleteFile } from "@/app/api/file/[id]/route";
import { GET as importsGet, POST as importsPost } from "@/app/api/dataset-import/route";
import { POST as legacyCreate } from "@/app/api/dataset/route";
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
    expect((await run(() => importsPost(req("/x", { json: { fileId: doc.id, datasetId: 1, datasetName: "d" } })))).status).toBe(201);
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
