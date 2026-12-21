// One-off documentation fixes, batch 2 (pages in /Documentation/Function Validation).
//  - where (36362): the "ReLU" example where(v, v, 0) returned v unchanged because every v is nonzero. The condition
//    is now sign(v) + 1, which is 0 only where v is negative; the second example becomes an absolute value.
//  - countnonzero (36363) and nonzero (36357): the "above a threshold" examples used data - 5, which is nonzero for
//    every element that is not 5, so they counted/found everything. They now count/find the elements that differ
//    from 5, and the data contains a 5.
//  - LUDecomp (133): the page was empty. It gets a description, syntax, three examples and notes.
// Text edits are exact string replacements, applied to every copy of a block and checked by count. Dry run by
// default; --write saves a backup first (evals/function-docs/backups/). New blocks are listed in the backup so
// they can be removed again.
//
// Run:  pnpm dlx tsx --env-file=.env.local scripts/fix-batch2-docs.ts [--write]
import { randomUUID } from "crypto";
import { mkdirSync, writeFileSync } from "fs";
import { join } from "path";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";

const WRITE = process.argv.includes("--write");

type Job = { fileId: number; name: string; edits: [string, string, number][] };
const JOBS: Job[] = [
  {
    fileId: 36362, name: "where",
    edits: [
      ["<p>Replace negative values with 0 (ReLU-style):</p>", "<p>Replace negative values with 0 (ReLU-style). The condition sign(v) + 1 is 0 only where v is negative:</p>", 1],
      ["relu = where(v, v, 0)", "relu = where(sign(v) + 1, v, 0)", 1],
      ["<p>Apply different formulas above and below a threshold:</p>", "<p>Apply a different formula to negative and non-negative values (this one gives the absolute value):</p>", 1],
      ["result = where(x, x, -1 * x)", "result = where(sign(x) + 1, x, -1 * x)", 1],
      ["<li>Output has the same shape as cond.</li>", "<li>Output has the same shape as cond.</li><li>Build the condition from arithmetic: sign(v) + 1 is 0 only where v is negative, and v - 5 is 0 only where v equals 5.</li>", 1],
    ],
  },
  {
    fileId: 36363, name: "countnonzero",
    edits: [
      ["<p>Count how many elements exceed a threshold:</p>", "<p>Count how many elements differ from 5. Subtracting 5 turns every element equal to 5 into 0:</p>", 1],
      ["data = [2, 8, 1, 9, 3, 7, 4]", "data = [2, 8, 1, 9, 5, 7, 4]", 1],
      ["numAbove = countnonzero(data - 5)", "numNotFive = countnonzero(data - 5)", 1],
      ["<li>Useful with boolean-style arrays produced by threshold comparisons.</li>", "<li>countnonzero(x - c) counts the elements that differ from c, because the elements equal to c become 0.</li>", 1],
    ],
  },
  {
    fileId: 36357, name: "nonzero",
    edits: [
      ["<p>Count how many elements pass a threshold:</p>", "<p>Find the positions of the elements that differ from 5. Subtracting 5 turns every element equal to 5 into 0:</p>", 1],
      ["data = [2, 8, 1, 9, 3, 7, 4]", "data = [2, 8, 1, 9, 5, 7, 4]", 1],
      ["aboveThresh = nonzero(data - 5)", "notFive = nonzero(data - 5)", 1],
    ],
  },
];

const P = (s: string) => `<p>${s}</p>`;
const H1 = (t: string) => ({ type: 2, content: { _v2: true, text: t, level: 1 } });
const H2 = (t: string) => ({ type: 2, content: { _v2: true, text: t, level: 2 } });
const TXT = (h: string) => ({ type: 1, content: { _v2: true, text: h } });
const EQ = (r: string) => ({ type: 3, content: { _v2: true, raw: r } });
const LUDECOMP_BLOCKS = [
  H1("LUDecomp"),
  TXT(P("<strong>ludecomp(A)</strong> performs an LU decomposition of a square matrix using Doolittle elimination without row swaps, and returns the upper-triangular factor U. The matrix A can then be written as A = L·U, where L is lower triangular with ones on its diagonal. Only U is returned.")),
  H2("Syntax"),
  TXT(P("<code>U = ludecomp(A)</code>") + "<table><thead><tr><th>Parameter</th><th>Description</th></tr></thead><tbody><tr><td>A</td><td>Square matrix (n × n)</td></tr></tbody></table>"),
  H2("Examples"),
  TXT(P("LU decomposition of a 3 × 3 matrix. Row 1 is used to clear the entries below the first pivot, then row 2 to clear the entry below the second pivot, which gives U = [2, 1, 1; 0, 1, 1; 0, 0, 2]:")),
  EQ("A = [2, 1, 1; 4, 3, 3; 8, 7, 9]"),
  EQ("U = ludecomp(A)"),
  TXT(P("A 2 × 2 matrix. The multiplier for row 2 is 6 / 4 = 1.5, so the second diagonal entry is 3 − 1.5 · 3 = −1.5:")),
  EQ("B = [4, 3; 6, 3]"),
  EQ("UB = ludecomp(B)"),
  TXT(P("The determinant of A is the product of the diagonal of U (the elimination used no row swaps), so both lines below give 4:")),
  EQ("detFromU = U[0][0] * U[1][1] * U[2][2]"),
  EQ("detA = det(A)"),
  H2("Notes"),
  TXT("<ul><li>A must be square.</li><li>No row swaps (pivoting) are done. If a pivot is zero, the multipliers for that column are set to 0 and the result is not a valid factorization.</li><li>The part of the result below the diagonal is zero; only U is returned.</li><li>To invert a matrix using its LU factors, use <code>inverselu(A)</code>.</li></ul>"),
];

async function main() {
  const db = new PrismaClient({
    adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL!, ssl: { rejectUnauthorized: false } }),
  });
  try {
    const updates: { id: number; before: string; after: string }[] = [];
    const created: { fileId: number; order: number; type: number; content: string; itemid: string }[] = [];

    for (const job of JOBS) {
      const file = await db.file.findFirst({ where: { id: job.fileId, name: job.name, deletedAt: null } });
      if (!file) throw new Error(`${job.name} page (id ${job.fileId}) not found`);
      const comps = await db.component.findMany({ where: { fileId: job.fileId, deletedAt: null } });
      for (const [from, to, expected] of job.edits) {
        let n = 0;
        for (const c of comps) {
          const before = updates.find((u) => u.id === c.id)?.after ?? String(c.content);
          const parts = before.split(from);
          if (parts.length > 1) {
            n += parts.length - 1;
            const after = parts.join(to);
            const prev = updates.find((u) => u.id === c.id);
            if (prev) prev.after = after;
            else updates.push({ id: c.id, before: String(c.content), after });
          }
        }
        if (n !== expected) throw new Error(`${job.name}: expected ${expected} of "${from.slice(0, 40)}", found ${n}; nothing was written.`);
      }
    }

    // LUDecomp: only if the page is still empty.
    const lu = await db.file.findFirst({ where: { id: 133, name: "LUDecomp", deletedAt: null } });
    if (!lu) throw new Error("LUDecomp page (id 133) not found");
    const luExisting = await db.component.count({ where: { fileId: 133, deletedAt: null } });
    if (luExisting !== 0) throw new Error(`LUDecomp page has ${luExisting} blocks already; nothing was written.`);
    LUDECOMP_BLOCKS.forEach((b, order) =>
      created.push({ fileId: 133, order, type: b.type, content: JSON.stringify(b.content), itemid: randomUUID() }));

    console.log(`${WRITE ? "WRITE" : "DRY RUN"}: ${updates.length} blocks edited, ${created.length} blocks created (LUDecomp)`);
    for (const u of updates) console.log(`  edit [${u.id}]\n     - ${u.before.replace(/"Solution_[^]*?"Units_units"/, "").slice(0, 150)}\n     + ${u.after.replace(/"Solution_[^]*?"Units_units"/, "").slice(0, 150)}`);
    for (const c of created) console.log(`  new  o${c.order} t${c.type} ${c.content.slice(0, 110)}`);
    if (!WRITE) return;

    const dir = join("evals", "function-docs", "backups");
    mkdirSync(dir, { recursive: true });
    const backup = join(dir, `batch2-fix-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
    writeFileSync(backup, JSON.stringify({ components: updates.map((u) => ({ id: u.id, content: u.before })), createdItemIds: created.map((c) => c.itemid), createdOnFile: 133 }));
    console.log(`Backup written to ${backup}`);
    for (const u of updates) await db.component.update({ where: { id: u.id }, data: { content: u.after } });
    for (const c of created) {
      await db.component.create({ data: { itemid: c.itemid, fileId: c.fileId, componentTypeId: c.type, content: c.content, order: c.order, inEdit: 1, version: 1 } });
    }
    console.log("Done.");
  } finally {
    await db.$disconnect();
  }
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
