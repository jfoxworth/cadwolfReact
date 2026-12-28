// The batch lookups and the CAD push answer only for files the caller may use.
import { describe, it, expect } from "vitest";
import { db } from "@/utils/db";
import { POST as importBatch } from "@/app/api/file-import/batch/route";
import { POST as cadBatch } from "@/app/api/cad-connection/batch/route";
import { POST as push } from "@/app/api/cad-connection/[id]/push/route";
import { makeUser, makeFile, setPerm, grant } from "../helpers/factories";
import { actAs, actAsAnon } from "../helpers/session";
import { req, run, ctx } from "../helpers/call";

async function scene() {
  const owner = await makeUser();
  const priv = await makeFile(owner, { fileTypeId: "Document" });
  const pub = await makeFile(owner, { fileTypeId: "Document" });
  await setPerm(priv.id, { viewPerm: "list", editPerm: "list" });
  await setPerm(pub.id, { viewPerm: "everyone", editPerm: "list" });
  for (const f of [priv, pub]) {
    await db.fileImport.create({ data: { fileId: f.id, sourceFileId: 1, sourceVariableName: "x", localAlias: "x" } });
    await db.cadConnection.create({ data: { documentId: String(f.id), cadType: "onshape", info: JSON.stringify({ documentId: "d", workspaceId: "w", elementId: "e", equations: [] }) } });
  }
  return { owner, priv, pub };
}
const imports = (ids: unknown) => run(() => importBatch(req("/api/file-import/batch", { json: { fileIds: ids } })));
const conns = (ids: unknown) => run(() => cadBatch(req("/api/cad-connection/batch", { json: { fileIds: ids } })));

describe("batch lookups", () => {
  it("SEC-20 file-import/batch: signed out gets only public files' imports; a stranger the same; the owner and a viewer get both", async () => {
    const { owner, priv, pub } = await scene();
    await actAsAnon();
    expect((await imports([priv.id, pub.id])).body.map((r: { fileId: number }) => r.fileId)).toEqual([pub.id]);
    await actAs(await makeUser());
    expect((await imports([priv.id, pub.id])).body).toHaveLength(1);
    const viewer = await makeUser();
    await grant(priv.id, "user", viewer.id, "view");
    await actAs(viewer);
    expect((await imports([priv.id, pub.id])).body).toHaveLength(2);
    await actAs(owner);
    expect((await imports([priv.id, pub.id])).body).toHaveLength(2);
  });

  it("SEC-21 cad-connection/batch: the same rule", async () => {
    const { owner, priv, pub } = await scene();
    await actAsAnon();
    expect((await conns([priv.id, pub.id])).body.map((c: { fileId: number }) => c.fileId)).toEqual([pub.id]);
    await actAs(await makeUser());
    expect((await conns([priv.id, pub.id])).body).toHaveLength(1);
    await actAs(owner);
    expect((await conns([priv.id, pub.id])).body).toHaveLength(2);
  });

  it.each([["not a list", "7"], ["empty", []], ["names that are not numbers", ["a", "1; DROP", null, -3, 1.5]]])("SEC-22 bad input (%s) gives an empty answer, not an error", async (_n, ids) => {
    await scene();
    await actAsAnon();
    for (const call of [imports, conns]) {
      const r = await call(ids);
      expect(r.status).toBe(200);
      expect(r.body).toEqual([]);
    }
  });

  it("SEC-23 a list of 100,000 ids is cut to 500 and still answers", async () => {
    const { pub } = await scene();
    await actAsAnon();
    const r = await imports([pub.id, ...Array.from({ length: 100_000 }, (_, i) => i + 10_000_000)]);
    expect(r.status).toBe(200);
    expect(r.body).toHaveLength(1);
  });
});

describe("cad-connection push", () => {
  const doPush = (id: number) => run(() => push(req(`/api/cad-connection/${id}/push`, { json: { results: {} } }), ctx({ id })));

  it("SEC-24 signed out is refused; a stranger and a viewer are refused; an editor and the owner get through to the push", async () => {
    const { owner, pub } = await scene();
    const c = await db.cadConnection.findFirstOrThrow({ where: { documentId: String(pub.id) } });
    await actAsAnon();
    const anon = await doPush(c.id);
    expect(anon.status).toBe(401);
    await actAs(await makeUser());
    expect((await doPush(c.id)).status).toBe(403);
    const viewer = await makeUser();
    await grant(pub.id, "user", viewer.id, "view");
    await actAs(viewer);
    expect((await doPush(c.id)).status).toBe(403);
    const editor = await makeUser();
    await grant(pub.id, "user", editor.id, "edit");
    await actAs(editor);
    expect((await doPush(c.id)).status).toBe(200); // no equations to push: answers { pushed: 0 }
    await actAs(owner);
    expect((await doPush(c.id)).status).toBe(200);
  });
});
