// The parity corpus: equation documents (pysolver/corpus/cases.json) and what THIS solver gives for each
// (pysolver/corpus/expected.json). The Python solver in pysolver/ is checked against expected.json.
//
// This test fails when the browser solver's answers no longer match expected.json, so the Python side is never
// compared against stale answers. To accept new answers after a deliberate change:  WRITE_PARITY=1 pnpm vitest run solver/__tests__/parity
import { describe, it, expect } from "vitest";
import * as fs from "fs";
import * as path from "path";
import { solveDocument } from "../../worker/document-solver";
import type { OrderedBlock, ResolvedEquation } from "../../types";

const DIR = path.resolve(__dirname, "../../../pysolver/corpus");
const cases = JSON.parse(fs.readFileSync(path.join(DIR, "cases.json"), "utf-8")) as { name: string; lines: string[] }[];

interface BlockOut { variable: string; real: Record<string, number | string> | null; imag: Record<string, number | string> | null; size: string | null; units: string | null; base: number[] | null; errors: string[]; outputs: { variable: string; real: Record<string, number | string> | null; size: string | null; base: number[] | null }[] }

// JSON cannot hold Infinity or NaN, so they are written as words.
const num = (v: number): number | string => (Number.isNaN(v) ? "NaN" : v === Infinity ? "Infinity" : v === -Infinity ? "-Infinity" : v);
const nums = (m: Record<string, number> | undefined) => (m ? Object.fromEntries(Object.entries(m).map(([k, v]) => [k, num(v)])) : null);

async function solveAll(lines: string[]): Promise<BlockOut[]> {
  const blocks: OrderedBlock[] = lines.map((raw, i) => ({
    id: `b${i + 1}`, order: i + 1, type: "EQUATION",
    definition: { raw, variableName: raw.split("=")[0].trim(), unit: "" },
  }) as OrderedBlock);
  let resolved: ResolvedEquation[] = [];
  const out: BlockOut[] = [];
  for (const b of blocks) {
    const r = await solveDocument(blocks, b.id, resolved);
    resolved = r.resolvedMap;
    const res = r.results.find((x) => x.blockId === b.id)!;
    const s = res.solution;
    const mult = s?.multiplier ?? 1;
    const scale = (m: Record<string, number> | undefined) => (m ? Object.fromEntries(Object.entries(m).map(([k, v]) => [k, v * mult])) : undefined);
    out.push({
      variable: res.variableName,
      real: s && res.errors.length === 0 ? nums(scale(s.real)) : null,
      imag: s && res.errors.length === 0 && s.imag && Object.keys(s.imag).length ? nums(scale(s.imag)) : null,
      size: s && res.errors.length === 0 ? s.size : null,
      units: s && res.errors.length === 0 ? s.units : null,
      // SI base-unit exponents [A, K, s, m, kg, cd, mol, rad]: what the Python solver is compared on (the unit text can be LaTeX).
      base: s && res.errors.length === 0 ? Array.from(s.baseUnits ?? []).map((v) => v + 0) : null,
      errors: res.errors,
      // the other results of a line like [C, R] = polyfit(...)
      outputs: (res.outputs ?? []).map((o) => ({
        variable: o.variableName,
        real: o.solution ? nums(Object.fromEntries(Object.entries(o.solution.real).map(([k, v]) => [k, v * o.solution!.multiplier]))) : null,
        size: o.solution?.size ?? null,
        base: o.solution ? Array.from(o.solution.baseUnits ?? []).map((v) => v + 0) : null,
      })),
    });
  }
  return out;
}

describe("parity corpus: what the browser solver gives (the Python solver must match)", () => {
  it("expected.json is up to date", async () => {
    const expected: Record<string, BlockOut[]> = {};
    for (const c of cases) expected[c.name] = await solveAll(c.lines);
    const file = path.join(DIR, "expected.json");
    if (process.env.WRITE_PARITY === "1") fs.writeFileSync(file, JSON.stringify(expected, null, 1) + "\n");
    const stored = JSON.parse(fs.readFileSync(file, "utf-8"));
    expect(stored).toEqual(JSON.parse(JSON.stringify(expected)));
  }, 120_000);
  it("every case has a unique name", () => {
    expect(new Set(cases.map((c) => c.name)).size).toBe(cases.length);
  });
});
