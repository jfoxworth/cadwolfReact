// MATH-16: the browser worker and the solver the AI uses (agents/solvePartDocument.ts) give the same answers
// for the same document: values, units, size, display, and the same errors on the same lines.
import { describe, it, expect, beforeAll } from "vitest";
import { solvePartEquations } from "../../../agents/solvePartDocument";
import { solveDocument } from "../../worker/document-solver";
import type { OrderedBlock, SolveResult } from "../../types";

let handler: (e: { data: unknown }) => Promise<void>;
const posted: any[] = [];
beforeAll(async () => {
  (globalThis as any).self = { postMessage: (m: unknown) => posted.push(m), onmessage: null };
  await import("../../worker/worker");
  handler = (globalThis as any).self.onmessage;
});

const DOCUMENT = [
  "E_mod = 200 GPa", "L = 4 m", "F = 40 kN", "I = 8e-5 m^4",
  "delta = F * L^3 / (3 * E_mod * I)", "k = F / delta", "ratio = delta / L",
  "v = [1, 2, 3] m", "w = v * 2", "M = [1, 2; 3, 4]", "N = M * M", "T = transpose(M)", "s = sum(v)",
  "t = 5 m + 3 s", "bad = 1 / 0", "after = L * 2", "z = sqrt(16 m^2)", "q = linspace(0, 1, 5)", "big = 2^70", "tiny = 1e-12 m",
  "r = F / (E_mod * I)", "unk = nothing + 1", "angle = sin(pi / 6)", "mixed = 1 kg * 9.81 m / s^2",
];

const blocksOf = (lines: string[]): OrderedBlock[] => lines.map((raw, i) => ({ id: `eq-${i}`, order: i + 1, type: "EQUATION", definition: { raw, variableName: raw.split("=")[0].trim(), displayEq: "" } }) as OrderedBlock);
const shape = (r: Pick<SolveResult, "solution" | "errors">) => ({
  errors: r.errors,
  real: r.solution?.real, size: r.solution?.size, units: r.solution?.units,
});

/** What the page does: one message to the worker for the whole document. */
async function viaWorker(lines: string[]) {
  posted.length = 0;
  await handler({ data: { type: "SOLVE_DOCUMENT", blocks: blocksOf(lines), changedBlockId: "eq-0", resolvedMap: [] } });
  return posted[0].results as SolveResult[];
}

/** What the page does as the person edits: each block solved on its own, carrying the map forward. */
async function oneAtATime(lines: string[]) {
  const blocks = blocksOf(lines);
  let map: Awaited<ReturnType<typeof solveDocument>>["resolvedMap"] = [];
  const out: SolveResult[] = [];
  for (const b of blocks) {
    const r = await solveDocument(blocks, b.id, map);
    map = r.resolvedMap;
    out.push(r.results.find((x) => x.blockId === b.id)!);
  }
  return out;
}

describe("the browser worker and the AI's solver agree (MATH-16)", () => {
  it("MATH-16 every line of a mixed document has the same value, unit, size and error in the worker, one block at a time, and in the AI's solver", async () => {
    const [w, one] = [await viaWorker(DOCUMENT), await oneAtATime(DOCUMENT)];
    const ai = await solvePartEquations(DOCUMENT.map((raw, index) => ({ index, raw })), []);
    expect(w).toHaveLength(DOCUMENT.length);
    for (let i = 0; i < DOCUMENT.length; i++) {
      const fromWorker = shape(w.find((r) => r.blockId === `eq-${i}`)!);
      expect({ line: DOCUMENT[i], ...shape(one[i]) }).toEqual({ line: DOCUMENT[i], ...fromWorker });
      const a = ai[i];
      if (fromWorker.errors.length) {
        expect({ line: DOCUMENT[i], error: a.error }).toEqual({ line: DOCUMENT[i], error: fromWorker.errors[0] });
      } else {
        expect({ line: DOCUMENT[i], real: a.solution?.real, size: a.solution?.size, units: a.solution?.units })
          .toEqual({ line: DOCUMENT[i], real: fromWorker.real, size: fromWorker.size, units: fromWorker.units });
      }
    }
  });

  it("MATH-16b the document really has both good lines and bad ones, so the check above compares errors as well as numbers", async () => {
    const w = await viaWorker(DOCUMENT);
    const bad = w.filter((r) => r.errors.length).map((r) => DOCUMENT[Number(r.blockId.slice(3))]);
    expect(bad).toEqual(expect.arrayContaining(["t = 5 m + 3 s", "bad = 1 / 0", "unk = nothing + 1"]));
    expect(w.filter((r) => !r.errors.length).length).toBeGreaterThan(15);
    expect(w.find((r) => r.blockId === "eq-4")!.solution!.units).toBe("m");     // delta in metres
  });

  it("MATH-16c the AI's solver gives the same answer for a line whether imported values come first or are written in the document", async () => {
    const withImport = await solvePartEquations([{ index: 0, raw: "y = a * 3" }], [{ localAlias: "a", value: 4, units: "m" }]);
    const inDoc = await oneAtATime(["a = 4 m", "y = a * 3"]);
    expect(withImport[0].solution?.real).toEqual(inDoc[1].solution?.real);
    expect(withImport[0].solution?.units).toBe(inDoc[1].solution?.units);
  });

  it("MATH-16d solving the same document twice gives identical results (nothing carries over between runs)", async () => {
    const [a, b] = [await viaWorker(DOCUMENT), await viaWorker(DOCUMENT)];
    expect(JSON.stringify(a.map(shape))).toBe(JSON.stringify(b.map(shape)));
  });

  it("MATH-16e changing one block and solving again from the saved results gives what a full solve of the new document gives", async () => {
    const edited = [...DOCUMENT]; edited[1] = "L = 5 m";
    const full = await oneAtATime(edited);
    const blocks = blocksOf(edited);
    let map: Awaited<ReturnType<typeof solveDocument>>["resolvedMap"] = [];
    for (const b of blocksOf(DOCUMENT)) map = (await solveDocument(blocksOf(DOCUMENT), b.id, map)).resolvedMap;
    const again = await solveDocument(blocks, "eq-1", map);
    const fresh = again.results.find((r) => r.blockId === "eq-4");
    if (fresh) expect(shape(fresh)).toEqual(shape(full[4]));
    expect(shape(again.results.find((r) => r.blockId === "eq-1")!)).toEqual(shape(full[1]));
  });
});
