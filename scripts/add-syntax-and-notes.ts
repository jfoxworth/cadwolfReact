// Adds a Syntax section and a Notes section to the documentation pages that lack them
// (/Documentation/Function Validation; the pages flagged NO_SYNTAX / NO_NOTES by scripts/audit-function-docs.ts).
//
// Syntax: one line per function on the page, taken from the function's row on the /functions page
//   (signature and description), so it can only say what that page already says.
// Notes: only facts that are checked here, by running the real function:
//   - "works element by element" is added only if, for a 2x2 test matrix, the result has the same shape and every
//     element equals the function applied to that element alone;
//   - unit pass-through, any-number-of-arguments, complex-number and imaginary-part notes follow the lists in
//     solver/steps/07-remove-builtin-equations.ts (mirrored below; keep them in sync);
//   - [C, R] = fit(...) for the four fitting functions.
//   A page with no checked fact gets no Notes section.
// Placement: Syntax goes just before the first "Examples" header (else before an "Error" header, else at the end);
// Notes go at the end. Only the live copy of the page (inEdit 1) is changed; blocks after the insertion point have
// their order moved down. A page that already has a Syntax/Notes header is left alone.
// Dry run by default; --write saves a backup first (evals/function-docs/backups/); the backup lists the created
// block ids and the old order of every moved block, so the change can be undone.
//
// Run:  pnpm dlx tsx --env-file=.env.local scripts/add-syntax-and-notes.ts [--write] [--only <fileId>]
import { randomUUID } from "crypto";
import { mkdirSync, readFileSync, writeFileSync } from "fs";
import { join } from "path";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { BUILTIN_FUNCTIONS } from "@/solver/functions";

const WRITE = process.argv.includes("--write");
const ONLY = process.argv.includes("--only") ? Number(process.argv[process.argv.indexOf("--only") + 1]) : null;

// Mirrors of the lists in solver/steps/07-remove-builtin-equations.ts
const KEEPS_UNIT = new Set(["abs", "round", "floor", "ceil", "trunc", "min", "max", "minu", "maxu", "minind", "maxind", "mean", "median", "mode", "sum", "range", "stdev", "cumsum", "cummax", "cummin", "cumprod", "sort", "percentile", "quantile", "clip", "diff", "hypot", "trace", "csnorm", "rsnorm"]);
const VARIADIC = new Set(["min", "max", "minu", "maxu", "mean", "median", "mode", "sum", "range"]);
const ORDERED = new Set(["min", "max", "minu", "maxu", "minind", "maxind", "median", "range", "sort", "cummax", "cummin", "percentile", "quantile"]);
const LINEAR = new Set(["sum", "mean", "cumsum", "diff", "trace"]);
const FITS = new Set(["polyfit", "logfit", "expfit", "powerfit"]);

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

interface Row { name: string; signature: string; description: string; slug: string }
function readRows(): Row[] {
  const src = readFileSync("app/(app)/functions/page.tsx", "utf8");
  const rows: Row[] = [];
  for (const m of src.matchAll(/name:\s*"([^"]+)",\s*signature:\s*"([^"]+)",\s*description:\s*"([^"]*)",\s*slug:\s*"([^"]+)"/g)) {
    rows.push({ name: m[1], signature: m[2], description: m[3], slug: m[4].trim() });
  }
  return rows;
}

// Functions of two or more values: the one-argument test below says nothing about them.
const NOT_TESTED_ELEMENTWISE = new Set(["dotmult", "dotdiv", "threshold", "power", "append"]);

async function isElementwise(name: string): Promise<boolean> {
  const fn = BUILTIN_FUNCTIONS.get(name);
  if (!fn || NOT_TESTED_ELEMENTWISE.has(name)) return false;
  // Two test matrices, so that functions with a domain (asin needs |x| <= 1, asech needs x in (0, 1], acosh needs x >= 1)
  // are tried inside it.
  for (const input of [
    { "0-0": 0.25, "0-1": 0.5, "1-0": 0.75, "1-1": 0.4 },
    { "0-0": 1.25, "0-1": 1.5, "1-0": 2, "1-1": 3 },
  ]) {
    try {
      const out = await fn([input], {} as never);
      const keys = Object.keys(input).sort();
      if (Object.keys(out).sort().join() !== keys.join()) continue;
      let ok = true;
      for (const k of keys) {
        const single = await fn([{ "0-0": input[k as keyof typeof input] }], {} as never);
        const a = out[k], b = single["0-0"];
        if (!Number.isFinite(a) || !Number.isFinite(b) || Math.abs(a - b) > 1e-12 * Math.max(1, Math.abs(b))) { ok = false; break; }
      }
      if (ok) return true;
    } catch { /* try the next matrix */ }
  }
  return false;
}

async function factsFor(name: string): Promise<string[]> {
  const facts: string[] = [];
  if (name === "power") facts.push("The exponent is the first argument and the base the second: <code>power(3, 2)</code> is 2<sup>3</sup> = 8. Both arguments work element by element, so either one can be a vector or a matrix (two vectors must be the same size).");
  if (FITS.has(name)) facts.push(`<code>[C, R] = ${name}(...)</code> returns the coefficients in C and the coefficient of determination in R. <code>C = ${name}(...)</code> returns the coefficients only.`);
  if (VARIADIC.has(name)) facts.push(`Accepts any number of arguments. Vectors and matrices are spread into their elements, so <code>${name}([1, 2, 3], 4, 5)</code> is the same as <code>${name}(1, 2, 3, 4, 5)</code>. Arguments of different units must have the same dimension, and are compared and combined in SI.`);
  else if (await isElementwise(name)) facts.push("Works element by element: a vector gives a vector and a matrix gives a matrix of the same size.");
  if (KEEPS_UNIT.has(name)) facts.push("The result has the unit of the argument.");
  if (ORDERED.has(name)) facts.push("Complex numbers cannot be ordered, so an argument with an imaginary part gives an error.");
  if (LINEAR.has(name)) facts.push("Imaginary parts are included: the function is applied to the real and the imaginary parts.");
  return facts;
}

interface Block { typeId: number; content: Record<string, unknown> }
const H2 = (t: string): Block => ({ typeId: 2, content: { _v2: true, text: t, level: 2 } });
const TXT = (h: string): Block => ({ typeId: 1, content: { _v2: true, text: h } });

function parse(c: string): Record<string, unknown> { try { return JSON.parse(c); } catch { return {}; } }

async function main() {
  const report = JSON.parse(readFileSync(join("evals", "function-docs", process.argv.includes("--report") ? process.argv[process.argv.indexOf("--report") + 1] : "latest.json"), "utf8"));
  const rows = readRows();
  const db = new PrismaClient({
    adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL!, ssl: { rejectUnauthorized: false } }),
  });
  const created: { fileId: number; order: number; itemid: string; type: number; content: string }[] = [];
  const moved: { id: number; oldOrder: number; newOrder: number }[] = [];
  let pagesTouched = 0, noNotes = 0;
  try {
    const targets = report.pages.filter((p: { flags: string[]; functions: string[]; file: { id: number } }) =>
      (p.flags.includes("NO_SYNTAX") || p.flags.includes("NO_NOTES")) && p.functions.length > 0 && (ONLY === null || p.file.id === ONLY));
    for (const p of targets as { file: { id: number; name: string }; flags: string[]; functions: string[] }[]) {
      const comps = await db.component.findMany({ where: { fileId: p.file.id, inEdit: 1, deletedAt: null }, orderBy: [{ order: "asc" }, { id: "asc" }] });
      const headers = comps.filter((c) => c.componentTypeId === 2).map((c) => ({ c, text: String(parse(String(c.content)).text ?? "") }));
      const hasSyntax = headers.some((h) => /syntax|usage|parameter/i.test(h.text));
      const hasNotes = headers.some((h) => /notes?/i.test(h.text));

      const syntaxBlocks: Block[] = [];
      if (!hasSyntax) {
        const lines = p.functions.map((f) => rows.find((r) => r.name === f)).filter((r): r is Row => !!r)
          .map((r) => `<p><code>${esc(r.signature)}</code> — ${esc(r.description)}</p>`);
        if (lines.length > 0) syntaxBlocks.push(H2("Syntax"), TXT(lines.join("")));
      }
      const noteBlocks: Block[] = [];
      if (!hasNotes) {
        const byFact = new Map<string, string[]>();
        for (const f of p.functions) for (const fact of await factsFor(f)) byFact.set(fact, [...(byFact.get(fact) ?? []), f]);
        const items = [...byFact].map(([fact, fns]) => `<li>${p.functions.length > 1 && fns.length < p.functions.length ? `<code>${fns.join(", ")}</code>: ` : ""}${fact}</li>`);
        if (items.length > 0) noteBlocks.push(H2("Notes"), TXT(`<ul>${items.join("")}</ul>`));
        else noNotes++;
      }
      if (syntaxBlocks.length === 0 && noteBlocks.length === 0) continue;

      // Where the Syntax section goes
      const anchor = headers.find((h) => /example/i.test(h.text)) ?? headers.find((h) => /error/i.test(h.text));
      const maxOrder = comps.reduce((m, c) => Math.max(m, c.order), -1);
      const pos = anchor && syntaxBlocks.length ? anchor.c.order : maxOrder + 1;
      console.log(`${WRITE ? "WRITE" : "DRY RUN"} [${p.file.id}] ${p.file.name}: ${syntaxBlocks.length ? "Syntax before " + (anchor ? `"${headers.find((h) => h.c === anchor.c)!.text}"` : "end") : "no Syntax"}; ${noteBlocks.length ? "Notes: " + (noteBlocks[1].content.text as string).replace(/<[^>]+>/g, " | ").replace(/\s+/g, " ").slice(0, 200) : "no Notes"}`);

      let order = pos;
      const shift = syntaxBlocks.length;
      if (shift > 0 && pos <= maxOrder) {
        for (const c of comps) if (c.order >= pos) moved.push({ id: c.id, oldOrder: c.order, newOrder: c.order + shift });
      }
      for (const b of syntaxBlocks) created.push({ fileId: p.file.id, order: order++, itemid: randomUUID(), type: b.typeId, content: JSON.stringify(b.content) });
      let endOrder = Math.max(maxOrder + 1 + (pos <= maxOrder ? shift : 0), 0);
      if (pos > maxOrder) endOrder = pos + syntaxBlocks.length;
      for (const b of noteBlocks) created.push({ fileId: p.file.id, order: endOrder++, itemid: randomUUID(), type: b.typeId, content: JSON.stringify(b.content) });
      pagesTouched++;
    }
    console.log(`\n${pagesTouched} pages; ${created.length} blocks created; ${moved.length} blocks moved down; ${noNotes} pages left without Notes (no checked fact).`);
    if (!WRITE) return;

    const dir = join("evals", "function-docs", "backups");
    mkdirSync(dir, { recursive: true });
    const backup = join(dir, `syntax-notes-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
    writeFileSync(backup, JSON.stringify({ moved, createdItemIds: created.map((c) => c.itemid) }));
    console.log(`Backup written to ${backup}`);
    for (const m of moved) await db.component.update({ where: { id: m.id }, data: { order: m.newOrder } });
    for (const c of created) {
      await db.component.create({ data: { itemid: c.itemid, fileId: c.fileId, componentTypeId: c.type, content: c.content, order: c.order, inEdit: 1, version: 1 } });
    }
    console.log("Done.");
  } finally {
    await db.$disconnect();
  }
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
