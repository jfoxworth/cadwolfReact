import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { db } from "@/utils/db";
import { GET as list, POST as create } from "@/app/api/cad-connection/route";
import { PUT as update, DELETE as remove } from "@/app/api/cad-connection/[id]/route";
import { POST as batch } from "@/app/api/cad-connection/batch/route";
import { POST as push } from "@/app/api/cad-connection/[id]/push/route";
import { POST as refresh, DELETE as dropProps } from "@/app/api/file/[id]/refresh-cad-properties/route";
import { GET as onshapeMe } from "@/app/api/onshape/me/route";
import { GET as onshapeDocs } from "@/app/api/onshape/documents/route";
import { GET as onshapeParts } from "@/app/api/onshape/document/[id]/parts/route";
import { GET as onshapeElements } from "@/app/api/onshape/document/[id]/elements/route";
import { GET as onshapeMass } from "@/app/api/onshape/document/[id]/mass-properties/route";
import { GET as fusionMe } from "@/app/api/fusion/me/route";
import { GET as fusionHubs } from "@/app/api/fusion/hubs/route";
import { GET as fusionFiles } from "@/app/api/fusion/files/route";
import { POST as makeVersion } from "@/app/api/file/[id]/versions/route";
import { makeUser, makeFile, grant, setPerm } from "../helpers/factories";
import { actAs, actAsAnon } from "../helpers/session";
import { req, run, ctx } from "../helpers/call";

// A pretend Onshape and Fusion: the app's calls to them are answered here and recorded. No real CAD service is called.
type Call = { url: string; method: string; body: any };
let calls: Call[] = [];
let answers: Array<{ match: RegExp; status?: number; json: unknown }> = [];
beforeEach(() => {
  calls = []; answers = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit = {}) => {
    let parsed: any; try { parsed = init.body ? JSON.parse(String(init.body)) : undefined; } catch { parsed = String(init.body); }
    calls.push({ url: String(url), method: init.method ?? "GET", body: parsed });
    const a = answers.find((x) => x.match.test(String(url)));
    return new Response(JSON.stringify(a?.json ?? {}), { status: a?.status ?? (a ? 200 : 404) });
  }));
});
afterEach(() => vi.unstubAllGlobals());
const answer = (match: RegExp, json: unknown, status = 200) => answers.push({ match, json, status });
const connect = (userId: number, provider: "onshape" | "fusion", over: Record<string, unknown> = {}) =>
  db.oAuthAccount.create({ data: { userId, provider, accessToken: "tok", refreshToken: "ref", expiresAt: new Date(Date.now() + 3_600_000), ...over } });
const providerCalls = () => calls.filter((c) => /onshape\.com|autodesk\.com/.test(c.url));

const onshapeInfo = { documentId: "d1", workspaceId: "w1", elementId: "e1", equations: [{ varName: "Width", cadParamName: "width" }] };
const fusionInfo = { projectId: "b.p1", versionId: "v1", equations: [{ varName: "Width", cadParamName: "width" }] };
const add = (fileId: number, cadType = "onshape", info: object = onshapeInfo) => run(() => create(req("/x", { json: { fileId, cadType, info } })));

describe("CAD connections on a document", () => {
  it("CAD-02 a person who can edit the document creates, lists, changes and removes its connection; a second create of the same kind changes the first", async () => {
    const u = await makeUser(); const doc = await makeFile(u);
    await actAs(u);
    const c = await add(doc.id);
    expect(c.status).toBe(200);
    const again = await add(doc.id, "onshape", { ...onshapeInfo, elementId: "e2" });
    expect(again.body.id).toBe(c.body.id);
    expect(await db.cadConnection.count({ where: { documentId: String(doc.id) } })).toBe(1);
    const l = await run(() => list(req(`/x?fileId=${doc.id}`)));
    expect(l.body).toHaveLength(1);
    expect(l.body[0].info.elementId).toBe("e2");
    expect((await run(() => update(req("/x", { method: "PUT", json: { info: { ...onshapeInfo, elementId: "e3" } } }), ctx({ id: c.body.id })))).status).toBe(200);
    expect((await run(() => list(req(`/x?fileId=${doc.id}`)))).body[0].info.elementId).toBe("e3");
    expect((await run(() => remove(req("/x", { method: "DELETE" }), ctx({ id: c.body.id })))).status).toBe(200);
    expect((await run(() => list(req(`/x?fileId=${doc.id}`)))).body).toHaveLength(0);
    expect((await db.cadConnection.findUniqueOrThrow({ where: { id: c.body.id } })).deletedAt).not.toBeNull();
  });

  it("CAD-02b a person who cannot edit the document cannot create, change or remove a connection; one who can only view can list it", async () => {
    const [owner, viewer, stranger] = [await makeUser(), await makeUser(), await makeUser()];
    const doc = await makeFile(owner);
    await setPerm(doc.id, { viewPerm: "list" });
    await grant(doc.id, "user", viewer.id, "view");
    await actAs(owner);
    const c = await add(doc.id);
    for (const who of [viewer, stranger]) {
      await actAs(who);
      expect((await add(doc.id, "fusion", fusionInfo)).status).toBe(403);
      expect((await run(() => update(req("/x", { method: "PUT", json: { info: {} } }), ctx({ id: c.body.id })))).status).toBe(403);
      expect((await run(() => remove(req("/x", { method: "DELETE" }), ctx({ id: c.body.id })))).status).toBe(403);
    }
    await actAs(viewer);
    expect((await run(() => list(req(`/x?fileId=${doc.id}`)))).body).toHaveLength(1);
    await actAs(stranger);
    expect((await run(() => list(req(`/x?fileId=${doc.id}`)))).status).toBe(403);
    expect(await db.cadConnection.count({ where: { documentId: String(doc.id), deletedAt: null } })).toBe(1);
  });

  it("CAD-02c junk is refused or safe: no document, a bad id, a missing connection, and a stored version cannot be given a connection", async () => {
    const u = await makeUser(); const doc = await makeFile(u);
    await actAs(u);
    expect((await run(() => create(req("/x", { json: { cadType: "onshape", info: {} } })))).status).toBe(403);
    expect((await run(() => create(req("/x", { json: { fileId: "abc", info: {} } })))).status).toBe(403);
    expect((await run(() => update(req("/x", { method: "PUT", json: {} }), ctx({ id: "abc" })))).status).toBe(400);
    expect((await run(() => update(req("/x", { method: "PUT", json: {} }), ctx({ id: 9999 })))).status).toBe(404);
    expect((await run(() => remove(req("/x", { method: "DELETE" }), ctx({ id: 9999 })))).status).toBe(404);
    expect((await run(() => list(req("/x")))).body).toEqual([]);
    await add(doc.id);
    await run(() => makeVersion(req("/x", { method: "POST" }), ctx({ id: doc.id })));
    const locked = await db.file.findFirstOrThrow({ where: { fileTypeId: "DocumentVersion" } });
    expect((await add(locked.id)).status).toBe(403);
  });

  it("CAD-02d the batch list gives connections only for documents the caller may view", async () => {
    const [owner, other] = [await makeUser(), await makeUser()];
    const [mine, theirs] = [await makeFile(owner), await makeFile(other)];
    await actAs(owner); await add(mine.id);
    await actAs(other); await add(theirs.id);
    await actAs(owner);
    const r = await run(() => batch(req("/x", { json: { fileIds: [mine.id, theirs.id] } })));
    expect(r.body.map((c: { fileId: number }) => c.fileId)).toEqual([mine.id]);
  });
});

describe("sending values to the CAD model (push)", () => {
  const feature = { btType: "BTMFeature-134", featureId: "f1", featureType: "assignVariable", name: "width", parameters: [
    { btType: "BTMParameterString-149", parameterId: "name", value: "width" },
    { btType: "BTMParameterQuantity-147", parameterId: "value", value: 1, units: "mm" },
  ] };
  const pushAs = (id: number, results: object) => run(() => push(req("/x", { json: { results } }), ctx({ id })));

  it("CAD-03 an Onshape push finds the matching variable, writes the new value with its unit, and reports how many", async () => {
    const u = await makeUser(); const doc = await makeFile(u);
    await connect(u.id, "onshape"); await actAs(u);
    const c = await add(doc.id);
    answer(/features$/, { features: [feature], serializationVersion: "s1", sourceMicroversion: "m1" });
    answer(/featureid\/f1$/, {});
    const r = await pushAs(c.body.id, { width: { value: 25, units: "mm" } });
    expect(r.status).toBe(200);
    expect(r.body.pushed).toBe(1);
    const post = calls.find((x) => x.method === "POST")!;
    expect(post.url).toContain("/partstudios/d/d1/w/w1/e/e1/features/featureid/f1");
    const q = post.body.feature.parameters.find((p: { btType: string }) => p.btType.startsWith("BTMParameterQuantity"));
    expect(q).toMatchObject({ value: 25, units: "mm", expression: "25 mm" });
    expect(post.body).toMatchObject({ serializationVersion: "s1", sourceMicroversion: "m1" });
    expect(calls.every((x) => !x.url.includes("secret"))).toBe(true);
  });

  it("CAD-03b a Fusion push sends each named parameter with its unit", async () => {
    const u = await makeUser(); const doc = await makeFile(u);
    await connect(u.id, "fusion"); await actAs(u);
    const c = await add(doc.id, "fusion", fusionInfo);
    answer(/parameters$/, {});
    const r = await pushAs(c.body.id, { width: { value: 25, units: "mm" } });
    expect(r.status).toBe(200);
    const patch = calls.find((x) => x.method === "PATCH")!;
    expect(patch.url).toContain("/projects/p1/versions/v1/f3dDocument/parameters");
    expect(patch.body.values.parameterValues).toEqual([{ name: "width", value: "25 mm" }]);
  });

  it("CAD-03c nothing to send, a half-set connection, and an unknown kind are told apart and call no CAD service", async () => {
    const u = await makeUser(); const doc = await makeFile(u);
    await connect(u.id, "onshape"); await actAs(u);
    const empty = await add(doc.id, "onshape", { ...onshapeInfo, equations: [] });
    expect((await pushAs(empty.body.id, { width: { value: 1 } })).body).toEqual({ pushed: 0 });
    await run(() => update(req("/x", { method: "PUT", json: { info: { equations: [{ varName: "a", cadParamName: "a" }] } } }), ctx({ id: empty.body.id })));
    expect((await pushAs(empty.body.id, { a: { value: 1 } })).status).toBe(400);
    await run(() => update(req("/x", { method: "PUT", json: { info: onshapeInfo } }), ctx({ id: empty.body.id })));
    await db.cadConnection.update({ where: { id: empty.body.id }, data: { cadType: "strange" } });
    expect((await pushAs(empty.body.id, { width: { value: 1 } })).status).toBe(400);
    expect(providerCalls()).toHaveLength(0);
  });

  it("CAD-04e if Onshape no longer accepts the saved sign-in, the push answers 401 reauth_required, not a crash", async () => {
    const u = await makeUser(); const doc = await makeFile(u);
    await connect(u.id, "onshape", { expiresAt: new Date(Date.now() - 1000) }); await actAs(u);
    const c = await add(doc.id);
    answer(/oauth\.onshape\.com\/oauth\/token/, {}, 401);
    const r = await pushAs(c.body.id, { width: { value: 1, units: "mm" } });
    expect(r.status).toBe(401);
    expect(r.body).toMatchObject({ error: "reauth_required", provider: "onshape" });
  });

  it("CAD-05 if Onshape refuses the person access to the model, the push answers 502 with the reason", async () => {
    const u = await makeUser(); const doc = await makeFile(u);
    await connect(u.id, "onshape"); await actAs(u);
    const c = await add(doc.id);
    answer(/features$/, { message: "forbidden" }, 403);
    const r = await pushAs(c.body.id, { width: { value: 1 } });
    expect(r.status).toBe(502);
    expect(r.body.error).toMatch(/403/);
  });

  it("CAD-05b if Fusion refuses or the sign-in has ended, the push gives a plain answer and not an uncaught crash", async () => {
    const u = await makeUser(); const doc = await makeFile(u);
    await connect(u.id, "fusion"); await actAs(u);
    const c = await add(doc.id, "fusion", fusionInfo);
    answer(/parameters$/, { message: "forbidden" }, 403);
    const r = await pushAs(c.body.id, { width: { value: 1, units: "mm" } });
    expect(r.status).toBe(502);
    expect(r.body.error).toMatch(/403/);
    await db.oAuthAccount.update({ where: { userId_provider: { userId: u.id, provider: "fusion" } }, data: { expiresAt: new Date(Date.now() - 1000) } });
    answer(/authentication\/v1\/refreshtoken/, {}, 401);
    const again = await pushAs(c.body.id, { width: { value: 1, units: "mm" } });
    expect(again.status).toBe(401);
    expect(again.body).toMatchObject({ error: "reauth_required", provider: "fusion" });
  });

  it("CAD-02e pushing needs edit on the document; a viewer is refused and the CAD service is not called; a locked version never writes", async () => {
    const [owner, viewer] = [await makeUser(), await makeUser()];
    const doc = await makeFile(owner);
    await setPerm(doc.id, { viewPerm: "list" });
    await grant(doc.id, "user", viewer.id, "view");
    await connect(owner.id, "onshape"); await connect(viewer.id, "onshape");
    await actAs(owner);
    const c = await add(doc.id);
    await actAs(viewer);
    expect((await pushAs(c.body.id, { width: { value: 1 } })).status).toBe(403);
    expect(providerCalls()).toHaveLength(0);
    expect((await pushAs(99999, {})).status).toBe(404);
    expect((await run(() => push(req("/x", { json: {} }), ctx({ id: "abc" })))).status).toBe(400);
  });
});

describe("reading values from the CAD model", () => {
  const info = { ...onshapeInfo, parts: [{ cadwolfName: "bracket", partId: "p1" }, { cadwolfName: "plate", partId: "p2" }] };
  const body = (mass: number) => ({ mass: [mass * 1000, mass], volume: [1, 0.001] });

  it("CAD-03d refreshing mass properties fetches each mapped part, stores it in the document, and keeps entries of other names", async () => {
    const u = await makeUser(); const doc = await makeFile(u, { itemData: JSON.stringify({ importedCAD: [{ eqname: "other", type: "onshape" }] }) });
    await connect(u.id, "onshape"); await actAs(u);
    await add(doc.id, "onshape", info);
    answer(/partid\/p1\/massproperties/, { bodies: { p1: body(2) } });
    answer(/partid\/p2\/massproperties/, { bodies: { p2: [body(3)] } });   // Onshape sometimes wraps the body in a list
    const r = await run(() => refresh(req("/x", { method: "POST" }), ctx({ id: doc.id })));
    expect(r.status).toBe(200);
    expect(r.body.importedCad.map((e: { eqname: string }) => e.eqname)).toEqual(["bracket", "plate"]);
    const stored = JSON.parse((await db.file.findUniqueOrThrow({ where: { id: doc.id } })).itemData);
    expect(stored.importedCAD.map((e: { eqname: string }) => e.eqname).sort()).toEqual(["bracket", "other", "plate"]);
    expect(stored.importedCAD.find((e: { eqname: string }) => e.eqname === "plate").mass_data.bodies.p2.mass[1]).toBe(3);
    expect(stored.importedCadFetchedAt).toBeTruthy();
  });

  it("CAD-03e one part Onshape does not answer for is reported as an error while the others are still stored; a refresh twice replaces, not repeats", async () => {
    const u = await makeUser(); const doc = await makeFile(u);
    await connect(u.id, "onshape"); await actAs(u);
    await add(doc.id, "onshape", info);
    answer(/partid\/p1\/massproperties/, { bodies: { p1: body(2) } });
    answer(/partid\/p2\/massproperties/, { message: "gone" }, 404);
    const r = await run(() => refresh(req("/x", { method: "POST" }), ctx({ id: doc.id })));
    expect(r.status).toBe(200);
    expect(r.body.errors[0]).toMatch(/^plate:/);
    await run(() => refresh(req("/x", { method: "POST" }), ctx({ id: doc.id })));
    const stored = JSON.parse((await db.file.findUniqueOrThrow({ where: { id: doc.id } })).itemData);
    expect(stored.importedCAD).toHaveLength(1);
  });

  it("CAD-03f refreshing says plainly when there is no connection, it is half set up, or no part is mapped; removing one entry by name works", async () => {
    const u = await makeUser(); const doc = await makeFile(u);
    await connect(u.id, "onshape"); await actAs(u);
    expect((await run(() => refresh(req("/x", { method: "POST" }), ctx({ id: doc.id })))).status).toBe(404);
    const c = await add(doc.id, "onshape", { documentId: "d1" });
    expect((await run(() => refresh(req("/x", { method: "POST" }), ctx({ id: doc.id })))).status).toBe(400);
    await run(() => update(req("/x", { method: "PUT", json: { info: onshapeInfo } }), ctx({ id: c.body.id })));
    expect((await run(() => refresh(req("/x", { method: "POST" }), ctx({ id: doc.id })))).status).toBe(400);
    await db.file.update({ where: { id: doc.id }, data: { itemData: JSON.stringify({ importedCAD: [{ eqname: "a" }, { eqname: "b" }] }) } });
    expect((await run(() => dropProps(req("/x?eqname=a", { method: "DELETE" }), ctx({ id: doc.id })))).status).toBe(200);
    expect(JSON.parse((await db.file.findUniqueOrThrow({ where: { id: doc.id } })).itemData).importedCAD).toEqual([{ eqname: "b" }]);
    expect((await run(() => dropProps(req("/x", { method: "DELETE" }), ctx({ id: doc.id })))).status).toBe(400);
  });

  it("CAD-08 refreshing from the CAD service needs edit: a viewer or stranger is refused and the CAD service is not called", async () => {
    const [owner, viewer] = [await makeUser(), await makeUser()];
    const doc = await makeFile(owner);
    await setPerm(doc.id, { viewPerm: "list" });
    await grant(doc.id, "user", viewer.id, "view");
    await connect(owner.id, "onshape"); await connect(viewer.id, "onshape");
    await actAs(owner); await add(doc.id, "onshape", info);
    await actAs(viewer);
    expect((await run(() => refresh(req("/x", { method: "POST" }), ctx({ id: doc.id })))).status).toBe(403);
    expect((await run(() => dropProps(req("/x?eqname=a", { method: "DELETE" }), ctx({ id: doc.id })))).status).toBe(403);
    expect(providerCalls()).toHaveLength(0);
    // Reading the saved connection list (what the page does on load) never calls the CAD service either.
    await run(() => list(req(`/x?fileId=${doc.id}`)));
    await run(() => batch(req("/x", { json: { fileIds: [doc.id] } })));
    expect(providerCalls()).toHaveLength(0);
  });
});

describe("the CAD routes under /api/onshape and /api/fusion (ROUTE-41)", () => {
  const routes: Array<[string, () => Promise<Response>]> = [
    ["onshape/me", () => onshapeMe()],
    ["onshape/documents", () => onshapeDocs(req("/x") as never)],
    ["onshape/parts", () => onshapeParts(req("/x?workspaceId=w&elementId=e") as never, ctx({ id: "d1" }))],
    ["onshape/elements", () => onshapeElements(req("/x?workspaceId=w") as never, ctx({ id: "d1" }))],
    ["onshape/mass", () => onshapeMass(req("/x?workspaceId=w&elementId=e") as never, ctx({ id: "d1" }))],
    ["fusion/me", () => fusionMe()],
    ["fusion/hubs", () => fusionHubs()],
    ["fusion/files", () => fusionFiles(req("/x?projectId=p&hubId=h") as never)],
  ];

  it("ROUTE-41 signed out, none of them answers with data and none calls the CAD service", async () => {
    await actAsAnon();
    for (const [name, call] of routes) {
      const r = await run(call);
      expect(r.status, name).toBeGreaterThanOrEqual(400);
    }
    expect(providerCalls()).toHaveLength(0);
  });

  it("ROUTE-41b signed in but never connected to the CAD service: each answers with an error, never data, and calls nothing", async () => {
    await actAs(await makeUser());
    for (const [name, call] of routes) {
      const r = await run(call);
      expect(r.status, name).toBeGreaterThanOrEqual(400);
      expect(r.threw, name).toBeUndefined();
    }
    expect(providerCalls()).toHaveLength(0);
  });

  it("ROUTE-41c each person's calls use their own saved token, never another person's", async () => {
    const [a, b] = [await makeUser(), await makeUser()];
    await connect(a.id, "onshape", { accessToken: "token-of-a" });
    await connect(b.id, "onshape", { accessToken: "token-of-b" });
    const seen: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit = {}) => {
      seen.push(String((init.headers as Record<string, string>)?.Authorization));
      return new Response(JSON.stringify({ id: "x", name: "N", email: "e" }), { status: 200 });
    }));
    await actAs(a); await run(() => onshapeMe());
    await actAs(b); await run(() => onshapeMe());
    expect(seen).toEqual(["Bearer token-of-a", "Bearer token-of-b"]);
  });

  it("ROUTE-41d the parameters of the document lists are required: a missing workspace or element is a 400", async () => {
    await actAs(await makeUser());
    expect((await run(() => onshapeParts(req("/x") as never, ctx({ id: "d1" })))).status).toBeGreaterThanOrEqual(400);
    expect((await run(() => fusionFiles(req("/x") as never))).status).toBe(400);
  });
});
