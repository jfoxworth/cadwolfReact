import { describe, it, expect } from "vitest";
import { db } from "@/utils/db";
import { checkPermission, canComment } from "@/utils/checkPermission";
import { PUT as putFile, DELETE as deleteFile } from "@/app/api/file/[id]/route";
import { GET as getPerms, PUT as putPerms } from "@/app/api/file/[id]/permissions/route";
import { POST as createFile } from "@/app/api/file/route";
import { POST as createComponent } from "@/app/api/component/route";
import { GET as getComments, POST as postComment } from "@/app/api/file/[id]/comments/route";
import { makeUser, makeFile, makeTeam, grant, setPerm } from "../helpers/factories";
import { actAs, actAsAnon } from "../helpers/session";
import { req, run, ctx, refused } from "../helpers/call";

const TYPES = ["Workspace", "Folder", "Document", "Dataset", "PartTree"] as const;
const LEVELS = ["view", "comment", "edit", "admin"] as const;
const RANK = { view: 1, comment: 2, edit: 3, admin: 4 } as const;

/** A file of the given type that only listed people can edit or administer, plus a person for each case. */
async function scene(type: string) {
  const owner = await makeUser();
  const file = await makeFile(owner, { fileTypeId: type });
  await setPerm(file.id, { viewPerm: "list", commentPerm: "list", editPerm: "list", adminPerm: "list" });
  return { owner, file };
}

describe("core rules", () => {
  it("PERM-02 the owner has every level on their own file whatever the settings", async () => {
    const { owner, file } = await scene("Document");
    for (const l of LEVELS) expect(await checkPermission(file.id, owner.id, l)).toBe(true);
  });

  it("PERM-03 mode 'everyone' lets anyone view and nobody edit or administer", async () => {
    const owner = await makeUser(); const other = await makeUser();
    const file = await makeFile(owner);
    await setPerm(file.id, { viewPerm: "everyone", editPerm: "everyone", adminPerm: "everyone" });
    expect(await checkPermission(file.id, other.id, "view")).toBe(true);
    expect(await checkPermission(file.id, other.id, "edit")).toBe(false);
    expect(await checkPermission(file.id, other.id, "admin")).toBe(false);
  });

  it("PERM-04 'inherit' takes the parent's answer, several levels up, and stops at the root with no access", async () => {
    const owner = await makeUser(); const other = await makeUser();
    const root = await makeFile(owner, { fileTypeId: "Workspace" });
    const mid = await makeFile(owner, { fileTypeId: "Folder", parentId: root.id });
    const leaf = await makeFile(owner, { fileTypeId: "Document", parentId: mid.id });
    expect(await checkPermission(leaf.id, other.id, "view")).toBe(false);
    await grant(root.id, "user", other.id, "view");
    await setPerm(root.id, { viewPerm: "list" });
    expect(await checkPermission(leaf.id, other.id, "view")).toBe(true);
    expect(await checkPermission(leaf.id, other.id, "edit")).toBe(false);
  });

  it("PERM-05 'list' uses only grants on that file and does not fall through to the parent", async () => {
    const owner = await makeUser(); const other = await makeUser();
    const root = await makeFile(owner, { fileTypeId: "Workspace" });
    await setPerm(root.id, { viewPerm: "list" });
    await grant(root.id, "user", other.id, "view");
    const child = await makeFile(owner, { parentId: root.id });
    await setPerm(child.id, { viewPerm: "list" });
    expect(await checkPermission(child.id, other.id, "view")).toBe(false);
  });

  it("PERM-06 a file with no setting behaves as 'inherit'", async () => {
    const owner = await makeUser(); const other = await makeUser();
    const file = await makeFile(owner);
    expect(await checkPermission(file.id, other.id, "view")).toBe(false);
  });

  it("PERM-07 a loop in parent links answers false and does not hang", async () => {
    const owner = await makeUser(); const other = await makeUser();
    const a = await makeFile(owner); const b = await makeFile(owner, { parentId: a.id });
    await db.file.update({ where: { id: a.id }, data: { parentId: b.id } });
    expect(await checkPermission(a.id, other.id, "view")).toBe(false);
  });

  it("PERM-08 a missing file answers false", async () => {
    const u = await makeUser();
    expect(await checkPermission(987654, u.id, "view")).toBe(false);
  });

  it("PERM-09 a stored document version can never be edited or administered, even by its owner; viewing and commenting follow the document", async () => {
    const owner = await makeUser();
    const doc = await makeFile(owner);
    const ver = await makeFile(owner, { fileTypeId: "DocumentVersion", parentId: doc.id });
    expect(await checkPermission(ver.id, owner.id, "edit")).toBe(false);
    expect(await checkPermission(ver.id, owner.id, "admin")).toBe(false);
    expect(await checkPermission(ver.id, owner.id, "view")).toBe(true);
  });

  it("PERM-10 commenting needs the comment level, and edit is enough", async () => {
    const { file } = await scene("Document");
    const [c, e, v] = [await makeUser(), await makeUser(), await makeUser()];
    await grant(file.id, "user", c.id, "comment"); await grant(file.id, "user", e.id, "edit"); await grant(file.id, "user", v.id, "view");
    expect(await canComment(file.id, c.id)).toBe(true);
    expect(await canComment(file.id, e.id)).toBe(true);
    expect(await canComment(file.id, v.id)).toBe(false);
    expect(await canComment(file.id, 0)).toBe(false);
  });
});

describe("grants to people", () => {
  it.each(LEVELS)("PERM-20 granting %s to a person gives that level and the ones below, and not the ones above", async (level) => {
    const { file } = await scene("Document");
    const p = await makeUser();
    await grant(file.id, "user", p.id, level);
    for (const l of LEVELS) expect(await checkPermission(file.id, p.id, l)).toBe(RANK[l] <= RANK[level]);
  });

  it("PERM-22 changing a grant's level up and down takes effect at once; PERM-23 removing it ends access", async () => {
    const { owner, file } = await scene("Document");
    const p = await makeUser();
    await actAs(owner);
    const put = (body: object) => run(() => putPerms(req("/x", { method: "PUT", json: body }), ctx({ id: file.id })));
    await put({ grants: [{ subjectId: p.id, subjectType: "user", level: "edit" }] });
    expect(await checkPermission(file.id, p.id, "edit")).toBe(true);
    await put({ grants: [{ subjectId: p.id, subjectType: "user", level: "view" }] });
    expect(await checkPermission(file.id, p.id, "edit")).toBe(false);
    expect(await db.filePermission.count({ where: { fileId: file.id, subjectId: p.id } })).toBe(1);
    await put({ revokes: [{ subjectId: p.id, subjectType: "user" }] });
    expect(await checkPermission(file.id, p.id, "view")).toBe(false);
  });

  it("PERM-24 a person with a view grant of their own and an admin grant through a team gets admin", async () => {
    const { owner, file } = await scene("Document");
    const p = await makeUser();
    const team = await makeTeam(owner, [p]);
    await grant(file.id, "user", p.id, "view");
    await grant(file.id, "team", team.id, "admin");
    expect(await checkPermission(file.id, p.id, "admin")).toBe(true);
    expect(await checkPermission(file.id, p.id, "edit")).toBe(true);
  });

  it("PERM-24b the same holds whichever order the grants were made in", async () => {
    const { owner, file } = await scene("Document");
    const p = await makeUser();
    const team = await makeTeam(owner, [p]);
    await grant(file.id, "team", team.id, "admin");
    await grant(file.id, "user", p.id, "view");
    expect(await checkPermission(file.id, p.id, "admin")).toBe(true);
  });

  it("PERM-25 granting the same person twice leaves one grant", async () => {
    const { owner, file } = await scene("Document");
    const p = await makeUser();
    await actAs(owner);
    for (const level of ["view", "edit"]) await run(() => putPerms(req("/x", { method: "PUT", json: { grants: [{ subjectId: p.id, subjectType: "user", level }] } }), ctx({ id: file.id })));
    expect(await db.filePermission.count({ where: { fileId: file.id, subjectId: p.id, subjectType: "user" } })).toBe(1);
  });

  it("PERM-28 granting to a person or team that does not exist is refused", async () => {
    const { owner, file } = await scene("Document");
    await actAs(owner);
    const byEmail = await run(() => putPerms(req("/x", { method: "PUT", json: { grantByEmail: { email: "ghost@example.com", level: "view" } } }), ctx({ id: file.id })));
    expect(byEmail.status).toBe(404);
    const byId = await run(() => putPerms(req("/x", { method: "PUT", json: { grants: [{ subjectId: 999999, subjectType: "user", level: "view" }] } }), ctx({ id: file.id })));
    expect(byId.status).toBe(400);
  });

  it("PERM-28b an unknown level or unknown mode is refused", async () => {
    const { owner, file } = await scene("Document");
    const p = await makeUser();
    await actAs(owner);
    const bad = await run(() => putPerms(req("/x", { method: "PUT", json: { grants: [{ subjectId: p.id, subjectType: "user", level: "superuser" }] } }), ctx({ id: file.id })));
    expect(bad.status).toBe(400);
    const badMode = await run(() => putPerms(req("/x", { method: "PUT", json: { viewPerm: "whatever" } }), ctx({ id: file.id })));
    expect(badMode.status).toBe(400);
  });

  it("PERM-29 changing a mode keeps the existing grants", async () => {
    const { owner, file } = await scene("Document");
    const p = await makeUser();
    await grant(file.id, "user", p.id, "view");
    await actAs(owner);
    await run(() => putPerms(req("/x", { method: "PUT", json: { viewPerm: "everyone" } }), ctx({ id: file.id })));
    await run(() => putPerms(req("/x", { method: "PUT", json: { viewPerm: "list" } }), ctx({ id: file.id })));
    expect(await checkPermission(file.id, p.id, "view")).toBe(true);
  });
});

describe("who can change permissions", () => {
  it.each(["view", "comment", "edit"] as const)("PERM-26 a person with only %s cannot read or change a file's permissions", async (level) => {
    const { file } = await scene("Document");
    const p = await makeUser();
    await grant(file.id, "user", p.id, level);
    await actAs(p);
    expect((await run(() => getPerms(req("/x"), ctx({ id: file.id })))).status).toBe(403);
    expect((await run(() => putPerms(req("/x", { method: "PUT", json: { viewPerm: "everyone" } }), ctx({ id: file.id })))).status).toBe(403);
  });

  it("PERM-26b an editor cannot change who can see or edit the file by rewriting its settings through the file update route", async () => {
    const { file } = await scene("Document");
    const editor = await makeUser();
    await grant(file.id, "user", editor.id, "edit");
    await actAs(editor);
    await run(() => putFile(req("/x", { method: "PUT", json: { itemData: JSON.stringify({ viewPerm: "everyone", adminPerm: "everyone" }) } }), ctx({ id: file.id })));
    const after = JSON.parse((await db.file.findUniqueOrThrow({ where: { id: file.id } })).itemData);
    expect(after.viewPerm).toBe("list");
  });

  it("PERM-26c saving a file's other settings keeps who can see and edit it, even when the save leaves those settings out (as the document properties and dataset screens do)", async () => {
    const { owner, file } = await scene("Document");
    await actAs(owner);
    const before = JSON.parse((await db.file.findUniqueOrThrow({ where: { id: file.id } })).itemData);
    const r = await run(() => putFile(req("/x", { method: "PUT", json: { itemData: JSON.stringify({ width: 800, description: "kept" }) } }), ctx({ id: file.id })));
    expect(r.status).toBe(200);
    const after = JSON.parse((await db.file.findUniqueOrThrow({ where: { id: file.id } })).itemData);
    expect(after).toMatchObject({ width: 800, description: "kept" });
    for (const k of ["viewPerm", "commentPerm", "editPerm", "adminPerm"]) expect(after[k]).toBe(before[k]);
  });

  it("PERM-26d even the owner changes permissions only through the permissions route, not the file save", async () => {
    const { owner, file } = await scene("Document");
    await actAs(owner);
    await run(() => putFile(req("/x", { method: "PUT", json: { itemData: JSON.stringify({ viewPerm: "everyone" }) } }), ctx({ id: file.id })));
    expect(JSON.parse((await db.file.findUniqueOrThrow({ where: { id: file.id } })).itemData).viewPerm).toBe("list");
    expect((await run(() => putPerms(req("/x", { method: "PUT", json: { viewPerm: "everyone" } }), ctx({ id: file.id })))).status).toBe(200);
    expect(JSON.parse((await db.file.findUniqueOrThrow({ where: { id: file.id } })).itemData).viewPerm).toBe("everyone");
  });

  it.each([["text", "not json"], ["a list", "[1,2]"], ["null", "null"]])("PERM-26e settings that are %s are refused with 400 and change nothing", async (_n, itemData) => {
    const { owner, file } = await scene("Document");
    await actAs(owner);
    const before = (await db.file.findUniqueOrThrow({ where: { id: file.id } })).itemData;
    expect((await run(() => putFile(req("/x", { method: "PUT", json: { itemData } }), ctx({ id: file.id })))).status).toBe(400);
    expect((await db.file.findUniqueOrThrow({ where: { id: file.id } })).itemData).toBe(before);
  });

  it("PERM-27 an admin grant lets a person manage permissions; an outsider and Anon cannot", async () => {
    const { file } = await scene("Document");
    const admin = await makeUser(); const outsider = await makeUser();
    await grant(file.id, "user", admin.id, "admin");
    await actAs(admin);
    expect((await run(() => getPerms(req("/x"), ctx({ id: file.id })))).status).toBe(200);
    await actAs(outsider);
    expect(refused(await run(() => getPerms(req("/x"), ctx({ id: file.id }))))).toBe(true);
    await actAsAnon();
    expect(refused(await run(() => getPerms(req("/x"), ctx({ id: file.id }))))).toBe(true);
  });
});

describe.each(TYPES)("access through a team on a %s", (type) => {
  async function withTeam(level: (typeof LEVELS)[number]) {
    const { owner, file } = await scene(type);
    const member = await makeUser();
    const team = await makeTeam(owner, [member]);
    await grant(file.id, "team", team.id, level);
    return { owner, file, member, team };
  }
  const edit = (id: number) => run(() => putFile(req("/x", { method: "PUT", json: { name: "renamed" } }), ctx({ id })));

  it.each(LEVELS)("PERM-40..43 a member of a team granted %s gets exactly that", async (level) => {
    const { file, member } = await withTeam(level);
    await actAs(member);
    expect((await edit(file.id)).status).toBe(RANK[level] >= RANK.edit ? 200 : 403);
    expect((await run(() => getPerms(req("/x"), ctx({ id: file.id })))).status).toBe(level === "admin" ? 200 : 403);
    expect(await checkPermission(file.id, member.id, "view")).toBe(true);
  });

  it("PERM-44 a member removed from the team loses access at once, and keeps their own files", async () => {
    const { file, member, team } = await withTeam("edit");
    const mine = await makeFile(member);
    await db.teamMember.delete({ where: { teamId_userId: { teamId: team.id, userId: member.id } } });
    await actAs(member);
    expect((await edit(file.id)).status).toBe(403);
    expect(await checkPermission(mine.id, member.id, "admin")).toBe(true);
  });

  it("PERM-45 a person added to the team gains access at once", async () => {
    const { file, team } = await withTeam("edit");
    const late = await makeUser();
    await actAs(late);
    expect((await edit(file.id)).status).toBe(403);
    await db.teamMember.create({ data: { teamId: team.id, userId: late.id, role: "member" } });
    expect((await edit(file.id)).status).toBe(200);
  });

  it("PERM-46 a grant on the file is inherited by children set to inherit, and not by children set to list", async () => {
    const { owner, file, member } = await withTeam("edit");
    const inheriting = await makeFile(owner, { parentId: file.id });
    const own = await makeFile(owner, { parentId: file.id });
    await setPerm(own.id, { viewPerm: "list", editPerm: "list" });
    await setPerm(inheriting.id, { viewPerm: "inherit", editPerm: "inherit" });
    expect(await checkPermission(inheriting.id, member.id, "edit")).toBe(true);
    expect(await checkPermission(own.id, member.id, "edit")).toBe(false);
  });
});

describe("what each level can do to documents, blocks and comments", () => {
  it("PERM-62 view cannot edit, delete or add blocks; edit can edit and add blocks but cannot delete; admin can delete", async () => {
    const { file } = await scene("Document");
    const [v, e, a] = [await makeUser(), await makeUser(), await makeUser()];
    await grant(file.id, "user", v.id, "view"); await grant(file.id, "user", e.id, "edit"); await grant(file.id, "user", a.id, "admin");
    const addBlock = () => run(() => createComponent(req("/api/component", { json: { fileId: file.id, componentTypeId: 1, content: JSON.stringify({ _v2: true, text: "<p>hi</p>" }), order: 0 } })));
    await actAs(v);
    expect((await addBlock()).status).toBe(403);
    await actAs(e);
    expect((await addBlock()).status).toBe(201);
    expect((await run(() => deleteFile(req("/x", { method: "DELETE" }), ctx({ id: file.id })))).status).toBe(403);
    await actAs(a);
    expect((await run(() => deleteFile(req("/x", { method: "DELETE" }), ctx({ id: file.id })))).status).toBe(200);
  });

  it("PERM-64 commenting needs comment level; viewers cannot comment or read comments", async () => {
    const { file } = await scene("Document");
    const [v, c] = [await makeUser(), await makeUser()];
    await grant(file.id, "user", v.id, "view"); await grant(file.id, "user", c.id, "comment");
    const post = () => run(() => postComment(req("/x", { json: { body: "hello" } }), ctx({ id: file.id })));
    await actAs(v);
    expect((await post()).status).toBe(403);
    expect((await run(() => getComments(req("/x"), ctx({ id: file.id })))).status).toBe(403);
    await actAs(c);
    expect((await post()).status).toBe(201);
  });

  it("PERM-60 creating a file under a parent needs edit on the parent", async () => {
    const { file } = await scene("Workspace");
    const [v, e] = [await makeUser(), await makeUser()];
    await grant(file.id, "user", v.id, "view"); await grant(file.id, "user", e.id, "edit");
    const make = () => run(() => createFile(req("/api/file", { json: { fileTypeId: "Document", name: "d", parentId: file.id } })));
    await actAs(v);
    expect((await make()).status).toBe(403);
    await actAs(e);
    expect((await make()).status).toBe(201);
  });

  it("PERM-60b moving a file needs edit on the destination", async () => {
    const { file: dest } = await scene("Workspace");
    const u = await makeUser();
    const mine = await makeFile(u);
    await actAs(u);
    expect((await run(() => putFile(req("/x", { method: "PUT", json: { parentId: dest.id } }), ctx({ id: mine.id })))).status).toBe(403);
  });
});

describe("not leaking", () => {
  it("PERM-80 a private file and a missing file get the same answer", async () => {
    const { file } = await scene("Document");
    const out = await makeUser();
    await actAs(out);
    const priv = await run(() => getPerms(req("/x"), ctx({ id: file.id })));
    const missing = await run(() => getPerms(req("/x"), ctx({ id: 99999999 })));
    expect(priv.status).toBe(missing.status);
    expect(priv.body).toEqual(missing.body);
  });
});
