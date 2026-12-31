import { describe, it, expect } from "vitest";
import { findHelper, solveWithHelper, HELPER_URL, type Helper } from "../../python/client";
import type { SolveDocumentMessage } from "../../worker/worker-types";

// The page's side of the Python helper, with a stand-in for the network. The helper itself is tested in
// pysolver/tests/test_server.py; the two meet in live.test.ts when a helper is running.

const helper: Helper = { url: HELPER_URL, token: "t0ken", version: "1" };

const message: SolveDocumentMessage = {
  type: "SOLVE_DOCUMENT",
  blocks: [{ id: "a", order: 1, type: "EQUATION", definition: { raw: "x = 2 m" } }],
  changedBlockId: "a",
  resolvedMap: [],
};

const reply = (body: unknown, status = 200) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

describe("finding the helper", () => {
  it("returns the token when the helper answers", async () => {
    const found = await findHelper(HELPER_URL, 500, reply({ name: "engentic-solver", token: "abc", version: "0.0.1" }));
    expect(found).toEqual({ url: HELPER_URL, token: "abc", version: "0.0.1" });
  });
  it("returns null when nothing is listening", async () => {
    const down = (async () => { throw new TypeError("fetch failed"); }) as unknown as typeof fetch;
    expect(await findHelper(HELPER_URL, 500, down)).toBeNull();
  });
  it("returns null for something else on that port", async () => {
    expect(await findHelper(HELPER_URL, 500, reply({ name: "something-else", token: "x" }))).toBeNull();
    expect(await findHelper(HELPER_URL, 500, reply({ error: "refused" }, 403))).toBeNull();
  });
});

describe("solving with the helper", () => {
  it("sends the token and the message, and turns the answer into results", async () => {
    let seen: { headers: Record<string, string>; body: Record<string, unknown> } | null = null;
    const fake = (async (_url: string, init: RequestInit) => {
      seen = { headers: init.headers as Record<string, string>, body: JSON.parse(init.body as string) };
      return new Response(JSON.stringify({
        type: "SOLVE_DOCUMENT_RESULT",
        results: [{ blockId: "a", order: 1, variableName: "x", errors: [], solution: { real: { "0-0": 2 }, imag: null, size: "1x1", base: [0, 0, 0, 1, 0, 0, 0, 0] } }],
      }));
    }) as unknown as typeof fetch;
    const answer = await solveWithHelper(helper, message, "doc-1", fake);
    expect(seen!.headers["X-Engentic-Token"]).toBe("t0ken");
    expect(seen!.body.session).toBe("doc-1");
    expect(seen!.body.changedBlockId).toBe("a");
    expect(answer.kind).toBe("results");
    if (answer.kind !== "results") return;
    expect(answer.results[0].display.solution).toBe("2 \\, m");
    expect(answer.results[0].display.equation).toBe("x = 2 m");
  });

  it("asks for the browser when the helper cannot do something yet", async () => {
    const answer = await solveWithHelper(helper, message, "s", reply({ type: "SOLVE_DOCUMENT_RESULT", unsupported: "'foo' is not known yet." }));
    expect(answer).toEqual({ kind: "browser", reason: "'foo' is not known yet." });
  });

  it("asks for the browser when the helper reports a failure", async () => {
    const answer = await solveWithHelper(helper, message, "s", reply({ type: "ERROR", message: "ran out of memory" }));
    expect(answer).toEqual({ kind: "browser", reason: "ran out of memory" });
  });

  it("asks for the browser when the request is refused or the helper has stopped", async () => {
    const refused = await solveWithHelper(helper, message, "s", reply({ error: "refused" }, 403));
    expect(refused.kind).toBe("browser");
    expect(refused.kind === "browser" && refused.reason).toMatch(/refused/);
    const down = (async () => { throw new TypeError("fetch failed"); }) as unknown as typeof fetch;
    const stopped = await solveWithHelper(helper, message, "s", down);
    expect(stopped.kind === "browser" && stopped.reason).toMatch(/stopped answering/);
  });

  it("does not send datasets (they are not read by the helper yet)", async () => {
    let body: Record<string, unknown> = {};
    const fake = (async (_u: string, init: RequestInit) => { body = JSON.parse(init.body as string); return new Response(JSON.stringify({ results: [] })); }) as unknown as typeof fetch;
    await solveWithHelper(helper, { ...message, datasets: new Map([["d", { data: [] }]]) }, "s", fake);
    expect("datasets" in body).toBe(false);
  });
});
