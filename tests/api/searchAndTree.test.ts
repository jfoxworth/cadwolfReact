// Search and the AI's reading tools only show what the person may view (PERM-81, PERM-82); creating
// at the same moment (WS-11); storage when a folder with pictures is deleted (WS-15).
import { describe, it, expect } from "vitest";
import { NextRequest } from "next/server";
import { db } from "@/utils/db";
import { searchDocuments } from "@/utils/searchEmbeddings";
import { findSimilarPartTreesForChat } from "@/utils/findSimilarPartTrees";
import { findSimilarPartTreeDocuments } from "@/utils/findSimilarPartTreeDocuments";
import { readDocumentForChat } from "@/utils/readDocument";
import { readPartTreeForChat } from "@/utils/readPartTree";
import { POST as createFile } from "@/app/api/file/route";
import { POST as copyFile } from "@/app/api/file/[id]/copy/route";
import { DELETE as deleteFile } from "@/app/api/file/[id]/route";
import { POST as upload } from "@/app/api/upload/route";
import { makeUser, makeFile, grant, setPerm } from "../helpers/factories";
import { actAs } from "../helpers/session";
import { req, run, ctx } from "../helpers/call";

const zeros = `[${new Array(1024).fill(0).join(",")}]`;

/** A document with one block of text, indexed for search, as saving it would. */
async function indexed(owner: { id: number }, name: string, text: string, over: Record<string, unknown> = {}) {
  const doc = await makeFile(owner, { fileTypeId: "Document", name, ...over });
  const block = await db.component.create({ data: { fileId: doc.id, componentTypeId: 1, order: 0, itemid: `i-${doc.id}`, content: JSON.stringify({ _v2: true, text }) } });
  await db.$executeRawUnsafe(`INSERT INTO block_embeddings (component_id, file_id, chunk_index, chunk_text, embedding) VALUES (${block.id}, ${doc.id}, 0, '${text}', '${zeros}'::vector)`);
  return doc;
}
async function indexedTree(owner: { id: number }, name: string, over: Record<string, unknown> = {}) {
  const tree = await makeFile(owner, { fileTypeId: "PartTree", name, ...over });
  await db.$executeRawUnsafe(`INSERT INTO part_tree_embeddings (file_id, summary_text, embedding) VALUES (${tree.id}, '${name}', '${zeros}'::vector)`);
  return tree;
}
const priv = (id: number) => setPerm(id, { viewPerm: "list", editPerm: "list", adminPerm: "list" });

describe("search", () => {
  it("PERM-81 document search returns only what the person may view, deleted documents never, and the owner gets their own", async () => {
    const owner = await makeUser(); const reader = await makeUser(); const stranger = await makeUser();
    const open = await indexed(owner, "Open doc", "open beam text");
    await setPerm(open.id, { viewPerm: "everyone" });
    const secret = await indexed(owner, "Secret doc", "secret turbine text");
    await priv(secret.id);
    const shared = await indexed(owner, "Shared doc", "shared pump text");
    await priv(shared.id); await grant(shared.id, "user", reader.id, "view");
    const gone = await indexed(owner, "Gone doc", "deleted valve text", { deletedAt: new Date() });
    const names = async (u: { id: number }) => (await searchDocuments(u.id, "text")).map((r) => r.fileName).sort();
    expect(await names(stranger)).toEqual(["Open doc"]);
    expect(await names(reader)).toEqual(["Open doc", "Shared doc"]);
    expect(await names(owner)).toEqual(["Open doc", "Secret doc", "Shared doc"]);
    expect(JSON.stringify(await searchDocuments(stranger.id, "turbine"))).not.toMatch(/turbine|valve/);
    void gone;
  });

  it("PERM-81b similar part trees and similar documents inside a tree leave out what the person may not view", async () => {
    const owner = await makeUser(); const stranger = await makeUser();
    const open = await indexedTree(owner, "Open tree"); await setPerm(open.id, { viewPerm: "everyone" });
    const secret = await indexedTree(owner, "Secret tree"); await priv(secret.id);
    const found = await findSimilarPartTreesForChat(stranger.id, "anything");
    expect(found.candidates.map((c) => c.name)).toEqual(["Open tree"]);
    expect(found.text).not.toMatch(/Secret/);
    expect((await findSimilarPartTreesForChat(owner.id, "anything")).candidates.map((c) => c.name).sort()).toEqual(["Open tree", "Secret tree"]);
    // Inside one tree: the open document is found, the private one is not.
    const tree = await makeFile(owner, { fileTypeId: "PartTree" }); await setPerm(tree.id, { viewPerm: "everyone" });
    const a = await indexed(owner, "Public part", "public text", { parentId: tree.id });
    const b = await indexed(owner, "Private part", "private text", { parentId: tree.id }); await priv(b.id);
    const docs = await findSimilarPartTreeDocuments(stranger.id, tree.id, "text", 5);
    expect(docs.map((d) => d.fileName)).toEqual(["Public part"]);
    void a;
  });
});

describe("what the AI can read", () => {
  it("PERM-82 read_document: refused for a private document, a deleted one and a missing one; shows no deleted block", async () => {
    const owner = await makeUser(); const stranger = await makeUser();
    const doc = await makeFile(owner, { name: "Notes" }); await priv(doc.id);
    await db.component.create({ data: { fileId: doc.id, componentTypeId: 1, order: 0, itemid: "keep", content: JSON.stringify({ _v2: true, text: "kept words" }) } });
    await db.component.create({ data: { fileId: doc.id, componentTypeId: 1, order: 1, itemid: "gone", deletedAt: new Date(), content: JSON.stringify({ _v2: true, text: "removed words" }) } });
    const refused = await readDocumentForChat(doc.id, stranger.id);
    expect(refused).toMatch(/don't have access/);
    expect(refused).not.toMatch(/Notes|kept/);
    const mine = await readDocumentForChat(doc.id, owner.id);
    expect(mine).toMatch(/kept words/);
    expect(mine).not.toMatch(/removed words/);
    await db.file.update({ where: { id: doc.id }, data: { deletedAt: new Date() } });
    expect(await readDocumentForChat(doc.id, owner.id)).not.toMatch(/kept words/);
    expect(await readDocumentForChat(99999999, owner.id)).not.toMatch(/words/);
  });

  it("PERM-82b read_part_tree: refused for a private tree; for a viewable one it leaves out items the person may not view", async () => {
    const owner = await makeUser(); const reader = await makeUser();
    const tree = await makeFile(owner, { fileTypeId: "PartTree", name: "Rocket" });
    await setPerm(tree.id, { viewPerm: "list" }); await grant(tree.id, "user", reader.id, "view");
    const open = await makeFile(owner, { fileTypeId: "Folder", name: "Open system", parentId: tree.id });
    const hidden = await makeFile(owner, { fileTypeId: "Folder", name: "Classified system", parentId: tree.id });
    await priv(hidden.id);
    await makeFile(owner, { fileTypeId: "Document", name: "Classified part", parentId: hidden.id });
    const stranger = await makeUser();
    expect(await readPartTreeForChat(tree.id, stranger.id)).toMatch(/don't have access/);
    const seen = await readPartTreeForChat(tree.id, reader.id);
    expect(seen).toMatch(/Open system/);
    expect(seen).not.toMatch(/Classified/);
    expect(await readPartTreeForChat(tree.id, owner.id)).toMatch(/Classified system/);
    void open;
  });
});

describe("the tree under load", () => {
  it("WS-11 many files created at the same moment are all stored under the right parent, and a delete in the middle leaves no live file under a deleted parent", async () => {
    const owner = await makeUser();
    await actAs(owner);
    const ws = (await run(() => createFile(req("/x", { json: { fileTypeId: "Workspace", name: "W" } })))).body;
    const wsId = Number(ws.id);
    const folder = (await run(() => createFile(req("/x", { json: { fileTypeId: "Folder", name: "F", parentId: wsId } })))).body;
    const folderId = Number(folder.id);
    const jobs: Promise<unknown>[] = [];
    for (let i = 0; i < 15; i++) jobs.push(run(() => createFile(req("/x", { json: { fileTypeId: "Document", name: `D${i}`, parentId: i % 2 ? folderId : wsId } }))));
    jobs.push(run(() => deleteFile(req("/x", { method: "DELETE" }), ctx({ id: folderId }))));
    for (let i = 0; i < 5; i++) jobs.push(run(() => createFile(req("/x", { json: { fileTypeId: "Document", name: `E${i}`, parentId: folderId } }))));
    await Promise.all(jobs);
    const all = await db.file.findMany({ where: { userId: owner.id } });
    const byId = new Map(all.map((f) => [f.id, f]));
    for (const f of all) {
      if (f.parentId !== null) expect(byId.has(f.parentId), `${f.name} has a parent`).toBe(true);
      // No live file may sit under a deleted parent.
      if (f.deletedAt === null && f.parentId !== null) expect(byId.get(f.parentId)!.deletedAt, `${f.name} under a deleted parent`).toBeNull();
    }
    expect(all.filter((f) => f.parentId === wsId && f.name.startsWith("D")).length).toBe(8);
  });

  it("WS-11b files created at the same moment in one folder get different positions", async () => {
    const owner = await makeUser();
    await actAs(owner);
    const ws = Number((await run(() => createFile(req("/x", { json: { fileTypeId: "Workspace", name: "W" } })))).body.id);
    await Promise.all(Array.from({ length: 10 }, (_, i) => run(() => createFile(req("/x", { json: { fileTypeId: "Folder", name: `n${i}`, parentId: ws } })))));
    const orders = (await db.file.findMany({ where: { parentId: ws } })).map((f) => f.order);
    expect(new Set(orders).size).toBe(10);
  });
});

describe("copies at the same moment", () => {
  it("WS-11c copies and new files made at the same moment in one folder all get different positions", async () => {
    const owner = await makeUser();
    const ws = await makeFile(owner, { fileTypeId: "Workspace" });
    const doc = await makeFile(owner, { fileTypeId: "Document", parentId: ws.id, name: "Src" });
    await actAs(owner);
    await Promise.all([
      ...Array.from({ length: 6 }, () => run(() => copyFile(req("/x", { method: "POST" }), ctx({ id: doc.id })))),
      ...Array.from({ length: 4 }, (_, i) => run(() => createFile(req("/x", { json: { fileTypeId: "Folder", name: `n${i}`, parentId: ws.id } })))),
    ]);
    const orders = (await db.file.findMany({ where: { parentId: ws.id } })).map((f) => f.order);
    expect(orders).toHaveLength(11);
    expect(new Set(orders.slice(1)).size).toBe(10);
  });
});

describe("storage", () => {
  const png = () => {
    const fd = new FormData();
    const bytes = new Uint8Array(1000); bytes.set([0x89, 0x50, 0x4e, 0x47], 0);
    fd.set("file", new File([bytes], "p.png", { type: "image/png" }));
    return fd;
  };
  const put = async (parentId: number) => { const fd = png(); fd.set("parentId", String(parentId)); return run(() => upload(new NextRequest("http://localhost:3000/api/upload", { method: "POST", body: fd }))); };
  const used = async (id: number) => Number((await db.user.findUniqueOrThrow({ where: { id } })).storageUsed);

  it("WS-15 pictures in a folder count toward the uploader; deleting the folder (or the workspace) gives the space back; deleting a document in it does not", async () => {
    const pro = await makeUser({ tier: "pro" });
    await actAs(pro);
    const ws = Number((await run(() => createFile(req("/x", { json: { fileTypeId: "Workspace", name: "W" } })))).body.id);
    const folder = Number((await run(() => createFile(req("/x", { json: { fileTypeId: "Folder", name: "F", parentId: ws } })))).body.id);
    const doc = Number((await run(() => createFile(req("/x", { json: { fileTypeId: "Document", name: "D", parentId: folder } })))).body.id);
    expect((await put(folder)).status).toBe(200);
    expect((await put(folder)).status).toBe(200);
    expect(await used(pro.id)).toBe(2000);
    expect((await run(() => deleteFile(req("/x", { method: "DELETE" }), ctx({ id: doc })))).status).toBe(200);
    expect(await used(pro.id)).toBe(2000);
    expect((await run(() => deleteFile(req("/x", { method: "DELETE" }), ctx({ id: folder })))).status).toBe(200);
    expect(await used(pro.id)).toBe(0);
    const folder2 = Number((await run(() => createFile(req("/x", { json: { fileTypeId: "Folder", name: "G", parentId: ws } })))).body.id);
    await put(folder2);
    expect(await used(pro.id)).toBe(1000);
    await run(() => deleteFile(req("/x", { method: "DELETE" }), ctx({ id: ws })));
    expect(await used(pro.id)).toBe(0);
  });
});
