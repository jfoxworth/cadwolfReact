import { describe, it, expect } from "vitest";
import { db } from "@/utils/db";
import { POST as createFile } from "@/app/api/file/route";
import { PUT as putFile, DELETE as deleteFile } from "@/app/api/file/[id]/route";
import { POST as copyFile } from "@/app/api/file/[id]/copy/route";
import { POST as createComponent } from "@/app/api/component/route";
import { POST as makeVersion } from "@/app/api/file/[id]/versions/route";
import { GET as getSeries } from "@/app/api/file/[id]/series/route";
import { GET as fileBrowse } from "@/app/api/file-browse/route";
import { GET as workspaceBrowse } from "@/app/api/workspace/browse/route";
import { GET as imageBrowse } from "@/app/api/image-browse/route";
import { GET as breadcrumb } from "@/app/api/breadcrumb/route";
import { makeUser, makeFile } from "../helpers/factories";
import { actAs } from "../helpers/session";
import { req, run, ctx } from "../helpers/call";

const mk = (json: object) => run(() => createFile(req("/api/file", { json })));
const id = (r: { body: any }) => Number(r.body.id);

/** Every live file points at a live parent (or none), no file is its own ancestor, and nothing live sits under something deleted. */
async function treeProblems(): Promise<string[]> {
  const all = await db.file.findMany({ select: { id: true, parentId: true, deletedAt: true, name: true } });
  const byId = new Map(all.map((f) => [f.id, f]));
  const problems: string[] = [];
  for (const f of all) {
    if (f.parentId !== null) {
      const p = byId.get(f.parentId);
      if (!p) problems.push(`${f.name}: parent ${f.parentId} does not exist`);
      else if (!f.deletedAt && p.deletedAt) problems.push(`${f.name}: live under deleted ${p.name}`);
    }
    const seen = new Set<number>([f.id]);
    for (let p = f.parentId; p !== null; p = byId.get(p)?.parentId ?? null) {
      if (seen.has(p)) { problems.push(`${f.name}: is its own ancestor`); break; }
      seen.add(p);
    }
  }
  return problems;
}

describe("the file tree stays consistent (DATA-05)", () => {
  it("DATA-05 after creating, moving, copying and deleting, every file has a live parent, there are no loops, and nothing live is under something deleted", async () => {
    const u = await makeUser();
    await actAs(u);
    const ws = id(await mk({ fileTypeId: "Workspace", name: "W" }));
    const a = id(await mk({ fileTypeId: "Folder", name: "A", parentId: ws }));
    const b = id(await mk({ fileTypeId: "Folder", name: "B", parentId: ws }));
    const d1 = id(await mk({ fileTypeId: "Document", name: "D1", parentId: a }));
    const d2 = id(await mk({ fileTypeId: "Document", name: "D2", parentId: a }));
    expect(await treeProblems()).toEqual([]);
    expect((await run(() => putFile(req("/x", { method: "PUT", json: { parentId: b } }), ctx({ id: d1 })))).status).toBe(200);
    expect((await run(() => putFile(req("/x", { method: "PUT", json: { parentId: a } }), ctx({ id: b })))).status).toBe(200);   // a folder into a folder
    expect((await run(() => putFile(req("/x", { method: "PUT", json: { parentId: b } }), ctx({ id: a })))).status).toBe(400);    // would make a loop
    expect((await run(() => copyFile(req("/x", { method: "POST" }), ctx({ id: d2 })))).status).toBe(201);
    expect(await treeProblems()).toEqual([]);
    expect((await run(() => deleteFile(req("/x", { method: "DELETE" }), ctx({ id: a })))).status).toBe(200);
    expect(await treeProblems()).toEqual([]);
    const live = await db.file.count({ where: { deletedAt: null, id: { in: [a, b, d1, d2] } } });
    expect(live).toBe(0);
  });
});

describe("deleted things are hidden everywhere (DATA-03)", () => {
  it("DATA-03 a deleted folder, document, image and workspace do not show in any list, and nothing under a deleted folder does", async () => {
    const u = await makeUser();
    await actAs(u);
    const ws = id(await mk({ fileTypeId: "Workspace", name: "W" }));
    const folder = id(await mk({ fileTypeId: "Folder", name: "Gone folder", parentId: ws }));
    const inside = id(await mk({ fileTypeId: "Document", name: "Inside", parentId: folder }));
    const keep = id(await mk({ fileTypeId: "Document", name: "Keep", parentId: ws }));
    const gone = id(await mk({ fileTypeId: "Document", name: "Gone doc", parentId: ws }));
    const img = await makeFile(u, { fileTypeId: "Image", name: "Gone pic", parentId: ws, itemData: JSON.stringify({ imageSource: `uploads/${u.id}/abcdefghij.png` }) });
    const names = (r: { body: any }) => (Array.isArray(r.body) ? r.body : r.body.items).map((x: { name: string }) => x.name);
    expect(names(await run(() => fileBrowse(req(`/x?parentId=${ws}`) as never)))).toEqual(expect.arrayContaining(["Gone folder", "Keep", "Gone doc"]));
    expect(names(await run(() => imageBrowse(req(`/x?parentId=${ws}`) as never)))).toContain("Gone pic");
    for (const f of [folder, gone, img.id]) expect((await run(() => deleteFile(req("/x", { method: "DELETE" }), ctx({ id: f })))).status).toBe(200);
    const after = names(await run(() => fileBrowse(req(`/x?parentId=${ws}`) as never)));
    expect(after).toEqual(["Keep"]);
    expect(names(await run(() => imageBrowse(req(`/x?parentId=${ws}`) as never)))).not.toContain("Gone pic");
    expect(names(await run(() => workspaceBrowse(req(`/x?parentId=${ws}`) as never)))).toEqual([]);
    expect(names(await run(() => fileBrowse(req(`/x?parentId=${folder}`) as never)))).toEqual([]);
    // what was inside the deleted folder is deleted with it, and does not open by its address either
    expect((await db.file.findUniqueOrThrow({ where: { id: inside } })).deletedAt).not.toBeNull();
    const slug = (await db.file.findUniqueOrThrow({ where: { id: inside } })).slug;
    expect((await run(() => breadcrumb(req(`/x?path=${encodeURIComponent(`document/${slug}`)}`) as never))).body).toEqual([]);
    expect((await run(() => workspaceBrowse(req(`/x?slug=${slug}`) as never))).status).toBe(404);
    // the root list loses a deleted workspace
    expect((await run(() => deleteFile(req("/x", { method: "DELETE" }), ctx({ id: ws })))).status).toBe(200);
    expect(names(await run(() => fileBrowse(req("/x") as never)))).not.toContain("W");
    expect(names(await run(() => workspaceBrowse(req("/x") as never)))).not.toContain("W");
  });

  it("DATA-03b a deleted file keeps its blocks in the table but they open nowhere; deleting a document twice is harmless", async () => {
    const u = await makeUser();
    await actAs(u);
    const d = id(await mk({ fileTypeId: "Document", name: "D" }));
    await run(() => createComponent(req("/x", { json: { fileId: d, componentTypeId: 1, content: JSON.stringify({ _v2: true, text: "<p>x</p>" }), order: 0 } })));
    expect((await run(() => deleteFile(req("/x", { method: "DELETE" }), ctx({ id: d })))).status).toBe(200);
    const again = await run(() => deleteFile(req("/x", { method: "DELETE" }), ctx({ id: d })));
    expect([200, 403, 404]).toContain(again.status);
    expect(await db.blockEmbedding.count({ where: { fileId: d } })).toBe(0);
  });
});

describe("version history and copies (DATA-09)", () => {
  it("DATA-09 copying a document that has versions gives a new document with the blocks and no history; the original keeps its versions; each can make its own", async () => {
    const u = await makeUser();
    await actAs(u);
    const d = id(await mk({ fileTypeId: "Document", name: "D" }));
    await run(() => createComponent(req("/x", { json: { fileId: d, componentTypeId: 1, content: JSON.stringify({ _v2: true, text: "<p>v1</p>" }), order: 0 } })));
    expect((await run(() => makeVersion(req("/x", { method: "POST" }), ctx({ id: d })))).status).toBe(201);
    const before = await run(() => getSeries(req("/x"), ctx({ id: d })));
    const copy = await run(() => copyFile(req("/x", { method: "POST" }), ctx({ id: d })));
    expect(copy.status).toBe(201);
    const c = Number(copy.body.id);
    expect(await db.component.count({ where: { fileId: c, deletedAt: null } })).toBe(1);
    const copySeries = await run(() => getSeries(req("/x"), ctx({ id: c })));
    expect(JSON.stringify(copySeries.body)).not.toContain(`"id":${d}`);
    const after = await run(() => getSeries(req("/x"), ctx({ id: d })));
    expect(after.body).toEqual(before.body);
    expect((await run(() => makeVersion(req("/x", { method: "POST" }), ctx({ id: c })))).status).toBe(201);
    expect(await treeProblems()).toEqual([]);
  });
});

// ---- deleting an account leaves nothing of the person behind (DATA-04) ----------------------------------------
import { DELETE as deleteAccount } from "@/app/api/profile/route";
import { makeTeam, grant } from "../helpers/factories";

describe("account deletion leaves no reference to the person (DATA-04)", () => {
  it("DATA-04 after deleting a person with rows in every kind of table, no column that holds a user id still holds theirs, except the money and usage records that are kept on purpose", async () => {
    const [u, other] = [await makeUser(), await makeUser()];
    const ws = await makeFile(u, { fileTypeId: "Workspace" });
    const doc = await makeFile(u, { parentId: ws.id });
    const tree = await makeFile(u, { parentId: ws.id, fileTypeId: "PartTree" });
    const sys = await makeFile(u, { parentId: tree.id, fileTypeId: "Workspace" });
    await db.component.create({ data: { fileId: doc.id, componentTypeId: 1, content: "{}", order: 0, itemid: "i1", inEdit: 1 } });
    await db.fileVersion.create({ data: { fileId: doc.id, version: 1, snapshotData: "[]", createdBy: u.id } });
    await db.documentComment.create({ data: { fileId: doc.id, authorId: u.id, body: "c" } as never });
    await db.partTreeBuildRun.create({ data: { runId: "r1", partTreeId: tree.id, userId: u.id, status: "done" } });
    await db.partTreeBuildState.create({ data: { fileId: sys.id, partTreeId: tree.id, state: "done" } });
    await db.oAuthAccount.create({ data: { userId: u.id, provider: "onshape", accessToken: "a" } });
    await db.emailVerificationToken.create({ data: { userId: u.id, token: "t1", expiresAt: new Date(Date.now() + 1e6) } });
    await db.passwordResetToken.create({ data: { userId: u.id, token: "t2", expiresAt: new Date(Date.now() + 1e6) } });
    await db.emailChangeToken.create({ data: { userId: u.id, newEmail: "n@example.com", token: "t3", expiresAt: new Date(Date.now() + 1e6) } });
    const t = await makeTeam(other, [u]);
    await db.teamAiLimit.create({ data: { teamId: t.id, userId: u.id, monthlyUnits: BigInt(5) } });
    const othersFile = await makeFile(other);
    await grant(othersFile.id, "user", u.id, "edit");
    await actAs(u);
    const gone = await run(() => deleteAccount(req("/x", { method: "DELETE", json: { password: "password123" } })));
    expect(gone.status).toBe(200);

    const columns = await db.$queryRaw<{ table_name: string; column_name: string }[]>`
      SELECT table_name, column_name FROM information_schema.columns
      WHERE table_schema = 'public' AND column_name IN ('user_id', 'created_by', 'author_id', 'owner_id')`;
    const left: string[] = [];
    for (const c of columns) {
      const n = await db.$queryRawUnsafe<{ n: bigint }[]>(`SELECT count(*) AS n FROM "${c.table_name}" WHERE "${c.column_name}" = $1`, u.id);
      if (Number(n[0].n) > 0) left.push(`${c.table_name}.${c.column_name}`);
    }
    const keptOnPurpose = new Set(["ai_usage_log.user_id", "ai_credit_purchases.user_id", "ai_credit_balances.user_id"]);
    expect(left.filter((x) => !keptOnPurpose.has(x))).toEqual([]);
    expect(await db.filePermission.count({ where: { subjectType: "user", subjectId: u.id } })).toBe(0);
    expect(await db.partTreeBuildState.count()).toBe(0);
    expect(await db.partTreeBuildRun.count()).toBe(0);
    expect(await treeProblems()).toEqual([]);
  });
});

// ---- imports round-trip (DATA-07) -----------------------------------------------------------------------------
import { POST as createFileImport, GET as listFileImports } from "@/app/api/file-import/route";
import { POST as createDatasetImport, GET as listDatasetImports } from "@/app/api/dataset-import/route";

describe("imports keep exactly what was sent (DATA-07)", () => {
  it("DATA-07 a file import comes back from the list with the same name, value and unit, in order, and a value with many digits and signs is not altered", async () => {
    const u = await makeUser();
    const [mine, src] = [await makeFile(u), await makeFile(u)];
    await actAs(u);
    const values = ["-0.000000123456789", "1e+300", "12345678901234567890", "3.14159265358979", "0"];
    for (const [i, v] of values.entries()) {
      const r = await run(() => createFileImport(req("/x", { json: { fileId: mine.id, sourceFileId: src.id, sourceFileName: "S", sourceVariableName: `v${i}`, localAlias: `a${i}`, value: v, units: "kg*m/s^2" } })));
      expect(r.status).toBe(201);
    }
    const list = await run(() => listFileImports(req(`/x?fileId=${mine.id}`)));
    expect(list.body.map((x: { value: string }) => x.value)).toEqual(values);
    expect(list.body.map((x: { localAlias: string }) => x.localAlias)).toEqual(["a0", "a1", "a2", "a3", "a4"]);
    expect(list.body.every((x: { units: string }) => x.units === "kg*m/s^2")).toBe(true);
  });

  it("DATA-07b a dataset import keeps its saved values and size exactly, including a large matrix and text with quotes and new lines", async () => {
    const u = await makeUser();
    const doc = await makeFile(u); const ds = await makeFile(u, { fileTypeId: "Dataset" });
    await actAs(u);
    const matrix = JSON.stringify(Object.fromEntries(Array.from({ length: 2000 }, (_, i) => [`${Math.floor(i / 20)}-${i % 20}`, i * 1.5])));
    const text = 'a "quoted" cell\nsecond line\té中';
    const r = await run(() => createDatasetImport(req("/x", { json: { fileId: doc.id, datasetId: ds.id, datasetName: text, localAlias: "data", cachedValues: matrix, datapointCount: 2000, matrixSize: "100x20" } })));
    expect(r.status).toBe(201);
    const list = await run(() => listDatasetImports(req(`/x?fileId=${doc.id}`)));
    expect(list.body).toHaveLength(1);
    expect(list.body[0]).toMatchObject({ datasetName: text, localAlias: "data", datapointCount: 2000, matrixSize: "100x20" });
    expect(list.body[0].cachedValues).toBe(matrix);
  });
});
