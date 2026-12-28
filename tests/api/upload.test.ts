import { describe, it, expect } from "vitest";
import { db } from "@/utils/db";
import { POST as upload } from "@/app/api/upload/route";
import { checkStorageQuota, incrementStorageUsed, decrementStorageUsed } from "@/utils/storage";
import { makeUser, makeFile, makeTeam, setPerm } from "../helpers/factories";
import { actAs, actAsAnon } from "../helpers/session";
import { s3Calls } from "../helpers/mail";
import { run } from "../helpers/call";
import { NextRequest } from "next/server";

/** Bytes that start like a real image of the given type, padded to the size. */
function realBytes(type: string, size: number) {
  const heads: Record<string, number[]> = {
    "image/png": [0x89, 0x50, 0x4e, 0x47],
    "image/jpeg": [0xff, 0xd8, 0xff],
    "image/gif": [0x47, 0x49, 0x46, 0x38],
    "image/webp": [0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50],
  };
  const out = new Uint8Array(size);
  out.set(heads[type] ?? [], 0);
  return out;
}

function uploadReq(opts: { type?: string; size?: number; parentId?: number; noFile?: boolean } = {}) {
  const fd = new FormData();
  if (!opts.noFile) fd.set("file", new File([realBytes(opts.type ?? "image/png", opts.size ?? 100)], "pic.png", { type: opts.type ?? "image/png" }));
  if (opts.parentId) fd.set("parentId", String(opts.parentId));
  return new NextRequest("http://localhost:3000/api/upload", { method: "POST", body: fd });
}
const up = (o?: Parameters<typeof uploadReq>[0]) => run(() => upload(uploadReq(o)));

describe("image upload", () => {
  it("FILE-01 Free is refused with a clear message; Pro and Business are accepted", async () => {
    const free = await makeUser();
    await actAs(free);
    const r = await up();
    expect(r.status).toBe(403);
    expect(r.body.error).toMatch(/Pro or Business/);
    expect(s3Calls).toHaveLength(0);
    const pro = await makeUser({ tier: "pro" });
    await actAs(pro);
    expect((await up()).status).toBe(200);
    const owner = await makeUser(); const m = await makeUser();
    const t = await makeTeam(owner, [m]);
    await db.team.update({ where: { id: t.id }, data: { tier: "business" } });
    await actAs(m);
    expect((await up()).status).toBe(200);
  });

  it("FILE-01b upload needs a login", async () => {
    await actAsAnon();
    expect((await up()).status).toBe(401);
  });

  it("FILE-02 only JPEG, PNG, GIF and WebP up to 10 MB are accepted; no file is a 400", async () => {
    await actAs(await makeUser({ tier: "pro" }));
    expect((await up({ type: "application/x-msdownload" })).status).toBe(415);
    expect((await up({ type: "text/html" })).status).toBe(415);
    expect((await up({ type: "image/svg+xml" })).status).toBe(415);
    expect((await up({ size: 10 * 1024 * 1024 + 1 })).status).toBe(413);
    expect((await up({ noFile: true })).status).toBe(400);
    for (const type of ["image/jpeg", "image/png", "image/gif", "image/webp"]) expect((await up({ type })).status).toBe(200);
  });

  it("FILE-02b a file whose real content is not an image is refused even with an image content type", async () => {
    await actAs(await makeUser({ tier: "pro" }));
    const fd = new FormData();
    fd.set("file", new File(["<script>alert(1)</script>"], "evil.png", { type: "image/png" }));
    const r = await run(() => upload(new NextRequest("http://localhost:3000/api/upload", { method: "POST", body: fd })));
    expect(r.status).toBe(415);
  });

  it("FILE-03 an upload adds to the user's storage; a Business member's goes to the team pool", async () => {
    const pro = await makeUser({ tier: "pro" });
    await actAs(pro);
    await up({ size: 1000 });
    expect(Number((await db.user.findUniqueOrThrow({ where: { id: pro.id } })).storageUsed)).toBe(1000);
    const owner = await makeUser(); const m = await makeUser();
    const t = await makeTeam(owner, [m]);
    await db.team.update({ where: { id: t.id }, data: { tier: "business" } });
    await actAs(m);
    await up({ size: 500 });
    expect(Number((await db.team.findUniqueOrThrow({ where: { id: t.id } })).storageUsed)).toBe(500);
    expect(Number((await db.user.findUniqueOrThrow({ where: { id: m.id } })).storageUsed)).toBe(0);
  });

  it("FILE-03b removing storage never goes below zero", async () => {
    const u = await makeUser({ tier: "pro" });
    await incrementStorageUsed(u.id, 100);
    await decrementStorageUsed(u.id, 500);
    expect(Number((await db.user.findUniqueOrThrow({ where: { id: u.id } })).storageUsed)).toBe(0);
  });

  it("FILE-04 a person on several Business teams uses the one they own, otherwise the oldest", async () => {
    const [a, b, me] = [await makeUser(), await makeUser(), await makeUser()];
    const t1 = await makeTeam(a, [me]); const t2 = await makeTeam(b, [me]);
    for (const t of [t1, t2]) await db.team.update({ where: { id: t.id }, data: { tier: "business" } });
    expect((await checkStorageQuota(me.id)).teamId).toBe(t1.id);
    const mine = await makeTeam(me);
    await db.team.update({ where: { id: mine.id }, data: { tier: "business" } });
    expect((await checkStorageQuota(me.id)).teamId).toBe(mine.id);
  });

  it("FILE-05 going over the included amount is allowed (it is billed later)", async () => {
    const u = await makeUser({ tier: "pro", storageUsed: BigInt(5 * 1024 ** 3) });
    await actAs(u);
    expect((await up()).status).toBe(200);
  });

  it("FILE-06 uploading into a workspace you cannot edit is refused", async () => {
    const owner = await makeUser();
    const ws = await makeFile(owner, { fileTypeId: "Workspace" });
    await setPerm(ws.id, { viewPerm: "everyone", editPerm: "list" });
    await actAs(await makeUser({ tier: "pro" }));
    const r = await up({ parentId: ws.id });
    expect(r.status).toBe(403);
    expect(await db.file.count({ where: { parentId: ws.id } })).toBe(0);
  });
});
