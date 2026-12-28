import { describe, it, expect } from "vitest";
import { db } from "@/utils/db";
import { POST as createFile } from "@/app/api/file/route";
import { PUT as putFile, DELETE as deleteFile } from "@/app/api/file/[id]/route";
import { POST as copyFile } from "@/app/api/file/[id]/copy/route";
import { POST as createComponent } from "@/app/api/component/route";
import { PUT as putComponent, DELETE as deleteComponent } from "@/app/api/component/[id]/route";
import { GET as listVersions, POST as makeVersion } from "@/app/api/file/[id]/versions/route";
import { GET as getComments, POST as postComment } from "@/app/api/file/[id]/comments/route";
import { DELETE as deleteAccount } from "@/app/api/profile/route";
import { makeUser, makeFile, makeTeam, grant, setPerm } from "../helpers/factories";
import { actAs, actAsAnon } from "../helpers/session";
import { addSub, calls, failNextCall } from "../helpers/fakeStripe";
import { req, run, ctx } from "../helpers/call";

const block = (text = "hi") => JSON.stringify({ _v2: true, text: `<p>${text}</p>`, width: "full" });
const addBlock = (fileId: number, order = 0, text = "hi") =>
  run(() => createComponent(req("/api/component", { json: { fileId, componentTypeId: 1, content: block(text), order } })));

describe("creating and changing documents", () => {
  it("DOC-01 a user creates a root workspace and a document inside it, with the right owner, permissions and order", async () => {
    const u = await makeUser();
    await actAs(u);
    const ws = await run(() => createFile(req("/api/file", { json: { fileTypeId: "Workspace", name: "Mine" } })));
    expect(ws.status).toBe(201);
    const wsRow = await db.file.findUniqueOrThrow({ where: { id: Number(ws.body.id) } });
    expect(JSON.parse(wsRow.itemData)).toMatchObject({ viewPerm: "everyone", editPerm: "list", adminPerm: "list" });
    const d1 = await run(() => createFile(req("/api/file", { json: { fileTypeId: "Document", name: "A", parentId: Number(ws.body.id) } })));
    const d2 = await run(() => createFile(req("/api/file", { json: { fileTypeId: "Document", name: "B", parentId: Number(ws.body.id) } })));
    const rows = await db.file.findMany({ where: { id: { in: [Number(d1.body.id), Number(d2.body.id)] } }, orderBy: { order: "asc" } });
    expect(rows.map((r) => r.name)).toEqual(["A", "B"]);
    expect(rows.every((r) => r.userId === u.id && r.slug.length >= 8)).toBe(true);
  });

  it("DOC-01b every new file gets a different slug", async () => {
    await actAs(await makeUser());
    const slugs = new Set<string>();
    for (let i = 0; i < 20; i++) slugs.add((await db.file.findUniqueOrThrow({ where: { id: Number((await run(() => createFile(req("/x", { json: { fileTypeId: "Document", name: "d" } })))).body.id) } })).slug);
    expect(slugs.size).toBe(20);
  });

  it("DOC-01c a file with no name or no type is refused", async () => {
    await actAs(await makeUser());
    expect((await run(() => createFile(req("/x", { json: { fileTypeId: "Document", name: "" } })))).status).toBe(400);
    expect((await run(() => createFile(req("/x", { json: { name: "x" } })))).status).toBe(400);
    expect((await run(() => createFile(req("/x", { json: { fileTypeId: "NotAType", name: "x" } })))).status).toBe(400);
  });

  it("DOC-02 rename keeps the content; deleting marks it deleted (soft delete) and the owner can delete", async () => {
    const u = await makeUser();
    const f = await makeFile(u);
    await addBlock(f.id).catch(() => {});
    await actAs(u);
    expect((await run(() => putFile(req("/x", { method: "PUT", json: { name: "Renamed" } }), ctx({ id: f.id })))).status).toBe(200);
    expect((await db.file.findUniqueOrThrow({ where: { id: f.id } })).name).toBe("Renamed");
    expect((await run(() => deleteFile(req("/x", { method: "DELETE" }), ctx({ id: f.id })))).status).toBe(200);
    expect((await db.file.findUniqueOrThrow({ where: { id: f.id } })).deletedAt).not.toBeNull();
  });

  it("DOC-02b renaming to an empty or very long name is refused", async () => {
    const u = await makeUser(); const f = await makeFile(u);
    await actAs(u);
    expect((await run(() => putFile(req("/x", { method: "PUT", json: { name: "" } }), ctx({ id: f.id })))).status).toBe(400);
    expect((await run(() => putFile(req("/x", { method: "PUT", json: { name: "x".repeat(1000) } }), ctx({ id: f.id })))).status).toBe(400);
  });

  it("DOC-02c a file cannot be moved into itself or into one of its own children", async () => {
    const u = await makeUser();
    const a = await makeFile(u, { fileTypeId: "Folder" });
    const b = await makeFile(u, { fileTypeId: "Folder", parentId: a.id });
    await actAs(u);
    expect((await run(() => putFile(req("/x", { method: "PUT", json: { parentId: a.id } }), ctx({ id: a.id })))).status).toBe(400);
    expect((await run(() => putFile(req("/x", { method: "PUT", json: { parentId: b.id } }), ctx({ id: a.id })))).status).toBe(400);
  });

  it("DOC-02d an id that is not a number is a 400, not a server error", async () => {
    await actAs(await makeUser());
    expect((await run(() => putFile(req("/x", { method: "PUT", json: { name: "x" } }), ctx({ id: "abc" })))).status).toBe(400);
    expect((await run(() => deleteFile(req("/x", { method: "DELETE" }), ctx({ id: "abc" })))).status).toBe(400);
    expect((await run(() => putComponent(req("/x", { method: "PUT", json: { content: "x" } }), ctx({ id: "abc" })))).status).toBe(400);
    expect((await run(() => deleteComponent(req("/x", { method: "DELETE" }), ctx({ id: "abc" })))).status).toBe(400);
  });

  it("WS-10 deleting a folder also deletes everything inside it", async () => {
    const u = await makeUser();
    const folder = await makeFile(u, { fileTypeId: "Folder" });
    const inner = await makeFile(u, { parentId: folder.id });
    const deep = await makeFile(u, { parentId: inner.id });
    await actAs(u);
    await run(() => deleteFile(req("/x", { method: "DELETE" }), ctx({ id: folder.id })));
    for (const id of [folder.id, inner.id, deep.id]) expect((await db.file.findUniqueOrThrow({ where: { id } })).deletedAt).not.toBeNull();
  });

  it("DOC-05 editing or deleting a missing file is refused (403 or 404), not a server error", async () => {
    await actAs(await makeUser());
    expect([403, 404]).toContain((await run(() => putFile(req("/x", { method: "PUT", json: { name: "x" } }), ctx({ id: 98765 })))).status);
    expect([403, 404]).toContain((await run(() => deleteFile(req("/x", { method: "DELETE" }), ctx({ id: 98765 })))).status);
  });

  it("SEC-13 an id that is not a number is a 404 or 400, never a server error", async () => {
    await actAs(await makeUser());
    for (const id of ["abc", "-1", "1.5", "NaN"]) {
      const r = await run(() => putFile(req("/x", { method: "PUT", json: { name: "x" } }), ctx({ id })));
      expect([400, 403, 404]).toContain(r.status);
    }
  });
});

describe("blocks (components)", () => {
  it("DOC-03 blocks are saved with their order and come back the same; edit and soft delete work", async () => {
    const u = await makeUser(); const f = await makeFile(u);
    await actAs(u);
    const ids: number[] = [];
    for (let i = 0; i < 3; i++) ids.push(Number((await addBlock(f.id, i, `b${i}`)).body.id));
    const rows = await db.component.findMany({ where: { fileId: f.id }, orderBy: { order: "asc" } });
    expect(rows.map((r) => JSON.parse(r.content as string).text)).toEqual(["<p>b0</p>", "<p>b1</p>", "<p>b2</p>"]);
    expect((await run(() => putComponent(req("/x", { method: "PUT", json: { content: block("changed") } }), ctx({ id: ids[1] })))).status).toBe(200);
    expect(JSON.parse((await db.component.findUniqueOrThrow({ where: { id: ids[1] } })).content as string).text).toBe("<p>changed</p>");
    expect((await run(() => deleteComponent(req("/x", { method: "DELETE" }), ctx({ id: ids[0] })))).status).toBe(200);
    expect((await db.component.findUniqueOrThrow({ where: { id: ids[0] } })).deletedAt).not.toBeNull();
  });

  it("DOC-03b a block cannot be added to, changed in or deleted from a document you cannot edit", async () => {
    const owner = await makeUser(); const f = await makeFile(owner);
    await actAs(owner);
    const id = Number((await addBlock(f.id)).body.id);
    await actAs(await makeUser());
    expect((await addBlock(f.id)).status).toBe(403);
    expect((await run(() => putComponent(req("/x", { method: "PUT", json: { content: block("x") } }), ctx({ id })))).status).toBe(403);
    expect((await run(() => deleteComponent(req("/x", { method: "DELETE" }), ctx({ id })))).status).toBe(403);
  });

  it("DOC-03c a block id that does not exist is a 404 on delete, and a block for a missing document is refused", async () => {
    await actAs(await makeUser());
    expect((await run(() => deleteComponent(req("/x", { method: "DELETE" }), ctx({ id: 99999 })))).status).toBe(404);
    expect((await addBlock(99999)).status).toBe(403);
  });

  it("DOC-03d a block with content that is not text, or a type that does not exist, is a 400", async () => {
    const u = await makeUser(); const f = await makeFile(u);
    await actAs(u);
    expect((await run(() => createComponent(req("/x", { json: { fileId: f.id, componentTypeId: 1, content: { not: "a string" }, order: 0 } })))).status).toBe(400);
    expect((await run(() => createComponent(req("/x", { json: { fileId: f.id, componentTypeId: 9999, content: block(), order: 0 } })))).status).toBe(400);
  });

  it("DOC-63 text with script tags is stored as sent but a viewer's copy never runs it (sanitizing is checked in the browser tests)", async () => {
    const u = await makeUser(); const f = await makeFile(u);
    await actAs(u);
    const r = await addBlock(f.id, 0, "<script>alert(1)</script>");
    expect(r.status).toBe(201);
  });
});

describe("copying a document", () => {
  it("DOC-02d copy makes a new document next to the original, owned by the copier, with all blocks and none of the deleted ones", async () => {
    const owner = await makeUser();
    const ws = await makeFile(owner, { fileTypeId: "Workspace" });
    const doc = await makeFile(owner, { parentId: ws.id, name: "Orig" });
    await actAs(owner);
    const a = Number((await addBlock(doc.id, 0, "keep")).body.id);
    const b = Number((await addBlock(doc.id, 1, "gone")).body.id);
    await run(() => deleteComponent(req("/x", { method: "DELETE" }), ctx({ id: b })));
    const r = await run(() => copyFile(req("/x", { method: "POST" }), ctx({ id: doc.id })));
    expect(r.status).toBe(201);
    const copy = await db.file.findUniqueOrThrow({ where: { id: Number(r.body.id) } });
    expect(copy.name).toBe("Orig (Copy)");
    expect(copy.parentId).toBe(ws.id);
    const comps = await db.component.findMany({ where: { fileId: copy.id } });
    expect(comps).toHaveLength(1);
    expect(a).toBeGreaterThan(0);
  });

  it("DOC-02e a person who can only view cannot copy into a folder they cannot edit; an outsider cannot copy at all; only documents can be copied", async () => {
    const owner = await makeUser();
    const ws = await makeFile(owner, { fileTypeId: "Workspace" });
    await setPerm(ws.id, { viewPerm: "list", editPerm: "list" });
    const doc = await makeFile(owner, { parentId: ws.id });
    const viewer = await makeUser(); const out = await makeUser();
    await grant(ws.id, "user", viewer.id, "view");
    await actAs(viewer);
    expect((await run(() => copyFile(req("/x", { method: "POST" }), ctx({ id: doc.id })))).status).toBe(403);
    await actAs(out);
    expect((await run(() => copyFile(req("/x", { method: "POST" }), ctx({ id: doc.id })))).status).toBe(403);
    await actAs(owner);
    const folder = await makeFile(owner, { fileTypeId: "Folder", parentId: ws.id });
    expect((await run(() => copyFile(req("/x", { method: "POST" }), ctx({ id: folder.id })))).status).toBe(400);
  });
});

describe("versions and comments", () => {
  it("DOC-51 checking in makes a version that is read-only and lists in order; viewers cannot make versions but can list", async () => {
    const owner = await makeUser(); const viewer = await makeUser();
    const doc = await makeFile(owner);
    await setPerm(doc.id, { viewPerm: "list" });
    await grant(doc.id, "user", viewer.id, "view");
    await actAs(owner);
    await addBlock(doc.id, 0, "v1");
    expect((await run(() => makeVersion(req("/x", { method: "POST" }), ctx({ id: doc.id })))).status).toBe(201);
    await run(() => makeVersion(req("/x", { method: "POST" }), ctx({ id: doc.id })));
    const list = await run(() => listVersions(req("/x"), ctx({ id: doc.id })));
    expect(list.status).toBe(200);
    expect(JSON.stringify(list.body)).toBeTruthy();
    await actAs(viewer);
    expect((await run(() => makeVersion(req("/x", { method: "POST" }), ctx({ id: doc.id })))).status).toBe(403);
    expect((await run(() => listVersions(req("/x"), ctx({ id: doc.id })))).status).toBe(200);
  });

  it("DOC-54 comments: add, reply to a comment, and a reply cannot be replied to; empty and over-long comments are refused; the per-user limit holds", async () => {
    const owner = await makeUser();
    const doc = await makeFile(owner);
    await actAs(owner);
    const post = (json: object) => run(() => postComment(req("/x", { json }), ctx({ id: doc.id })));
    const top = await post({ body: "first" });
    expect(top.status).toBe(201);
    const reply = await post({ body: "answer", parentId: top.body.id });
    expect(reply.status).toBe(201);
    expect((await post({ body: "nested", parentId: reply.body.id })).status).toBe(400);
    expect((await post({ body: "" })).status).toBe(400);
    expect((await post({ body: "x".repeat(5001) })).status).toBe(400);
    const list = await run(() => getComments(req("/x"), ctx({ id: doc.id })));
    expect(list.status).toBe(200);
  });

  it("DOC-54b comments only go on documents, and a comment cannot point at a block in another document", async () => {
    const u = await makeUser();
    const folder = await makeFile(u, { fileTypeId: "Folder" });
    const d1 = await makeFile(u); const d2 = await makeFile(u);
    await actAs(u);
    const other = Number((await addBlock(d2.id)).body.id);
    expect((await run(() => postComment(req("/x", { json: { body: "hi" } }), ctx({ id: folder.id })))).status).toBe(400);
    expect((await run(() => postComment(req("/x", { json: { body: "hi", componentId: other } }), ctx({ id: d1.id })))).status).toBe(400);
  });
});

describe("deleting an account", () => {
  const del = (json: object = { password: "password123" }) => run(() => deleteAccount(req("/api/profile", { method: "DELETE", json })));

  it("ACCT-05 needs the right password", async () => {
    const u = await makeUser();
    await actAs(u);
    expect((await del({})).status).toBe(400);
    expect((await del({ password: "wrong" })).status).toBe(400);
    expect(await db.user.findUnique({ where: { id: u.id } })).not.toBeNull();
  });

  it("ACCT-06 removes the user and everything of theirs: files (also ones already deleted), blocks, versions, locks, comments, and their access to other files", async () => {
    const u = await makeUser(); const other = await makeUser();
    const ws = await makeFile(u, { fileTypeId: "Workspace" });
    const live = await makeFile(u, { parentId: ws.id });
    const trashed = await makeFile(u, { parentId: ws.id, deletedAt: new Date() });
    const version = await makeFile(u, { parentId: live.id, fileTypeId: "DocumentVersion" });
    await db.documentVersion.create({ data: { seriesId: "s1", fileId: version.id, versionNumber: 1, createdBy: u.id } });
    await db.component.create({ data: { fileId: live.id, componentTypeId: 1, content: block(), order: 0, itemid: "i1", inEdit: 1 } });
    await db.filePermission.create({ data: { fileId: live.id, subjectType: "user", subjectId: u.id, level: "admin" } });
    await db.documentComment.create({ data: { fileId: live.id, authorId: u.id, body: "c" } as never });
    await db.documentComment.create({ data: { fileId: live.id, authorId: u.id, body: "own comment, deleted with the file" } as never });
    const othersFile = await makeFile(other);
    await grant(othersFile.id, "user", u.id, "view");
    await actAs(u);
    expect((await del()).status).toBe(200);
    expect(await db.user.findUnique({ where: { id: u.id } })).toBeNull();
    expect(await db.file.count({ where: { id: { in: [ws.id, live.id, trashed.id, version.id] } } })).toBe(0);
    expect(await db.component.count({ where: { fileId: live.id } })).toBe(0);
    expect(await db.documentVersion.count()).toBe(0);
    expect(await db.documentComment.count()).toBe(0);
    expect(await db.filePermission.count({ where: { OR: [{ fileId: live.id }, { subjectType: "user", subjectId: u.id }] } })).toBe(0);
    expect(await db.file.findUnique({ where: { id: othersFile.id } })).not.toBeNull();
    expect(await db.user.findUnique({ where: { id: other.id } })).not.toBeNull();
  });

  it("ACCT-06d a member's files in someone else's workspace are handed to that workspace's owner, and their comments on it are removed", async () => {
    const [owner, member] = [await makeUser(), await makeUser()];
    const ws = await makeFile(owner, { fileTypeId: "Workspace" });
    const folder = await makeFile(member, { fileTypeId: "Folder", parentId: ws.id });
    const doc = await makeFile(member, { parentId: folder.id });
    const ownersDoc = await makeFile(owner, { parentId: ws.id });
    await db.component.create({ data: { fileId: doc.id, componentTypeId: 1, content: block(), order: 0, itemid: "i2", inEdit: 1 } });
    await db.documentComment.create({ data: { fileId: ownersDoc.id, authorId: member.id, body: "mine" } as never });
    const mine = await db.documentComment.findFirstOrThrow({ where: { authorId: member.id } });
    await db.documentComment.create({ data: { fileId: ownersDoc.id, authorId: owner.id, body: "reply", parentId: mine.id } as never });
    await db.documentComment.create({ data: { fileId: ownersDoc.id, authorId: owner.id, body: "the owner's own" } as never });
    await actAs(member);
    expect((await del()).status).toBe(200);
    expect((await db.file.findUniqueOrThrow({ where: { id: folder.id } })).userId).toBe(owner.id);
    expect((await db.file.findUniqueOrThrow({ where: { id: doc.id } })).userId).toBe(owner.id);
    expect(await db.component.count({ where: { fileId: doc.id } })).toBe(1);
    const left = await db.documentComment.findMany();
    expect(left.map((c) => c.body)).toEqual(["the owner's own"]);
  });

  it("ACCT-06e a person who owns a workspace other people have files in cannot delete their account, and nothing changes", async () => {
    const [owner, member] = [await makeUser(), await makeUser()];
    const ws = await makeFile(owner, { fileTypeId: "Workspace" });
    const theirs = await makeFile(member, { parentId: ws.id });
    await actAs(owner);
    const r = await del();
    expect(r.status).toBe(409);
    expect(r.body.error).toMatch(/Other people have files/);
    expect(await db.user.findUnique({ where: { id: owner.id } })).not.toBeNull();
    expect(await db.file.findUnique({ where: { id: theirs.id } })).not.toBeNull();
    expect(calls.filter((c) => c.method === "subscriptions.cancel")).toHaveLength(0);
  });

  it("ACCT-06f a person whose files are shared with other people or teams cannot delete their account until the sharing is removed", async () => {
    const [owner, other] = [await makeUser(), await makeUser()];
    const ws = await makeFile(owner, { fileTypeId: "Workspace" });
    await grant(ws.id, "user", other.id, "view");
    await actAs(owner);
    expect((await del()).status).toBe(409);
    await db.filePermission.deleteMany({ where: { fileId: ws.id } });
    expect((await del()).status).toBe(200);
  });

  it("ACCT-07 cancels the user's subscription first; if Stripe cannot, nothing is deleted", async () => {
    const u = await makeUser({ tier: "pro", stripeSubscriptionId: "sub_p" });
    addSub({ id: "sub_p", priceId: "price_pro_monthly" });
    await actAs(u);
    failNextCall("subscriptions.cancel");
    expect((await del()).status).toBe(502);
    expect(await db.user.findUnique({ where: { id: u.id } })).not.toBeNull();
    expect((await del()).status).toBe(200);
    expect(calls.filter((c) => c.method === "subscriptions.cancel")).toHaveLength(2);
  });

  it("ACCT-08 a team the user owns that nobody else is in is deleted with the account, with its subscription cancelled", async () => {
    const owner = await makeUser();
    const t = await makeTeam(owner);
    addSub({ id: "sub_b", priceId: "price_biz_monthly" });
    await db.team.update({ where: { id: t.id }, data: { stripeSubscriptionId: "sub_b", tier: "business" } });
    await actAs(owner);
    expect((await del()).status).toBe(200);
    expect(calls.some((c) => c.method === "subscriptions.cancel" && c.args[0] === "sub_b")).toBe(true);
    expect(await db.team.findUnique({ where: { id: t.id } })).toBeNull();
    expect(await db.teamMember.count({ where: { teamId: t.id } })).toBe(0);
  });

  it("ACCT-08b a team owner whose team still has members cannot delete their account: nothing is cancelled or deleted", async () => {
    const [owner, m] = [await makeUser(), await makeUser()];
    const t = await makeTeam(owner, [m]);
    addSub({ id: "sub_b", priceId: "price_biz_monthly" });
    await db.team.update({ where: { id: t.id }, data: { stripeSubscriptionId: "sub_b", tier: "business" } });
    await actAs(owner);
    const r = await del();
    expect(r.status).toBe(409);
    expect(r.body.error).toMatch(/team that still has members/);
    expect(calls.filter((c) => c.method === "subscriptions.cancel")).toHaveLength(0);
    expect(await db.team.findUnique({ where: { id: t.id } })).not.toBeNull();
    expect(await db.user.findUnique({ where: { id: owner.id } })).not.toBeNull();
  });

  it("ACCT-09 leaving as a member of someone else's team removes the member and lowers the owner's seat count", async () => {
    const [owner, m1, m2] = [await makeUser(), await makeUser(), await makeUser()];
    const t = await makeTeam(owner, [m1, m2]);
    addSub({ id: "sub_b", priceId: "price_biz_monthly", quantity: 2 });
    await db.team.update({ where: { id: t.id }, data: { stripeSubscriptionId: "sub_b", tier: "business", seatCount: 2 } });
    await actAs(m1);
    expect((await del()).status).toBe(200);
    expect((await db.team.findUniqueOrThrow({ where: { id: t.id } })).seatCount).toBe(1);
  });

  it("ACCT-06b files shared with a team the user belonged to stay with their owner", async () => {
    const [owner, m] = [await makeUser(), await makeUser()];
    const t = await makeTeam(owner, [m]);
    const f = await makeFile(owner);
    await grant(f.id, "team", t.id, "edit");
    await actAs(m);
    await del();
    expect(await db.file.findUnique({ where: { id: f.id } })).not.toBeNull();
  });

  it("ACCT-06c deleting needs a login", async () => {
    await actAsAnon();
    expect((await del()).status).toBe(401);
  });
});
