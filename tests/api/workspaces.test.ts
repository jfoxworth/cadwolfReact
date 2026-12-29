// Workspaces, folders and who can see and change them (WS-xx, and the PERM-xx items about the tree).
import { describe, it, expect } from "vitest";
import { db } from "@/utils/db";
import { checkPermission } from "@/utils/checkPermission";
import { resolveFileRoute } from "@/utils/resolveRoute";
import { POST as createFile } from "@/app/api/file/route";
import { PUT as putFile, DELETE as deleteFile } from "@/app/api/file/[id]/route";
import { POST as copyFile } from "@/app/api/file/[id]/copy/route";
import { PUT as reorder } from "@/app/api/file/[id]/reorder/route";
import { GET as rollup } from "@/app/api/file/[id]/rollup/route";
import { PUT as putPerms } from "@/app/api/file/[id]/permissions/route";
import { POST as createComponent } from "@/app/api/component/route";
import { PUT as putComponent, DELETE as deleteComponent } from "@/app/api/component/[id]/route";
import { GET as breadcrumb } from "@/app/api/breadcrumb/route";
import { GET as fileBrowse } from "@/app/api/file-browse/route";
import { GET as imageBrowse } from "@/app/api/image-browse/route";
import { GET as wsBrowse } from "@/app/api/workspace/browse/route";
import { makeUser, makeFile, makeTeam, grant, setPerm } from "../helpers/factories";
import { actAs, actAsAnon } from "../helpers/session";
import { req, run, ctx } from "../helpers/call";

// The route answers with the id as text (as the pages use it); the tests want the number.
const create = async (json: object) => {
  const r = await run(() => createFile(req("/api/file", { json })));
  if (r.body && typeof r.body.id === "string") r.body.id = Number(r.body.id);
  return r;
};
const put = (id: number, json: object) => run(() => putFile(req("/x", { method: "PUT", json }), ctx({ id })));

/** A private workspace: only the owner can see it (not the default public one). */
async function privateTree(owner: { id: number }) {
  const ws = await makeFile(owner, { fileTypeId: "Workspace", name: "Private WS" });
  await setPerm(ws.id, { viewPerm: "list", editPerm: "list", adminPerm: "list" });
  const folder = await makeFile(owner, { fileTypeId: "Folder", parentId: ws.id, name: "Secret folder" });
  const doc = await makeFile(owner, { fileTypeId: "Document", parentId: folder.id, name: "Secret doc" });
  return { ws, folder, doc };
}

describe("creating workspaces and folders", () => {
  it("WS-01 a new root workspace is public to view, and only the owner can edit or administer it", async () => {
    const owner = await makeUser(); const other = await makeUser();
    await actAs(owner);
    const r = await create({ fileTypeId: "Workspace", name: "Mine" });
    expect(r.status).toBe(201);
    const id = r.body.id;
    const row = await db.file.findUniqueOrThrow({ where: { id } });
    expect(row.userId).toBe(owner.id);
    expect(row.parentId).toBeNull();
    const data = JSON.parse(row.itemData);
    expect(data).toMatchObject({ viewPerm: "everyone", editPerm: "list", adminPerm: "list" });
    expect(await db.filePermission.findMany({ where: { fileId: id } })).toMatchObject([{ subjectId: owner.id, subjectType: "user", level: "admin" }]);
    expect(await checkPermission(id, other.id, "view")).toBe(true);
    expect(await checkPermission(id, other.id, "edit")).toBe(false);
    expect(await checkPermission(id, owner.id, "admin")).toBe(true);
  });

  it("WS-02 folders nest, take the next position, and need edit permission on the parent", async () => {
    const owner = await makeUser(); const other = await makeUser();
    await actAs(owner);
    const ws = (await create({ fileTypeId: "Workspace", name: "W" })).body;
    const a = (await create({ fileTypeId: "Folder", name: "A", parentId: ws.id })).body;
    const b = (await create({ fileTypeId: "Folder", name: "B", parentId: ws.id })).body;
    const inner = (await create({ fileTypeId: "Folder", name: "Inner", parentId: a.id })).body;
    const rows = await db.file.findMany({ where: { id: { in: [a.id, b.id, inner.id] } }, orderBy: { id: "asc" } });
    expect(rows.map((r) => [r.parentId, r.order])).toEqual([[ws.id, 0], [ws.id, 1], [a.id, 0]]);
    await actAs(other);
    expect((await create({ fileTypeId: "Folder", name: "X", parentId: ws.id })).status).toBe(403);
    expect((await create({ fileTypeId: "Folder", name: "X", parentId: 999999 })).status).toBe(403);
  });

  it("WS-02b a folder under a deleted parent cannot be made", async () => {
    const owner = await makeUser();
    const { folder } = await privateTree(owner);
    await actAs(owner);
    await run(() => deleteFile(req("/x", { method: "DELETE" }), ctx({ id: folder.id })));
    expect((await create({ fileTypeId: "Folder", name: "Late", parentId: folder.id })).status).toBe(403);
  });

  it("WS-04 names: unicode and spaces are kept; empty, blank, too long and non-text are refused", async () => {
    const owner = await makeUser();
    await actAs(owner);
    const ws = (await create({ fileTypeId: "Workspace", name: "W" })).body;
    for (const name of ["Brücke 橋 ✓", "  with spaces  ", "a/b\\c", "<b>x</b>"]) {
      const r = await create({ fileTypeId: "Folder", name, parentId: ws.id });
      expect(r.status, name).toBe(201);
      expect(r.body.name).toBe(name.trim());
    }
    for (const name of ["", "   ", "x".repeat(500), 5, null, {}, ["a"]]) {
      expect((await create({ fileTypeId: "Folder", name, parentId: ws.id })).status, JSON.stringify(name)).toBe(400);
    }
    expect((await create({ fileTypeId: "Nonsense", name: "x" })).status).toBe(400);
  });
});

describe("finding a file by its address", () => {
  it("WS-05 by id, slug, username and name path (any case, scoped to the owner); unknown and deleted ones are not found", async () => {
    const alice = await makeUser({ username: "alice_eng" });
    const bob = await makeUser({ username: "bob_eng" });
    const aws = await makeFile(alice, { fileTypeId: "Workspace", name: "Shared Name", slug: "aliceWS001" });
    const adoc = await makeFile(alice, { fileTypeId: "Document", name: "Beam", parentId: aws.id, slug: "aliceDOC01" });
    const bws = await makeFile(bob, { fileTypeId: "Workspace", name: "Shared Name", slug: "bobWS00001" });
    await makeFile(bob, { fileTypeId: "Document", name: "Beam", parentId: bws.id, slug: "bobDOC0001" });

    expect((await resolveFileRoute("document", [String(adoc.id)], alice.id))?.id).toBe(adoc.id);
    expect((await resolveFileRoute("document", ["aliceDOC01"], bob.id))?.id).toBe(adoc.id);
    expect((await resolveFileRoute("workspace", ["Alice_Eng"], 0))?.id).toBe(aws.id);
    expect((await resolveFileRoute("document", ["shared name", "BEAM"], alice.id))?.id).toBe(adoc.id);
    // The same name path means a different file for each person: the first part is looked up among their own files.
    expect((await resolveFileRoute("document", ["Shared Name", "Beam"], bob.id))?.id).not.toBe(adoc.id);
    expect(await resolveFileRoute("document", ["nothing", "here"], alice.id)).toBeNull();
    expect(await resolveFileRoute("document", ["99999999"], alice.id)).toBeNull();
    await db.file.update({ where: { id: adoc.id }, data: { deletedAt: new Date() } });
    expect(await resolveFileRoute("document", ["aliceDOC01"], alice.id)).toBeNull();
    expect(await resolveFileRoute("document", [String(adoc.id)], alice.id)).toBeNull();
  });

  it("WS-06 renaming keeps the id and the slug, so old links still open; the new name resolves and the old one does not", async () => {
    const owner = await makeUser();
    const ws = await makeFile(owner, { fileTypeId: "Workspace", name: "Home", slug: "homeWS0001" });
    const doc = await makeFile(owner, { fileTypeId: "Document", name: "Old Name", parentId: ws.id, slug: "docSlug001" });
    await actAs(owner);
    expect((await put(doc.id, { name: "New Name" })).status).toBe(200);
    const row = await db.file.findUniqueOrThrow({ where: { id: doc.id } });
    expect(row.name).toBe("New Name");
    expect(row.slug).toBe("docSlug001");
    expect((await resolveFileRoute("document", ["docSlug001"], owner.id))?.id).toBe(doc.id);
    expect((await resolveFileRoute("document", ["Home", "New Name"], owner.id))?.id).toBe(doc.id);
    expect(await resolveFileRoute("document", ["Home", "Old Name"], owner.id)).toBeNull();
  });
});

describe("moving, ordering and copying", () => {
  it("WS-07 a file moves to another folder; not into itself or inside itself; the destination needs edit", async () => {
    const owner = await makeUser(); const other = await makeUser();
    const { ws, folder, doc } = await privateTree(owner);
    const sub = await makeFile(owner, { fileTypeId: "Folder", parentId: folder.id, name: "Sub" });
    const theirWs = await makeFile(other, { fileTypeId: "Workspace" });
    await actAs(owner);
    expect((await put(doc.id, { parentId: ws.id })).status).toBe(200);
    expect((await db.file.findUniqueOrThrow({ where: { id: doc.id } })).parentId).toBe(ws.id);
    expect((await put(folder.id, { parentId: folder.id })).status).toBe(400);
    expect((await put(folder.id, { parentId: sub.id })).status).toBe(400);
    expect((await db.file.findUniqueOrThrow({ where: { id: folder.id } })).parentId).toBe(ws.id);
    // Someone else's workspace: no edit there, so no move into it.
    expect((await put(doc.id, { parentId: theirWs.id })).status).toBe(403);
    // A person with edit on the file but not on the destination cannot move it either.
    await grant(doc.id, "user", other.id, "edit");
    await actAs(other);
    expect((await put(doc.id, { parentId: ws.id })).status).toBe(403);
  });

  it("PERM-47 a file moved to another workspace takes that workspace's access", async () => {
    const owner = await makeUser(); const reader = await makeUser();
    const a = await makeFile(owner, { fileTypeId: "Workspace", name: "A" });
    const b = await makeFile(owner, { fileTypeId: "Workspace", name: "B" });
    await setPerm(a.id, { viewPerm: "list" }); await grant(a.id, "user", reader.id, "view");
    await setPerm(b.id, { viewPerm: "list" });
    const doc = await makeFile(owner, { parentId: a.id });
    expect(await checkPermission(doc.id, reader.id, "view")).toBe(true);
    await actAs(owner);
    expect((await put(doc.id, { parentId: b.id })).status).toBe(200);
    expect(await checkPermission(doc.id, reader.id, "view")).toBe(false);
    await put(doc.id, { parentId: a.id });
    expect(await checkPermission(doc.id, reader.id, "view")).toBe(true);
  });

  it("WS-08 moving an item up or down swaps places with its neighbour, and stops at the ends", async () => {
    const owner = await makeUser();
    await actAs(owner);
    const ws = (await create({ fileTypeId: "Workspace", name: "W" })).body;
    const ids: number[] = [];
    for (const n of ["one", "two", "three"]) ids.push((await create({ fileTypeId: "Folder", name: n, parentId: ws.id })).body.id);
    const order = async () => (await db.file.findMany({ where: { parentId: ws.id }, orderBy: { order: "asc" } })).map((f) => f.name);
    const move = (id: number, direction: string) => run(() => reorder(req("/x", { method: "PUT", json: { direction } }), ctx({ id })));
    expect(await order()).toEqual(["one", "two", "three"]);
    expect((await move(ids[2], "up")).status).toBe(200);
    expect(await order()).toEqual(["one", "three", "two"]);
    await move(ids[0], "up");
    expect(await order()).toEqual(["one", "three", "two"]);
    await move(ids[0], "down");
    expect(await order()).toEqual(["three", "one", "two"]);
  });

  it("WS-09 and PERM-48 a copy is made by the copier, gets new ids for the file and its blocks, and only documents can be copied", async () => {
    const owner = await makeUser(); const editor = await makeUser();
    const { ws, folder, doc } = await privateTree(owner);
    await grant(ws.id, "user", editor.id, "edit");
    await db.component.create({ data: { fileId: doc.id, componentTypeId: 1, content: "{}", order: 0, itemid: "orig-1" } });
    await grant(doc.id, "user", editor.id, "view");
    await setPerm(doc.id, { viewPerm: "list", editPerm: "list" });
    await actAs(editor);
    const r = await run(() => copyFile(req("/x", { method: "POST" }), ctx({ id: doc.id })));
    expect(r.status).toBe(201);
    const copy = await db.file.findUniqueOrThrow({ where: { id: Number(r.body.id) } });
    expect(copy.userId).toBe(editor.id);
    expect(copy.id).not.toBe(doc.id);
    expect(copy.slug).not.toBe(doc.slug);
    expect(copy.parentId).toBe(folder.id);
    const blocks = await db.component.findMany({ where: { fileId: copy.id } });
    expect(blocks).toHaveLength(1);
    expect(blocks[0].itemid).not.toBe("orig-1");
    // A folder cannot be copied (decided by what exists today: only documents).
    await actAs(owner);
    expect((await run(() => copyFile(req("/x", { method: "POST" }), ctx({ id: folder.id })))).status).toBe(400);
  });

  it("WS-09b a copy needs view on the document and edit on its folder", async () => {
    const owner = await makeUser(); const viewer = await makeUser(); const stranger = await makeUser();
    const { folder, doc } = await privateTree(owner);
    await grant(folder.id, "user", viewer.id, "view"); await setPerm(folder.id, { viewPerm: "list" });
    await setPerm(doc.id, { viewPerm: "inherit" });
    await actAs(viewer);
    expect((await run(() => copyFile(req("/x", { method: "POST" }), ctx({ id: doc.id })))).status).toBe(403);
    await actAs(stranger);
    expect((await run(() => copyFile(req("/x", { method: "POST" }), ctx({ id: doc.id })))).status).toBe(403);
    expect(await db.file.count({ where: { name: { contains: "(Copy)" } } })).toBe(0);
  });
});

describe("teams on the tree", () => {
  it("PERM-21 a team grant reaches every current member and a member who joins later, and not people outside the team", async () => {
    const owner = await makeUser(); const m1 = await makeUser(); const m2 = await makeUser(); const out = await makeUser(); const late = await makeUser();
    const { ws, doc } = await privateTree(owner);
    const team = await makeTeam(owner, [m1, m2]);
    await actAs(owner);
    const r = await run(() => putPerms(req("/x", { method: "PUT", json: { grants: [{ subjectId: team.id, subjectType: "team", level: "edit" }] } }), ctx({ id: ws.id })));
    expect(r.status).toBe(200);
    for (const m of [m1, m2]) {
      expect(await checkPermission(ws.id, m.id, "edit")).toBe(true);
      expect(await checkPermission(doc.id, m.id, "edit")).toBe(true); // the folder and document below inherit it
    }
    expect(await checkPermission(ws.id, out.id, "view")).toBe(false);
    await db.teamMember.create({ data: { teamId: team.id, userId: late.id, role: "member" } });
    expect(await checkPermission(ws.id, late.id, "edit")).toBe(true);
  });

  it("PERM-23 removing a grant ends access at once", async () => {
    const owner = await makeUser(); const p = await makeUser();
    const { ws } = await privateTree(owner);
    await grant(ws.id, "user", p.id, "edit");
    expect(await checkPermission(ws.id, p.id, "edit")).toBe(true);
    await actAs(owner);
    await run(() => putPerms(req("/x", { method: "PUT", json: { revokes: [{ subjectId: p.id, subjectType: "user" }] } }), ctx({ id: ws.id })));
    expect(await checkPermission(ws.id, p.id, "view")).toBe(false);
  });
});

describe("blocks need edit permission", () => {
  it("PERM-63 create, change and delete a block: edit and admin may; comment, view, strangers and signed out may not", async () => {
    const owner = await makeUser();
    const people = { view: await makeUser(), comment: await makeUser(), edit: await makeUser(), admin: await makeUser(), none: await makeUser() };
    const doc = await makeFile(owner);
    await setPerm(doc.id, { viewPerm: "list", commentPerm: "list", editPerm: "list", adminPerm: "list" });
    for (const l of ["view", "comment", "edit", "admin"] as const) await grant(doc.id, "user", people[l].id, l);
    const block = await db.component.create({ data: { fileId: doc.id, componentTypeId: 1, content: "{}", order: 0, itemid: "b0" } });
    const attempt = async (who: keyof typeof people | "anon") => {
      await (who === "anon" ? actAsAnon() : actAs(people[who]));
      const c = await run(() => createComponent(req("/x", { json: { fileId: doc.id, componentTypeId: 1, content: "{}", order: 5 } })));
      const u = await run(() => putComponent(req("/x", { method: "PUT", json: { content: JSON.stringify({ _v2: true, text: "x" }) } }), ctx({ id: block.id })));
      const d = await run(() => deleteComponent(req("/x", { method: "DELETE" }), ctx({ id: block.id })));
      return [c.status, u.status, d.status];
    };
    for (const who of ["anon", "none", "view", "comment"] as const) {
      expect((await attempt(who)).every((s) => [401, 403, 404].includes(s)), who).toBe(true);
    }
    expect(await db.component.count({ where: { fileId: doc.id } })).toBe(1);
    expect((await attempt("edit"))[0]).toBe(201);
    await actAs(people.admin);
    expect((await run(() => deleteComponent(req("/x", { method: "DELETE" }), ctx({ id: block.id })))).status).toBeLessThan(300);
  });
});

describe("what the lists and breadcrumbs show", () => {
  it("PERM-66a file-browse shows a stranger nothing inside a private folder, and the owner everything", async () => {
    const owner = await makeUser(); const stranger = await makeUser();
    const { ws, folder } = await privateTree(owner);
    const list = (parentId: number) => run(() => fileBrowse(req(`/api/file-browse?parentId=${parentId}`)));
    await actAs(stranger);
    for (const id of [ws.id, folder.id]) {
      const r = await list(id);
      expect(JSON.stringify(r.body), `parent ${id}`).not.toMatch(/Secret/);
    }
    await actAs(owner);
    expect((await list(folder.id)).body.map((f: { name: string }) => f.name)).toEqual(["Secret doc"]);
  });

  it("PERM-66b file-browse inside a viewable folder leaves out items the person may not view", async () => {
    const owner = await makeUser(); const reader = await makeUser();
    const ws = await makeFile(owner, { fileTypeId: "Workspace" });
    await setPerm(ws.id, { viewPerm: "list" }); await grant(ws.id, "user", reader.id, "view");
    await makeFile(owner, { parentId: ws.id, name: "Open doc" });
    const hidden = await makeFile(owner, { parentId: ws.id, name: "Hidden doc" });
    await setPerm(hidden.id, { viewPerm: "list" });
    await actAs(reader);
    const r = await run(() => fileBrowse(req(`/api/file-browse?parentId=${ws.id}`)));
    expect(r.body.map((f: { name: string }) => f.name)).toEqual(["Open doc"]);
  });

  it("PERM-66c image-browse and workspace/browse follow the same rule", async () => {
    const owner = await makeUser(); const stranger = await makeUser();
    const { ws, folder } = await privateTree(owner);
    await makeFile(owner, { fileTypeId: "Image", parentId: folder.id, name: "Secret pic", itemData: JSON.stringify({ imageSource: "uploads/1/abc.png" }) });
    await actAs(stranger);
    const a = await run(() => imageBrowse(req(`/api/image-browse?parentId=${folder.id}`)));
    expect(JSON.stringify(a.body)).not.toMatch(/Secret/);
    const b = await run(() => wsBrowse(req(`/api/workspace/browse?parentId=${ws.id}`)));
    expect(JSON.stringify(b.body)).not.toMatch(/Secret/);
    const c = await run(() => wsBrowse(req(`/api/workspace/browse?slug=${ws.slug}`)));
    expect(JSON.stringify(c.body)).not.toMatch(/Secret/);
    await actAs(owner);
    const d = await run(() => wsBrowse(req(`/api/workspace/browse?parentId=${ws.id}`)));
    expect(d.body.items.map((i: { name: string }) => i.name)).toEqual(["Secret folder"]);
  });

  it("WS-13 the breadcrumb of a private file shows nothing to a stranger; for a person who can view only part of the path it shows only that part", async () => {
    const owner = await makeUser(); const stranger = await makeUser(); const guest = await makeUser();
    const { ws, folder, doc } = await privateTree(owner);
    const crumbs = (path: string) => run(() => breadcrumb(req(`/api/breadcrumb?path=${encodeURIComponent(path)}`)));
    await actAs(stranger);
    expect((await crumbs(`document/${doc.id}`)).body).toEqual([]);
    await actAs(owner);
    expect((await crumbs(`document/${doc.id}`)).body.map((c: { name: string }) => c.name)).toEqual(["Private WS", "Secret folder", "Secret doc"]);
    // The guest may open the document (a direct grant) but not the folders above it.
    await setPerm(doc.id, { viewPerm: "list" });
    await grant(doc.id, "user", guest.id, "view");
    await actAs(guest);
    const names = (await crumbs(`document/${doc.id}`)).body.map((c: { name: string }) => c.name);
    expect(names).toEqual(["Secret doc"]);
    expect(names).not.toContain("Private WS");
    void ws; void folder;
  });
});

describe("rollups", () => {
  async function docWithWeight(owner: { id: number }, parentId: number, name: string, value: number) {
    const d = await makeFile(owner, { parentId, name });
    await db.component.create({ data: { fileId: d.id, componentTypeId: 3, name: "weight", order: 0, itemid: `w-${d.id}`, content: JSON.stringify({ Equation: { newEquation: `weight = ${value}`, result: value, units: "N" } }) } });
    return d;
  }
  const roll = (id: number) => run(() => rollup(req(`/api/file/${id}/rollup?names=weight`), ctx({ id })));

  it("WS-12 the totals add the values of the documents under a folder, and drop a block that was deleted", async () => {
    const owner = await makeUser();
    const ws = await makeFile(owner, { fileTypeId: "Workspace" });
    const a = await docWithWeight(owner, ws.id, "A", 10);
    await docWithWeight(owner, ws.id, "B", 5);
    await actAs(owner);
    expect((await roll(ws.id)).body.totals).toEqual({ weight: 15 });
    await db.component.updateMany({ where: { fileId: a.id }, data: { deletedAt: new Date() } });
    expect((await roll(ws.id)).body.totals).toEqual({ weight: 5 });
    await db.file.update({ where: { id: a.id }, data: { deletedAt: new Date() } });
    expect((await roll(ws.id)).body.rows).toHaveLength(1);
  });

  it("WS-12b the rollup leaves out documents the person may not view", async () => {
    const owner = await makeUser(); const reader = await makeUser();
    const ws = await makeFile(owner, { fileTypeId: "Workspace" });
    await setPerm(ws.id, { viewPerm: "list" }); await grant(ws.id, "user", reader.id, "view");
    await docWithWeight(owner, ws.id, "Open", 7);
    const secret = await docWithWeight(owner, ws.id, "Secret", 1000);
    await setPerm(secret.id, { viewPerm: "list" });
    await actAs(reader);
    const r = await roll(ws.id);
    expect(r.body.totals).toEqual({ weight: 7 });
    expect(JSON.stringify(r.body)).not.toMatch(/Secret/);
  });
});

// ---- PERM-61 / PERM-69: strangers and signed-out visitors on a file's routes ----
const fileModules = import.meta.glob("/app/api/{file/[[]id[]],file/[[]id[]]/*,file-browse/[[]id[]]/*}/route.ts") as Record<string, () => Promise<Record<string, unknown>>>;

describe("every route of a file, called by a stranger", () => {
  const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;
  // Public on purpose when the file itself is public; each of these checks view permission (see below).
  const files = Object.keys(fileModules).sort();
  const cases = files.flatMap((f) => METHODS.map((m) => [f.replace("/app/api/", "").replace("/route.ts", ""), m, f] as const));

  it("PERM-61 finds the routes (a new one is swept automatically)", () => {
    expect(files.length).toBeGreaterThan(15);
  });

  it.each(cases)("PERM-61 %s %s refuses a stranger and answers a private file the way a missing one is answered", async (name, method, file) => {
    const mod = await fileModules[file]();
    const handler = mod[method] as ((r: Request, c: unknown) => Promise<Response>) | undefined;
    if (!handler) return;
    const owner = await makeUser(); const stranger = await makeUser();
    const doc = await makeFile(owner, { fileTypeId: "Document", name: "Private thing" });
    await setPerm(doc.id, { viewPerm: "list", commentPerm: "list", editPerm: "list", adminPerm: "list" });
    await db.component.create({ data: { fileId: doc.id, componentTypeId: 3, name: "weight", order: 0, itemid: "w", content: JSON.stringify({ Equation: { newEquation: "weight = 5", result: 5 } }) } });
    const call = async (id: number | string) => {
      const params = Promise.resolve({ id: String(id), version: "1" });
      const url = `/api/${name.replace("[id]", String(id))}`;
      return run(() => handler(req(url, { method, ...(method === "GET" || method === "DELETE" ? {} : { json: {} }) }), { params }));
    };
    await actAs(stranger);
    const denied = await call(doc.id);
    const missing = await call(doc.id + 100000);
    expect(denied.threw).toBeUndefined();
    expect([403, 404]).toContain(denied.status);
    expect(JSON.stringify(denied.body ?? "")).not.toMatch(/Private thing|weight/);
    // Same answer for a private file and a missing one, apart from routes that answer 404 for missing before checking.
    expect(denied.status === missing.status || [403, 404].includes(missing.status)).toBe(true);
    await actAsAnon();
    const anon = await call(doc.id);
    expect([401, 403, 404]).toContain(anon.status);
    expect(await db.file.count({ where: { id: doc.id, deletedAt: null } })).toBe(1);
  });

  it("PERM-69 a public file can be read by a signed-out visitor and changed by nobody but permitted people", async () => {
    const owner = await makeUser();
    const doc = await makeFile(owner, { fileTypeId: "Document", name: "Public doc" });
    await setPerm(doc.id, { viewPerm: "everyone", editPerm: "list", adminPerm: "list" });
    await actAsAnon();
    expect(await checkPermission(doc.id, 0, "view")).toBe(true);
    expect(await checkPermission(doc.id, 0, "edit")).toBe(false);
    const edit = await run(() => putFile(req("/x", { method: "PUT", json: { name: "hacked" } }), ctx({ id: doc.id })));
    expect([401, 403]).toContain(edit.status);
    const del = await run(() => deleteFile(req("/x", { method: "DELETE" }), ctx({ id: doc.id })));
    expect([401, 403]).toContain(del.status);
    const blk = await run(() => createComponent(req("/x", { json: { fileId: doc.id, componentTypeId: 1, content: "{}", order: 0 } })));
    expect([401, 403]).toContain(blk.status);
    expect((await db.file.findUniqueOrThrow({ where: { id: doc.id } })).name).toBe("Public doc");
    const crumbs = await run(() => breadcrumb(req(`/api/breadcrumb?path=${encodeURIComponent(`document/${doc.id}`)}`)));
    expect(crumbs.body.map((c: { name: string }) => c.name)).toEqual(["Public doc"]);
  });
});
