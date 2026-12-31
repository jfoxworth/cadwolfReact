import { describe, it, expect } from "vitest";
import { findHelper, solveWithHelper } from "../../python/client";
import { solveDocument } from "../../worker/document-solver";
import type { OrderedBlock } from "../../types";

// Browser solver and Python helper side by side, through the real network connection. Runs only when a helper is
// running and PYSOLVER_URL names it (for example PYSOLVER_URL=http://127.0.0.1:8765 pnpm vitest run solver/__tests__/python/live).
// Node sends no Origin header on its own, so the test adds one the helper allows, as a browser on the site would.

const url = process.env.PYSOLVER_URL;
const withOrigin = ((u: string, init: RequestInit = {}) =>
  fetch(u, { ...init, headers: { ...(init.headers as Record<string, string>), Origin: "http://localhost:3000" } })) as typeof fetch;

describe.skipIf(!url)("a running Python helper", () => {
  const eq = (i: number, raw: string): OrderedBlock => ({ id: `b${i}`, order: i + 1, type: "EQUATION", definition: { raw } });

  it("shows what the browser solver shows", async () => {
    const helper = await findHelper(url, 3000, withOrigin);
    expect(helper).not.toBeNull();
    const blocks = [
      eq(0, "mass = 5 kg"), eq(1, "g = 9.81 m / s^2"), eq(2, "F = mass * g"), eq(3, "A = 2 m^2"), eq(4, "P = F / A"),
      eq(5, "M = [1, 2; 3, 4]"), eq(6, "N = M * M"), eq(7, "d = det(M)"), eq(8, "z = (3 + 4i) * 2"),
      eq(9, "bad = 1 m + 2 s"), eq(10, "after = bad + 1"),
    ];
    const want = (await solveDocument(blocks, "b0", [], {}, [], new Map())).results;
    const answer = await solveWithHelper(helper!, { type: "SOLVE_DOCUMENT", blocks, changedBlockId: "b0", resolvedMap: [] }, "live-1", withOrigin);
    expect(answer.kind).toBe("results");
    if (answer.kind !== "results") return;
    expect(answer.results.length).toBe(want.length);
    for (let i = 0; i < want.length; i++) {
      expect(answer.results[i].display, blocks[i].definition.raw).toEqual(want[i].display);
      expect(answer.results[i].errors.length > 0, blocks[i].definition.raw).toBe(want[i].errors.length > 0);
    }
  });

  it("solves a document with a 2-million-value vector in seconds, which the browser solver cannot", async () => {
    const helper = await findHelper(url, 3000, withOrigin);
    const blocks = [eq(0, "t = linspace(0, 10, 2000000)"), eq(1, "y = sin(t) * 3 + t ^ 2"), eq(2, "s = sum(y)"), eq(3, "m = max(y)")];
    const started = Date.now();
    const answer = await solveWithHelper(helper!, { type: "SOLVE_DOCUMENT", blocks, changedBlockId: "b0", resolvedMap: [] }, "live-2", withOrigin);
    const seconds = (Date.now() - started) / 1000;
    expect(answer.kind).toBe("results");
    if (answer.kind !== "results") return;
    expect(answer.results[1].solution?.large?.cells).toBe(2_000_000);
    expect(answer.results[1].display.solution).toContain("[1x2000000]");
    expect(answer.results[3].solution?.real["0-0"]).toBeCloseTo(98.368, 2);
    expect(seconds).toBeLessThan(10);
  });

  it("asks for the browser for a function it lacks", async () => {
    const helper = await findHelper(url, 3000, withOrigin);
    const answer = await solveWithHelper(helper!, { type: "SOLVE_DOCUMENT", blocks: [eq(0, "x = notafunction(3)")], changedBlockId: "b0", resolvedMap: [] }, "live-3", withOrigin);
    expect(answer.kind).toBe("browser");
  });
});
