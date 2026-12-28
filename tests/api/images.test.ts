// Uploaded images are private in S3 and served only to our own pages.
import { describe, it, expect } from "vitest";
import { NextRequest } from "next/server";
import { POST as upload } from "@/app/api/upload/route";
import { GET as image } from "@/app/api/image/[...path]/route";
import { imagesForAi } from "@/utils/imageAccess";
import { makeUser, makeFile } from "../helpers/factories";
import { actAs, actAsAnon } from "../helpers/session";
import { s3Calls, s3Objects } from "../helpers/mail";
import { run, req, ctx } from "../helpers/call";
import { db } from "@/utils/db";
import { DELETE as deleteFile } from "@/app/api/file/[id]/route";
import { otherBucketAddresses, rewriteLegacyImageAddresses } from "@/utils/legacyImageAddress";

const PNG = new Uint8Array([137, 80, 78, 71, 1, 2, 3]);

async function uploadAs(user: { id: number }) {
  await actAs(user);
  const fd = new FormData();
  fd.set("file", new File([PNG], "pic.png", { type: "image/png" }));
  const r = await run(() => upload(new NextRequest("http://localhost:3000/api/upload", { method: "POST", body: fd })));
  expect(r.status).toBe(200);
  return r.body as { url: string };
}

/** Opens an image the way a browser would, with the headers it sends. */
const get = (url: string, headers: Record<string, string> = {}) =>
  run(() => image(new NextRequest(`http://localhost:3000${url}`, { headers: { host: "localhost:3000", ...headers } }), { params: Promise.resolve({ path: url.replace("/api/image/", "").split("/") }) }));
const fromPage = { "sec-fetch-site": "same-origin", "sec-fetch-dest": "image" };

describe("uploaded images are private", () => {
  it("FILE-07 an upload is stored with no public ACL and its address is the app's, not a bucket address", async () => {
    const { url } = await uploadAs(await makeUser({ tier: "pro" }));
    expect(url).toMatch(/^\/api\/image\/uploads\/\d+\/[A-Za-z0-9_-]{10}\.png$/);
    expect((s3Calls[0] as { input: { ACL?: string } }).input.ACL).toBeUndefined();
  });

  it("FILE-07a a request from one of our pages gets the image, whoever is signed in, or nobody (a public document)", async () => {
    const { url } = await uploadAs(await makeUser({ tier: "pro" }));
    for (const who of ["uploader", "other", "anon"]) {
      if (who === "other") await actAs(await makeUser()); else if (who === "anon") await actAsAnon();
      const r = await get(url, fromPage);
      expect(r.status).toBe(200);
      expect(r.headers.get("content-type")).toBe("image/png");
      expect(r.headers.get("x-content-type-options")).toBe("nosniff");
    }
  });

  it.each([
    ["the address opened on its own", { "sec-fetch-site": "none", "sec-fetch-dest": "document" }],
    ["a page on another website", { "sec-fetch-site": "cross-site" }],
    ["a page on another subdomain", { "sec-fetch-site": "same-site" }],
    ["a plain request with no browser headers", {}],
    ["an old browser, from another website", { referer: "https://evil.example/page" }],
  ])("FILE-07b %s gets a 404", async (_n, headers) => {
    const { url } = await uploadAs(await makeUser({ tier: "pro" }));
    expect((await get(url, headers)).status).toBe(404);
  });

  it("FILE-07c an old browser that sends no Sec-Fetch headers is accepted when its Referer is our own page", async () => {
    const { url } = await uploadAs(await makeUser({ tier: "pro" }));
    expect((await get(url, { referer: "http://localhost:3000/document/abc" })).status).toBe(200);
  });

  it.each([
    ["a file that is not an upload", "stock/steps1.png"],
    ["a path out of the folder", "uploads/1/../2/abcdefghij.png"],
    ["a wrong extension", "uploads/1/abcdefghij.svg"],
    ["a name of the wrong length", "uploads/1/abc.png"],
  ])("FILE-07g %s is refused without asking S3", async (_n, key) => {
    const before = s3Calls.length;
    const r = await get(`/api/image/${key}`, fromPage);
    expect(r.status).toBe(404);
    expect(s3Calls.length).toBe(before);
  });

  it("FILE-07h an image missing from the bucket is a 404, not an error", async () => {
    const { url } = await uploadAs(await makeUser({ tier: "pro" }));
    s3Objects.clear();
    expect((await get(url, fromPage)).status).toBe(404);
  });
});

describe("images sent to the AI", () => {
  it("AI-60 a private upload is sent as the picture itself, a missing one is left out, other addresses pass through", async () => {
    const { url } = await uploadAs(await makeUser({ tier: "pro" }));
    const missing = "/api/image/uploads/1/zzzzzzzzzz.png";
    expect(await imagesForAi([url, missing, "https://example.com/a.png"])).toEqual([
      `data:image/png;base64,${Buffer.from(PNG).toString("base64")}`,
      "https://example.com/a.png",
    ]);
  });
});

describe("old public image addresses", () => {
  it("FILE-07i saved S3 addresses of uploads are rewritten to the app's address, in every form AWS uses, and nothing else is touched", () => {
    const key = "uploads/7/Ab3dE5gH1j.png";
    const text = [
      `{"src":"https://cadwolf.s3.us-west-2.amazonaws.com/${key}"}`,
      `<img src="https://cadwolf.s3.amazonaws.com/${key}">`,
      `https://s3-us-west-2.amazonaws.com/cadwolf/${key}`,
      `https://s3.us-west-2.amazonaws.com/cadwolf/${key}`,
    ].join(" ");
    const out = rewriteLegacyImageAddresses(text, "cadwolf");
    expect(out.count).toBe(4);
    expect(out.text).not.toContain("amazonaws");
    expect(out.text.match(/\/api\/image\/uploads\/7\/Ab3dE5gH1j\.png/g)).toHaveLength(4);
    // already the app's address, a stock picture, another bucket, and a key of the wrong shape stay as they are
    const same = `/api/image/${key} https://cadwolf.s3.amazonaws.com/stock/steps1.png https://other.s3.amazonaws.com/${key} https://cadwolf.s3.amazonaws.com/uploads/7/short.png`;
    expect(rewriteLegacyImageAddresses(same, "cadwolf")).toEqual({ text: same, count: 0 });
  });

  it("FILE-07j addresses in the bucket that are not uploads are reported, not changed", () => {
    const text = "https://cadwolf.s3.amazonaws.com/stock/steps1.png https://cadwolf.s3.amazonaws.com/uploads/7/Ab3dE5gH1j.png https://cadwolf.s3.amazonaws.com/old/9/x.png";
    expect(otherBucketAddresses(text, "cadwolf")).toEqual(["https://cadwolf.s3.amazonaws.com/stock/steps1.png", "https://cadwolf.s3.amazonaws.com/old/9/x.png"]);
  });
});

describe("deleting a file removes its images from S3", () => {
  const key = (u: { id: number }, id: string) => `uploads/${u.id}/${id}.png`;
  const put = (k: string) => s3Objects.set(k, PNG);
  const imageFile = (u: { id: number }, k: string, over: Record<string, unknown> = {}) => makeFile(u, { fileTypeId: "Image", itemData: JSON.stringify({ imageSource: k }), ...over });
  const docWith = async (u: { id: number }, parentId: number | undefined, ...keys: string[]) => {
    const d = await makeFile(u, { parentId });
    for (const [i, k] of keys.entries()) await db.component.create({ data: { fileId: d.id, componentTypeId: 8, content: JSON.stringify({ _v2: true, src: `/api/image/${k}` }), order: i, itemid: `b${d.id}-${i}`, inEdit: 1 } });
    return d;
  };
  const del = (id: number) => run(() => deleteFile(req(`/api/file/${id}`, { method: "DELETE" }), ctx({ id })));

  it("FILE-08 deleting an Image file removes the picture from S3", async () => {
    const u = await makeUser(); const k = key(u, "abcdefghij"); put(k);
    const f = await imageFile(u, k);
    await actAs(u);
    expect((await del(f.id)).status).toBe(200);
    expect(s3Objects.has(k)).toBe(false);
  });

  it("FILE-08a an Image file's picture is removed even when a document block shows it", async () => {
    const u = await makeUser(); const k = key(u, "abcdefghij"); put(k);
    const f = await imageFile(u, k); await docWith(u, undefined, k);
    await actAs(u);
    expect((await del(f.id)).status).toBe(200);
    expect(s3Objects.has(k)).toBe(false);
  });

  it("FILE-08b deleting a document removes no picture from S3: neither the ones in its blocks nor an Image file beside it", async () => {
    const u = await makeUser(); const [a, b] = [key(u, "aaaaaaaaaa"), key(u, "bbbbbbbbbb")]; put(a); put(b);
    const img = await imageFile(u, b);
    const doc = await docWith(u, undefined, a, b);
    await actAs(u);
    expect((await del(doc.id)).status).toBe(200);
    expect(s3Objects.has(a)).toBe(true);
    expect(s3Objects.has(b)).toBe(true);
    expect((await db.file.findUniqueOrThrow({ where: { id: img.id } })).deletedAt).toBeNull();
  });

  it("FILE-08c deleting a folder removes the pictures of the Image files inside it (also in subfolders) and nothing else; a copy of the same picture that stays keeps it", async () => {
    const u = await makeUser(); const [a, b, c, d] = ["aaaaaaaaaa", "bbbbbbbbbb", "cccccccccc", "dddddddddd"].map((n) => key(u, n)); [a, b, c, d].forEach(put);
    const folder = await makeFile(u, { fileTypeId: "Folder" }); const sub = await makeFile(u, { fileTypeId: "Folder", parentId: folder.id });
    await imageFile(u, a, { parentId: folder.id }); await imageFile(u, b, { parentId: sub.id });
    await docWith(u, folder.id, c);
    await imageFile(u, d, { parentId: folder.id }); await imageFile(u, d);
    await actAs(u);
    expect((await del(folder.id)).status).toBe(200);
    expect([a, b, c, d].map((k) => s3Objects.has(k))).toEqual([false, false, true, true]);
  });

  it("FILE-08d a failure in S3 does not stop the deletion", async () => {
    const u = await makeUser(); const k = key(u, "abcdefghij"); put(k);
    const f = await imageFile(u, k);
    await actAs(u);
    const s3mod = await import("@/utils/s3"); const send = s3mod.s3.send;
    s3mod.s3.send = (async () => { throw new Error("AccessDenied"); }) as never;
    const r = await del(f.id);
    s3mod.s3.send = send;
    expect(r.status).toBe(200);
    expect((await db.file.findUniqueOrThrow({ where: { id: f.id } })).deletedAt).not.toBeNull();
  });
});
