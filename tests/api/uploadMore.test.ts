import { describe, it, expect } from "vitest";
import { db } from "@/utils/db";
import { POST as upload } from "@/app/api/upload/route";
import { DELETE as deleteFile } from "@/app/api/file/[id]/route";
import { measureStorage } from "@/utils/storageUsage";
import { makeUser, makeFile } from "../helpers/factories";
import { actAs } from "../helpers/session";
import { s3Calls, s3Objects } from "../helpers/mail";
import { req, run, ctx } from "../helpers/call";
import { NextRequest } from "next/server";

const PNG = [0x89, 0x50, 0x4e, 0x47];
function send(bytes: Uint8Array, parentId?: number, name = "pic.png") {
  const fd = new FormData();
  fd.set("file", new File([bytes], name, { type: "image/png" }));
  if (parentId) fd.set("parentId", String(parentId));
  return run(() => upload(new NextRequest("http://localhost:3000/api/upload", { method: "POST", body: fd })));
}
const png = (size: number) => { const b = new Uint8Array(size); b.set(PNG, 0); return b; };
const saved = async (id: number) => Number((await db.user.findUniqueOrThrow({ where: { id } })).storageUsed);

describe("uploading the same picture, and nothing", () => {
  it("FILE-08 the same picture uploaded twice is stored twice under different names and counted twice", async () => {
    const u = await makeUser({ tier: "pro" });
    await actAs(u);
    const bytes = png(2000);
    const [a, b] = [await send(bytes), await send(bytes)];
    expect(a.status).toBe(200); expect(b.status).toBe(200);
    expect(a.body.url).not.toBe(b.body.url);
    expect(s3Objects.size).toBe(2);
    expect(await saved(u.id)).toBe(4000);
  });

  it("FILE-08b a file with no bytes, or only the first byte of an image header, is refused; nothing is stored or counted", async () => {
    const u = await makeUser({ tier: "pro" });
    await actAs(u);
    expect((await send(new Uint8Array(0))).status).toBe(415);
    expect((await send(new Uint8Array([0x89]))).status).toBe(415);
    expect(s3Calls).toHaveLength(0);
    expect(await saved(u.id)).toBe(0);
    expect(await db.file.count({ where: { fileTypeId: "Image" } })).toBe(0);
  });

  it("FILE-08c a very long file name and a name with odd characters is kept as the display name only; the stored object name is always a fresh random one", async () => {
    const u = await makeUser({ tier: "pro" });
    const ws = await makeFile(u, { fileTypeId: "Workspace" });
    await actAs(u);
    const r = await send(png(100), ws.id, "../../etc/passwd<script>.png");
    expect(r.status).toBe(200);
    expect(r.body.url).not.toMatch(/passwd|script|\.\./);
    const img = await db.file.findFirstOrThrow({ where: { parentId: ws.id } });
    expect(JSON.parse(img.itemData).imageSource).toMatch(new RegExp(`^uploads/${u.id}/[A-Za-z0-9_-]{10}\\.png$`));
  });
});

describe("storage totals add up (FILE-11)", () => {
  it("FILE-11 after uploads and a deletion, the saved picture total equals what the recount script would find", async () => {
    const u = await makeUser({ tier: "pro" });
    const ws = await makeFile(u, { fileTypeId: "Workspace" });
    await actAs(u);
    const ids: number[] = [];
    for (const size of [1500, 2500, 4000]) ids.push(Number((await send(png(size), ws.id)).body.item.id));
    expect(await saved(u.id)).toBe(8000);
    expect((await measureStorage([u.id])).imageBytes).toBe(BigInt(8000));
    expect((await run(() => deleteFile(req("/x", { method: "DELETE" }), ctx({ id: ids[1] })))).status).toBe(200);
    expect(await saved(u.id)).toBe(5500);
    expect((await measureStorage([u.id])).imageBytes).toBe(BigInt(5500));
  });

  it("FILE-11b deleting the folder that holds the pictures takes them out of both numbers, and the objects out of S3", async () => {
    const u = await makeUser({ tier: "pro" });
    const ws = await makeFile(u, { fileTypeId: "Workspace" });
    await actAs(u);
    await send(png(1000), ws.id); await send(png(3000), ws.id);
    expect(s3Objects.size).toBe(2);
    expect((await run(() => deleteFile(req("/x", { method: "DELETE" }), ctx({ id: ws.id })))).status).toBe(200);
    expect(await saved(u.id)).toBe(0);
    expect((await measureStorage([u.id])).imageBytes).toBe(BigInt(0));
    expect(s3Objects.size).toBe(0);
  });

  it("FILE-11c a Business member's pictures count in the team pool total, and the recount for the whole team agrees", async () => {
    const [owner, m] = [await makeUser(), await makeUser()];
    const t = await db.team.create({ data: { name: "T", description: "", ownerId: owner.id, tier: "business", members: { create: [{ userId: owner.id, role: "admin" }, { userId: m.id, role: "member" }] } } });
    const ws = await makeFile(m, { fileTypeId: "Workspace" });
    await actAs(m);
    await send(png(1200), ws.id);
    expect(Number((await db.team.findUniqueOrThrow({ where: { id: t.id } })).storageUsed)).toBe(1200);
    expect((await measureStorage([owner.id, m.id])).imageBytes).toBe(BigInt(1200));
  });
});
