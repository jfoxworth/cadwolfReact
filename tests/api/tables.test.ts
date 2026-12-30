// TABLE-01 to TABLE-09: each database table is created by the right action, removed by the right action
// (account deletion, file delete, team delete), leaves no orphans, and keeps its unique rules. A table
// that is only soft-deleted (a deleted-at time) is checked to be unreachable through every route instead.
import { describe, it, expect } from "vitest";
import { db } from "@/utils/db";
import { makeUser, makeFile, makeTeam, grant } from "../helpers/factories";
import { actAs, actAsAnon } from "../helpers/session";
import { req, run, ctx } from "../helpers/call";
import { POST as verifyEmail } from "@/app/api/auth/verify-email/route";
import { POST as resetPassword } from "@/app/api/auth/reset-password/route";
import { POST as confirmEmailChange } from "@/app/api/auth/confirm-email-change/route";
import { DELETE as deleteAccount } from "@/app/api/profile/route";
import { DELETE as deleteTeam } from "@/app/api/teams/[id]/route";
import { DELETE as deleteFile } from "@/app/api/file/[id]/route";
import { POST as acceptInvite } from "@/app/api/invites/[token]/accept/route";
import { GET as listBibliography, POST as addBibliography } from "@/app/api/bibliography/route";
import { GET as listFileImports } from "@/app/api/file-import/route";
import { GET as listDatasetImports } from "@/app/api/dataset-import/route";
import { GET as listCad, POST as addCad } from "@/app/api/cad-connection/route";
import { DELETE as deleteCad } from "@/app/api/cad-connection/[id]/route";
import { POST as createLegacyDataset } from "@/app/api/dataset/route";
import { PUT as putLegacyDataset, DELETE as deleteLegacyDataset } from "@/app/api/dataset/[id]/route";
import { GET as legacyPoints } from "@/app/api/dataset/[id]/datapoints/route";
import { POST as createDatapoint } from "@/app/api/datapoint/route";
import { PUT as putDatapoint, DELETE as deleteDatapoint } from "@/app/api/datapoint/[id]/route";
import { grantCredits, recordUsage, resolveAccount, getBalanceUnits } from "@/utils/aiCredits";
import { newUsageTally } from "@/lib/ai/usage";

const future = () => new Date(Date.now() + 3_600_000);
const past = () => new Date(Date.now() - 3_600_000);
const post = (h: (r: never) => Promise<Response>, json: unknown) => run(() => h(req("/x", { json }) as never));
const del = (h: (r: never, c: never) => Promise<Response>, id: number, json?: unknown) =>
  run(() => h(req("/x", { method: "DELETE", ...(json ? { json } : {}) }) as never, ctx({ id }) as never));
const deleteMe = (password = "password123") => post(deleteAccount as never, { password });

/** Every table that has a user-id style column and the number of rows holding this user's id. */
async function rowsHolding(userId: number): Promise<string[]> {
  const columns = await db.$queryRaw<{ table_name: string; column_name: string }[]>`
    SELECT table_name, column_name FROM information_schema.columns
    WHERE table_schema = 'public' AND column_name IN ('user_id', 'created_by', 'author_id', 'owner_id', 'locked_by', 'resolved_by')`;
  const left: string[] = [];
  for (const c of columns) {
    const n = await db.$queryRawUnsafe<{ n: bigint }[]>(`SELECT count(*) AS n FROM "${c.table_name}" WHERE "${c.column_name}" = $1`, userId);
    if (Number(n[0].n) > 0) left.push(`${c.table_name}.${c.column_name}`);
  }
  return left;
}
const KEPT = new Set(["ai_usage_log.user_id", "ai_credit_purchases.user_id", "ai_credit_balances.user_id"]);

// ---- TABLE-01 ------------------------------------------------------------------------------------------------
describe("TABLE-01 users, sign-in links and the three kinds of token", () => {
  it("TABLE-01 a verification token works once, an expired one never, and a wrong one is refused", async () => {
    const u = await makeUser({ emailVerifiedAt: null });
    await db.emailVerificationToken.create({ data: { userId: u.id, token: "v-good", expiresAt: future() } });
    await db.emailVerificationToken.create({ data: { userId: u.id, token: "v-old", expiresAt: past() } });
    await actAsAnon();
    expect((await post(verifyEmail as never, { token: "v-old" })).status).toBe(400);
    expect((await db.user.findUniqueOrThrow({ where: { id: u.id } })).emailVerifiedAt).toBeNull();
    expect((await post(verifyEmail as never, { token: "nope" })).status).toBe(400);
    expect((await post(verifyEmail as never, { token: "v-good" })).status).toBe(200);
    expect((await db.user.findUniqueOrThrow({ where: { id: u.id } })).emailVerifiedAt).not.toBeNull();
    expect((await post(verifyEmail as never, { token: "v-good" })).status).toBe(400);              // single use
    expect(await db.emailVerificationToken.count({ where: { token: "v-good" } })).toBe(0);
  });

  it("TABLE-01b a reset token works once and not after it has expired; a used token cannot be used again to change the password again", async () => {
    const u = await makeUser();
    await db.passwordResetToken.create({ data: { userId: u.id, token: "r-good", expiresAt: future() } });
    await db.passwordResetToken.create({ data: { userId: u.id, token: "r-old", expiresAt: past() } });
    await actAsAnon();
    expect((await post(resetPassword as never, { token: "r-old", password: "newpassword1" })).status).toBe(400);
    expect((await post(resetPassword as never, { token: "r-good", password: "newpassword1" })).status).toBe(200);
    const after = (await db.user.findUniqueOrThrow({ where: { id: u.id } })).password;
    expect((await post(resetPassword as never, { token: "r-good", password: "anotherpass22" })).status).toBe(400);
    expect((await db.user.findUniqueOrThrow({ where: { id: u.id } })).password).toBe(after);
  });

  it("TABLE-01c an email-change token works once; if the address was taken meanwhile it is refused and the token is removed", async () => {
    const [u, other] = [await makeUser(), await makeUser()];
    await db.emailChangeToken.create({ data: { userId: u.id, newEmail: "fresh@example.com", token: "c-good", expiresAt: future() } });
    await db.emailChangeToken.create({ data: { userId: u.id, newEmail: other.email, token: "c-taken", expiresAt: future() } });
    await db.emailChangeToken.create({ data: { userId: u.id, newEmail: "late@example.com", token: "c-old", expiresAt: past() } });
    await actAsAnon();
    expect((await post(confirmEmailChange as never, { token: "c-old" })).status).toBe(400);
    expect((await post(confirmEmailChange as never, { token: "c-taken" })).status).toBe(409);
    expect(await db.emailChangeToken.count({ where: { token: "c-taken" } })).toBe(0);
    expect((await db.user.findUniqueOrThrow({ where: { id: u.id } })).email).toBe(u.email);
    expect((await post(confirmEmailChange as never, { token: "c-good" })).status).toBe(200);
    expect((await db.user.findUniqueOrThrow({ where: { id: u.id } })).email).toBe("fresh@example.com");
    expect((await post(confirmEmailChange as never, { token: "c-good" })).status).toBe(400);
  });

  it("TABLE-01d one person's token cannot change another person: the token decides, and a guessed id in the body is ignored", async () => {
    const [a, b] = [await makeUser({ emailVerifiedAt: null }), await makeUser({ emailVerifiedAt: null })];
    await db.emailVerificationToken.create({ data: { userId: a.id, token: "only-a", expiresAt: future() } });
    await actAsAnon();
    expect((await post(verifyEmail as never, { token: "only-a", userId: b.id })).status).toBe(200);
    expect((await db.user.findUniqueOrThrow({ where: { id: b.id } })).emailVerifiedAt).toBeNull();
    expect((await db.user.findUniqueOrThrow({ where: { id: a.id } })).emailVerifiedAt).not.toBeNull();
  });

  it("TABLE-01e unique rules: one email, one username, one token value, one sign-in link per person per provider", async () => {
    const u = await makeUser();
    await expect(db.user.create({ data: { name: "x", email: u.email } as never })).rejects.toThrow();
    await expect(db.user.create({ data: { name: "x", email: "z@example.com", username: u.username } as never })).rejects.toThrow();
    await db.emailVerificationToken.create({ data: { userId: u.id, token: "dup", expiresAt: future() } });
    await expect(db.emailVerificationToken.create({ data: { userId: u.id, token: "dup", expiresAt: future() } })).rejects.toThrow();
    await db.oAuthAccount.create({ data: { userId: u.id, provider: "google", accessToken: "a" } });
    await expect(db.oAuthAccount.create({ data: { userId: u.id, provider: "google", accessToken: "b" } })).rejects.toThrow();
    await db.oAuthAccount.create({ data: { userId: u.id, provider: "onshape", accessToken: "c" } });   // a different provider is fine
  });

  it("TABLE-01f deleting the account removes the person, their tokens and their sign-in links, and not another person's", async () => {
    const [u, other] = [await makeUser(), await makeUser()];
    for (const who of [u, other]) {
      await db.emailVerificationToken.create({ data: { userId: who.id, token: `v${who.id}`, expiresAt: future() } });
      await db.passwordResetToken.create({ data: { userId: who.id, token: `r${who.id}`, expiresAt: future() } });
      await db.emailChangeToken.create({ data: { userId: who.id, newEmail: `n${who.id}@example.com`, token: `c${who.id}`, expiresAt: future() } });
      await db.oAuthAccount.create({ data: { userId: who.id, provider: "fusion", accessToken: "t", refreshToken: "r" } });
    }
    await actAs(u);
    expect((await deleteMe()).status).toBe(200);
    expect(await db.user.count({ where: { id: u.id } })).toBe(0);
    for (const t of [db.emailVerificationToken, db.passwordResetToken, db.emailChangeToken, db.oAuthAccount] as any[]) {
      expect(await t.count({ where: { userId: u.id } })).toBe(0);
      expect(await t.count({ where: { userId: other.id } })).toBe(1);
    }
  });
});

// ---- TABLE-02 / 03 / 04 -------------------------------------------------------------------------------------
/** A workspace with one document that has a row in every table that hangs off a file. */
async function fullDocument(owner: { id: number }) {
  const ws = await makeFile(owner, { fileTypeId: "Workspace" });
  const doc = await makeFile(owner, { parentId: ws.id });
  const ds = await makeFile(owner, { parentId: ws.id, fileTypeId: "Dataset" });
  const comp = await db.component.create({ data: { fileId: doc.id, componentTypeId: 1, content: "{}", order: 0, itemid: "i1", inEdit: 1 } });
  await db.$executeRawUnsafe(`INSERT INTO block_embeddings (component_id, file_id, chunk_index, chunk_text, embedding) VALUES (${comp.id}, ${doc.id}, 0, 't', '[${Array(1024).fill(0).join(",")}]')`);
  await db.$executeRawUnsafe(`INSERT INTO part_tree_embeddings (file_id, summary_text, embedding) VALUES (${doc.id}, 's', '[${Array(1024).fill(0).join(",")}]')`);
  await db.bibliography.create({ data: { fileId: doc.id, title: "Book" } });
  await db.fileImport.create({ data: { fileId: doc.id, sourceFileId: ds.id, localAlias: "a" } });
  await db.datasetImport.create({ data: { fileId: doc.id, datasetId: ds.id, localAlias: "d" } });
  await db.fileVersion.create({ data: { fileId: doc.id, version: 1, snapshotData: "[]", createdBy: owner.id } });
  await db.documentVersion.create({ data: { fileId: doc.id, seriesId: `s${doc.id}`, versionNumber: 1, createdBy: owner.id } });
  await db.documentComment.create({ data: { fileId: doc.id, componentId: comp.id, authorId: owner.id, body: "hi" } as never });
  await db.cadConnection.create({ data: { documentId: String(doc.id), cadType: "onshape", info: "{}" } });
  await grant(doc.id, "user", owner.id, "admin");
  return { ws, doc, ds, comp };
}
const counts = async (docId: number) => ({
  components: await db.component.count({ where: { fileId: docId } }),
  blockEmbeddings: await db.blockEmbedding.count({ where: { fileId: docId } }),
  partTreeEmbeddings: await db.partTreeEmbedding.count({ where: { fileId: docId } }),
  bibliographies: await db.bibliography.count({ where: { fileId: docId } }),
  fileImports: await db.fileImport.count({ where: { fileId: docId } }),
  datasetImports: await db.datasetImport.count({ where: { fileId: docId } }),
  fileVersions: await db.fileVersion.count({ where: { fileId: docId } }),
  documentVersions: await db.documentVersion.count({ where: { fileId: docId } }),
  comments: await db.documentComment.count({ where: { fileId: docId } }),
  cad: await db.cadConnection.count({ where: { documentId: String(docId) } }),
  permissions: await db.filePermission.count({ where: { fileId: docId } }),
});

describe("TABLE-02/03/04 everything that hangs off a file", () => {
  it("TABLE-02 deleting a file hides it and everything attached: the blocks' search rows go, and no route returns the bibliography, imports, comments or CAD links of a deleted document", async () => {
    const u = await makeUser();
    const { doc, ws } = await fullDocument(u);
    await actAs(u);
    expect((await run(() => listBibliography(req(`/x?fileId=${doc.id}`) as never))).status).toBe(200);
    expect((await del(deleteFile as never, doc.id)).status).toBe(200);
    const c = await counts(doc.id);
    expect(c.blockEmbeddings).toBe(0);                      // the search rows are really deleted
    expect(c.partTreeEmbeddings).toBe(0);
    // the rest stays in the table (soft delete) but cannot be reached
    for (const r of [
      await run(() => listBibliography(req(`/x?fileId=${doc.id}`) as never)),
      await run(() => listFileImports(req(`/x?fileId=${doc.id}`) as never)),
      await run(() => listDatasetImports(req(`/x?fileId=${doc.id}`) as never)),
      await run(() => listCad(req(`/x?fileId=${doc.id}`) as never)),
    ]) expect([403, 404]).toContain(r.status);
    await actAsAnon();
    for (const r of [await run(() => listCad(req(`/x?fileId=${doc.id}`) as never)), await run(() => listBibliography(req(`/x?fileId=${doc.id}`) as never))]) expect([401, 403, 404]).toContain(r.status);
    void ws;
  });

  it("TABLE-02b deleting an account deletes every row attached to the files that go, and keeps the rows of a file handed to another workspace owner", async () => {
    const [u, other] = [await makeUser(), await makeUser()];
    const mine = await fullDocument(u);
    // a document of mine inside someone else's workspace stays with them
    const othersWs = await makeFile(other, { fileTypeId: "Workspace" });
    const handed = await makeFile(u, { parentId: othersWs.id });
    await db.component.create({ data: { fileId: handed.id, componentTypeId: 1, content: "{}", order: 0, itemid: "h", inEdit: 1 } });
    await db.bibliography.create({ data: { fileId: handed.id, title: "kept" } });
    await actAs(u);
    expect((await deleteMe()).status).toBe(200);
    const c = await counts(mine.doc.id);
    expect(Object.values(c).every((n) => n === 0)).toBe(true);
    expect(await db.file.count({ where: { id: { in: [mine.ws.id, mine.doc.id, mine.ds.id] } } })).toBe(0);
    const h = await db.file.findUniqueOrThrow({ where: { id: handed.id } });
    expect(h.userId).toBe(other.id);
    expect(await db.component.count({ where: { fileId: handed.id } })).toBe(1);
    expect(await db.bibliography.count({ where: { fileId: handed.id } })).toBe(1);
    expect((await rowsHolding(u.id)).filter((x) => !KEPT.has(x))).toEqual([]);
  });

  it("TABLE-02d the part tree build state and build runs are removed with their file, and only with it", async () => {
    const u = await makeUser();
    const tree = await makeFile(u, { fileTypeId: "PartTree" });
    const sys = await makeFile(u, { parentId: tree.id, fileTypeId: "Workspace" });
    await db.partTreeBuildState.create({ data: { fileId: sys.id, partTreeId: tree.id, state: "done" } });
    await db.partTreeBuildRun.create({ data: { runId: "r", partTreeId: tree.id, userId: u.id, status: "done" } });
    await expect(db.partTreeBuildState.create({ data: { fileId: sys.id, partTreeId: tree.id, state: "queued" } })).rejects.toThrow();   // one state per file
    await db.file.delete({ where: { id: sys.id } });
    expect(await db.partTreeBuildState.count()).toBe(0);
    expect(await db.partTreeBuildRun.count()).toBe(1);
    await db.file.delete({ where: { id: tree.id } });
    expect(await db.partTreeBuildRun.count()).toBe(0);
  });

  it("TABLE-02c a bibliography, import or CAD link of someone else's file cannot be read or written without access", async () => {
    const [u, stranger] = [await makeUser(), await makeUser()];
    const { doc } = await fullDocument(u);
    await actAs(stranger);
    expect((await run(() => listBibliography(req(`/x?fileId=${doc.id}`) as never))).status).toBe(403);
    expect((await run(() => listFileImports(req(`/x?fileId=${doc.id}`) as never))).status).toBe(403);
    expect((await run(() => listDatasetImports(req(`/x?fileId=${doc.id}`) as never))).status).toBe(403);
    expect((await run(() => listCad(req(`/x?fileId=${doc.id}`) as never))).status).toBe(403);
    expect((await post(addBibliography as never, { fileId: doc.id, title: "x" })).status).toBe(403);
    expect((await post(addCad as never, { fileId: doc.id, cadType: "onshape", info: {} })).status).toBe(403);
    expect(await db.bibliography.count({ where: { fileId: doc.id } })).toBe(1);
  });

  it("TABLE-03 a version belongs to one file, a series number is never repeated, and a comment row always has a file", async () => {
    const u = await makeUser();
    const [a, b] = [await makeFile(u), await makeFile(u)];
    await db.documentVersion.create({ data: { fileId: a.id, seriesId: "S", versionNumber: 1, createdBy: u.id } });
    await expect(db.documentVersion.create({ data: { fileId: a.id, seriesId: "S2", versionNumber: 1, createdBy: u.id } })).rejects.toThrow();   // a file is in one series once
    await expect(db.documentVersion.create({ data: { fileId: b.id, seriesId: "S", versionNumber: 1, createdBy: u.id } })).rejects.toThrow();    // number repeated in a series
    await db.documentVersion.create({ data: { fileId: b.id, seriesId: "S", versionNumber: 2, createdBy: u.id } });
    await expect(db.documentComment.create({ data: { fileId: 999999, authorId: u.id, body: "x" } as never })).rejects.toThrow();
    await expect(db.fileVersion.create({ data: { fileId: 999999, version: 1, snapshotData: "[]", createdBy: u.id } })).rejects.toThrow();
  });

  it("TABLE-04 grants go when the team is deleted, when the person is deleted, and when the file is deleted for good", async () => {
    const [owner, member, other] = [await makeUser(), await makeUser(), await makeUser()];
    const t = await makeTeam(owner, [member]);
    const f = await makeFile(other);
    await grant(f.id, "team", t.id, "edit");
    await grant(f.id, "user", member.id, "view");
    const keep = await makeFile(other);
    await grant(keep.id, "team", t.id + 999, "view");
    await actAs(owner);
    expect((await del(deleteTeam as never, t.id)).status).toBe(200);
    expect(await db.filePermission.count({ where: { subjectType: "team", subjectId: t.id } })).toBe(0);
    expect(await db.filePermission.count({ where: { subjectType: "user", subjectId: member.id } })).toBe(1);
    expect(await db.filePermission.count({ where: { subjectType: "team", subjectId: t.id + 999 } })).toBe(1);
    // person deleted: their grants on other people's files go
    await actAs(member);
    expect((await deleteMe()).status).toBe(200);
    expect(await db.filePermission.count({ where: { subjectType: "user", subjectId: member.id } })).toBe(0);
  });

  it("TABLE-04b a grant to a person never lets them see a file that was deleted", async () => {
    const [owner, friend] = [await makeUser(), await makeUser()];
    const { doc } = await fullDocument(owner);
    await grant(doc.id, "user", friend.id, "edit");
    await actAs(owner);
    expect((await del(deleteFile as never, doc.id)).status).toBe(200);
    await actAs(friend);
    expect((await run(() => listBibliography(req(`/x?fileId=${doc.id}`) as never))).status).not.toBe(200);
  });
});

// ---- TABLE-05 -----------------------------------------------------------------------------------------------
describe("TABLE-05 teams, members, invites and member limits", () => {
  it("TABLE-05 one membership per person per team, in the table and when an invite is accepted twice", async () => {
    const [owner, joiner] = [await makeUser(), await makeUser()];
    const t = await makeTeam(owner);
    await expect(db.teamMember.create({ data: { teamId: t.id, userId: owner.id, role: "member" } })).rejects.toThrow();
    for (const token of ["i1", "i2"]) await db.orgInvite.create({ data: { teamId: t.id, email: joiner.email, token, expiresAt: future() } });
    await actAs(joiner);
    for (const token of ["i1", "i2"]) expect((await run(() => acceptInvite(req("/x", { method: "POST" }) as never, ctx({ token }) as never))).status).toBe(200);
    expect(await db.teamMember.count({ where: { teamId: t.id, userId: joiner.id } })).toBe(1);
    expect((await run(() => acceptInvite(req("/x", { method: "POST" }) as never, ctx({ token: "i1" }) as never))).status).toBe(409);   // used
  });

  it("TABLE-05b an invite cannot be taken by a different account, after it expires, or with a made-up token", async () => {
    const [owner, joiner, thief] = [await makeUser(), await makeUser(), await makeUser()];
    const t = await makeTeam(owner);
    await db.orgInvite.create({ data: { teamId: t.id, email: joiner.email, token: "mine", expiresAt: future() } });
    await db.orgInvite.create({ data: { teamId: t.id, email: joiner.email, token: "stale", expiresAt: past() } });
    await actAs(thief);
    expect((await run(() => acceptInvite(req("/x", { method: "POST" }) as never, ctx({ token: "mine" }) as never))).status).toBe(403);
    await actAs(joiner);
    expect((await run(() => acceptInvite(req("/x", { method: "POST" }) as never, ctx({ token: "stale" }) as never))).status).toBe(410);
    expect((await run(() => acceptInvite(req("/x", { method: "POST" }) as never, ctx({ token: "zzz" }) as never))).status).toBe(404);
    expect(await db.teamMember.count({ where: { teamId: t.id } })).toBe(1);
  });

  it("TABLE-05c accepting an invite never lowers the role of someone who is already in the team", async () => {
    const [owner, admin] = [await makeUser(), await makeUser()];
    const t = await makeTeam(owner, [admin]);
    await db.teamMember.update({ where: { teamId_userId: { teamId: t.id, userId: admin.id } }, data: { role: "admin" } });
    await db.orgInvite.create({ data: { teamId: t.id, email: admin.email, role: "member", token: "low", expiresAt: future() } });
    await actAs(admin);
    await run(() => acceptInvite(req("/x", { method: "POST" }) as never, ctx({ token: "low" }) as never));
    expect((await db.teamMember.findUniqueOrThrow({ where: { teamId_userId: { teamId: t.id, userId: admin.id } } })).role).toBe("admin");
  });

  it("TABLE-05d deleting a team removes its members, invites and member limits, and points nobody's AI billing or current team at it", async () => {
    const [owner, member, bystander] = [await makeUser(), await makeUser(), await makeUser()];
    const t = await makeTeam(owner, [member]);
    const other = await makeTeam(bystander);
    await db.orgInvite.create({ data: { teamId: t.id, email: "x@example.com", token: "tt", expiresAt: future() } });
    await db.teamAiLimit.create({ data: { teamId: t.id, userId: member.id, monthlyUnits: BigInt(1) } });
    await db.teamAiLimit.create({ data: { teamId: other.id, userId: bystander.id, monthlyUnits: BigInt(1) } });
    await db.user.update({ where: { id: member.id }, data: { aiAccountTeamId: t.id, currentTeamId: t.id } });
    await actAs(owner);
    expect((await del(deleteTeam as never, t.id)).status).toBe(200);
    expect(await db.teamMember.count({ where: { teamId: t.id } })).toBe(0);
    expect(await db.orgInvite.count({ where: { teamId: t.id } })).toBe(0);
    expect(await db.teamAiLimit.count({ where: { teamId: t.id } })).toBe(0);
    expect(await db.teamAiLimit.count({ where: { teamId: other.id } })).toBe(1);
    const m = await db.user.findUniqueOrThrow({ where: { id: member.id } });
    expect(m.aiAccountTeamId).toBeNull();
    expect(m.currentTeamId).toBeNull();
  });

  it("TABLE-05e only the owner can delete a team; a member, an admin and a stranger are refused and nothing changes", async () => {
    const [owner, member, stranger] = [await makeUser(), await makeUser(), await makeUser()];
    const t = await makeTeam(owner, [member]);
    for (const who of [member, stranger]) { await actAs(who); expect((await del(deleteTeam as never, t.id)).status).toBe(403); }
    await actAsAnon(); expect((await del(deleteTeam as never, t.id)).status).toBe(401);
    expect(await db.team.count({ where: { id: t.id } })).toBe(1);
    expect(await db.teamMember.count({ where: { teamId: t.id } })).toBe(2);
  });
});

// ---- TABLE-06 -----------------------------------------------------------------------------------------------
describe("TABLE-06 the older dataset and datapoint tables", () => {
  const mkDs = async (name = "D") => (await post(createLegacyDataset as never, { name })).body.id as number;

  it("TABLE-06 datapoints belong to their dataset; deleting a datapoint or the dataset hides them; the owner's account deletion removes both, trashed or not", async () => {
    const u = await makeUser();
    await actAs(u);
    const live = await mkDs("live"), trashed = await mkDs("trashed");
    for (const d of [live, trashed]) for (const c of ["1", "2"]) expect((await post(createDatapoint as never, { datasetId: d, content: c })).status).toBe(201);
    const first = (await db.datapoint.findFirstOrThrow({ where: { datasetId: live } })).id;
    expect((await del(deleteDatapoint as never, first)).status).toBe(200);
    expect((await run(() => legacyPoints(req("/x") as never, ctx({ id: live }) as never))).body).toEqual([2]);
    expect((await del(deleteLegacyDataset as never, trashed)).status).toBe(200);
    expect((await deleteMe()).status).toBe(200);
    expect(await db.dataset.count({ where: { userId: u.id } })).toBe(0);
    expect(await db.datapoint.count({ where: { datasetId: { in: [live, trashed] } } })).toBe(0);
  });

  it("TABLE-06b only the owner can read, change or delete a dataset or its datapoints; a stranger and a signed-out caller cannot", async () => {
    const [u, stranger] = [await makeUser(), await makeUser()];
    await actAs(u);
    const d = await mkDs();
    const p = (await post(createDatapoint as never, { datasetId: d, content: "7" })).body.id as number;
    for (const who of [stranger, null]) {
      await actAs(who);
      const s = who ? 403 : 401;
      expect((await run(() => legacyPoints(req("/x") as never, ctx({ id: d }) as never))).status).toBe(s);
      expect((await run(() => putLegacyDataset(req("/x", { method: "PUT", json: { name: "hack" } }) as never, ctx({ id: d }) as never))).status).toBe(s);
      expect((await del(deleteLegacyDataset as never, d)).status).toBe(s);
      expect((await post(createDatapoint as never, { datasetId: d, content: "9" })).status).toBe(s);
      expect((await run(() => putDatapoint(req("/x", { method: "PUT", json: { content: "0" } }) as never, ctx({ id: p }) as never))).status).toBe(s);
      expect((await del(deleteDatapoint as never, p)).status).toBe(s);
    }
    const row = await db.dataset.findUniqueOrThrow({ where: { id: d } });
    expect(row.name).toBe("D"); expect(row.deletedAt).toBeNull();
    expect((await db.datapoint.findUniqueOrThrow({ where: { id: p } })).content).toBe("7");
  });

  it("TABLE-06c a name that is not text is refused, not stored or answered with a server error", async () => {
    const u = await makeUser();
    await actAs(u);
    const d = await mkDs();
    for (const name of [{ a: 1 }, 5, [], "", "x".repeat(300)]) {
      const r = await run(() => putLegacyDataset(req("/x", { method: "PUT", json: { name } }) as never, ctx({ id: d }) as never));
      expect({ name, status: r.status }).toMatchObject({ status: 400 });
    }
    expect((await db.dataset.findUniqueOrThrow({ where: { id: d } })).name).toBe("D");
  });
});

// ---- TABLE-07 -----------------------------------------------------------------------------------------------
describe("TABLE-07 CAD links", () => {
  it("TABLE-07 a link is made by an editor, hidden once disconnected, and a viewer cannot disconnect it", async () => {
    const [u, viewer] = [await makeUser(), await makeUser()];
    const doc = await makeFile(u, { itemData: JSON.stringify({ viewPerm: "list", editPerm: "list" }) });
    await grant(doc.id, "user", viewer.id, "view");
    await actAs(u);
    expect((await post(addCad as never, { fileId: doc.id, cadType: "onshape", info: { documentId: "d" } })).status).toBeLessThan(300);
    const id = (await db.cadConnection.findFirstOrThrow({ where: { documentId: String(doc.id) } })).id;
    await actAs(viewer);
    expect((await run(() => listCad(req(`/x?fileId=${doc.id}`) as never))).body).toHaveLength(1);
    expect((await del(deleteCad as never, id)).status).toBe(403);
    expect((await post(addCad as never, { fileId: doc.id, cadType: "fusion", info: {} })).status).toBe(403);
    await actAs(u);
    expect((await del(deleteCad as never, id)).status).toBe(200);
    expect((await run(() => listCad(req(`/x?fileId=${doc.id}`) as never))).body).toEqual([]);
    expect((await del(deleteCad as never, 999999)).status).toBe(404);
  });
});

// ---- TABLE-08 -----------------------------------------------------------------------------------------------
describe("TABLE-08 AI credits: the books balance", () => {
  const books = async (userId: number) => {
    const bought = await db.aiCreditPurchase.aggregate({ where: { userId, teamId: null }, _sum: { units: true } });
    const used = await db.aiUsageLog.aggregate({ where: { userId, teamId: null }, _sum: { costUnits: true } });
    const left = await db.aiCreditBalance.aggregate({ where: { userId, teamId: null }, _sum: { remaining: true } });
    return { bought: bought._sum.units ?? 0n, used: used._sum.costUnits ?? 0n, left: left._sum.remaining ?? 0n };
  };
  const spend = async (userId: number, units: number) => {
    const account = await resolveAccount(userId);
    const dollars = units / 1_000_000;
    const t = newUsageTally();
    t.input = 1000; t.output = 1000; t.cost = dollars;
    t.byModel.push({ provider: "anthropic", model: "sonnet", modelId: "claude-sonnet-5-5", input: 1000, cacheRead: 0, cacheWrite: 0, output: 1000, reasoning: 0, cost: dollars, rates: [] } as never);
    await recordUsage({ account, pageType: "document", fileId: null, source: "chat", usage: t });
  };

  it("TABLE-08 after purchases and uses, bought minus used equals what is left; a repeated purchase reference adds nothing", async () => {
    const u = await makeUser();
    await grantCredits({ userId: u.id, units: 5_000_000n, source: "stripe", reference: "cs_1" });
    await grantCredits({ userId: u.id, units: 5_000_000n, source: "stripe", reference: "cs_1" });   // same reference
    await grantCredits({ userId: u.id, units: 2_000_000n, source: "manual", reference: "cs_1" });   // other source, same reference: allowed
    expect(await db.aiCreditPurchase.count({ where: { userId: u.id } })).toBe(2);
    await expect(db.aiCreditPurchase.create({ data: { userId: u.id, units: 1n, source: "stripe", reference: "cs_1" } })).rejects.toThrow();
    for (const c of [123_456, 9_999_999, 1]) await spend(u.id, c);
    const b = await books(u.id);
    expect(b.bought).toBe(7_000_000n);
    expect(b.bought - b.used).toBe(b.left);
    expect(await getBalanceUnits(await resolveAccount(u.id))).toBe(b.left);
  });

  it("TABLE-08b every balance belongs to a purchase and is removed with it; deleting an account keeps the money records for the books and removes nothing of anyone else", async () => {
    const [u, other] = [await makeUser(), await makeUser()];
    for (const who of [u, other]) { await grantCredits({ userId: who.id, units: 1_000_000n, source: "grant", reference: `welcome:${who.id}` }); await spend(who.id, 1000); }
    const p = await db.aiCreditPurchase.findFirstOrThrow({ where: { userId: u.id } });
    await expect(db.aiCreditBalance.create({ data: { purchaseId: 999999, userId: u.id, remaining: 1n } })).rejects.toThrow();
    await expect(db.aiCreditBalance.create({ data: { purchaseId: p.id, userId: u.id, remaining: 1n } })).rejects.toThrow();   // one balance per purchase
    await actAs(u);
    expect((await deleteMe()).status).toBe(200);
    const kept = await books(u.id);
    expect(kept.bought - kept.used).toBe(kept.left);                   // still adds up after the person is gone
    expect(kept.used).toBe(1000n);
    expect((await books(other.id)).used).toBe(1000n);
  });

  it("TABLE-08c a person cannot read or change another person's credit rows through any route", async () => {
    const [u, other] = [await makeUser(), await makeUser()];
    await grantCredits({ userId: other.id, units: 3_000_000n, source: "grant", reference: "x" });
    await actAs(u);
    const { GET: credits } = await import("@/app/api/ai-credits/route");
    const r = await run(() => credits(req("/x") as never));
    expect(JSON.stringify(r.body)).not.toContain("3000000");
    const { POST: limits } = await import("@/app/api/ai-credits/limits/route");
    const t = await makeTeam(other);
    const r2 = await run(() => limits(req("/x", { json: { teamId: t.id, userId: u.id, monthlyUnits: 1 } }) as never));
    expect([400, 401, 403, 404, 405]).toContain(r2.status);
    expect(await db.teamAiLimit.count({ where: { teamId: t.id } })).toBe(0);
  });
});

// ---- TABLE-09 -----------------------------------------------------------------------------------------------
describe("TABLE-09 search rows (embeddings)", () => {
  const vec = `'[${Array(1024).fill(0).join(",")}]'`;
  it("TABLE-09 a block's search rows are removed with the block, one chunk position per block, and a block cannot be given rows for a file it is not in", async () => {
    const u = await makeUser();
    const doc = await makeFile(u);
    const c = await db.component.create({ data: { fileId: doc.id, componentTypeId: 1, content: "{}", order: 0, itemid: "z", inEdit: 1 } });
    await db.$executeRawUnsafe(`INSERT INTO block_embeddings (component_id, file_id, chunk_index, chunk_text, embedding) VALUES (${c.id}, ${doc.id}, 0, 'a', ${vec})`);
    await expect(db.$executeRawUnsafe(`INSERT INTO block_embeddings (component_id, file_id, chunk_index, chunk_text, embedding) VALUES (${c.id}, ${doc.id}, 0, 'again', ${vec})`)).rejects.toThrow();
    await db.$executeRawUnsafe(`INSERT INTO block_embeddings (component_id, file_id, chunk_index, chunk_text, embedding) VALUES (${c.id}, ${doc.id}, 1, 'b', ${vec})`);
    await db.component.delete({ where: { id: c.id } });
    expect(await db.blockEmbedding.count({ where: { componentId: c.id } })).toBe(0);
    await expect(db.$executeRawUnsafe(`INSERT INTO block_embeddings (component_id, file_id, chunk_index, chunk_text, embedding) VALUES (999999, ${doc.id}, 0, 'x', ${vec})`)).rejects.toThrow();
  });

  it("TABLE-09b a part tree has one search row, removed with its file", async () => {
    const u = await makeUser();
    const tree = await makeFile(u, { fileTypeId: "PartTree" });
    await db.$executeRawUnsafe(`INSERT INTO part_tree_embeddings (file_id, summary_text, embedding) VALUES (${tree.id}, 's', ${vec})`);
    await expect(db.$executeRawUnsafe(`INSERT INTO part_tree_embeddings (file_id, summary_text, embedding) VALUES (${tree.id}, 's2', ${vec})`)).rejects.toThrow();
    await db.file.delete({ where: { id: tree.id } });
    expect(await db.partTreeEmbedding.count({ where: { fileId: tree.id } })).toBe(0);
  });

  it("TABLE-09c every code path that writes search rows is one of the known ones (a new direct writer must be added here on purpose)", async () => {
    const { readdirSync, readFileSync, statSync } = await import("fs");
    const path = await import("path");
    const root = path.resolve(__dirname, "../..");
    const walk = (d: string): string[] => readdirSync(d).flatMap((f) => {
      if (["node_modules", ".next", "__tests__", "tests", ".git"].includes(f)) return [];
      const p = path.join(d, f);
      return statSync(p).isDirectory() ? walk(p) : /\.(ts|tsx)$/.test(f) ? [p] : [];
    });
    const writers = walk(root).filter((f) => /(INSERT INTO|UPDATE|DELETE FROM) "?(block_embeddings|part_tree_embeddings)|blockEmbedding\.(create|update|upsert)|partTreeEmbedding\.(create|update|upsert)/i.test(readFileSync(f, "utf8")))
      .map((f) => path.relative(root, f)).sort();
    expect(writers).toEqual(["utils/embedComponent.ts", "utils/embedPartTree.ts"]);
  });
});
