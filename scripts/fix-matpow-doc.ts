// One-off fix for the MatPow documentation page (/Documentation/Function Validation, file id 178).
//
// The solver's function is matpow(matrix, exponent). The page described and demonstrated
// MatPow(exponent, matrix). This script changes the page to match the function:
//   - the three example calls:   MatPow(2, M)  ->  MatPow(M, 2)
//   - the sentence that says which argument comes first, and the call template under it.
// Only those pieces of text change. Dry run by default; --write saves a backup first
// (evals/function-docs/backups/) and then updates both copies (inEdit 0 and 1) of each block.
//
// Run:  pnpm dlx tsx --env-file=.env.local scripts/fix-matpow-doc.ts [--write]
import { mkdirSync, writeFileSync } from "fs";
import { join } from "path";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";

const WRITE = process.argv.includes("--write");
const FILE_ID = 178;

const EDITS: [string, string][] = [
  ["MatPow(2, [-13, -10; 21, 16])", "MatPow([-13, -10; 21, 16], 2)"],
  ["MatPow(3, [1,5,3; 7,3,5; 9,3,4])", "MatPow([1,5,3; 7,3,5; 9,3,4], 3)"],
  ["MatPow(3, [5,7;2,8]m)", "MatPow([5,7;2,8]m, 3)"],
  [
    "The function expects the first entry to be a single number (not a matrix) and the second entry is the matrix to be the base of the array.",
    "The function expects the first entry to be the square matrix that is the base, and the second entry to be a single number (not a matrix) that is the exponent.",
  ],
  ["New Matrix = MatPow(exponent, Matrix)", "New Matrix = MatPow(Matrix, exponent)"],
];

async function main() {
  const db = new PrismaClient({
    adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL!, ssl: { rejectUnauthorized: false } }),
  });
  try {
    const file = await db.file.findFirst({ where: { id: FILE_ID, name: "MatPow", deletedAt: null } });
    if (!file) throw new Error("MatPow page (id 178) not found");
    const comps = await db.component.findMany({ where: { fileId: FILE_ID, deletedAt: null } });

    const changes: { id: number; before: string; after: string; n: number }[] = [];
    for (const c of comps) {
      let text = c.content ?? "";
      let n = 0;
      for (const [from, to] of EDITS) {
        const parts = text.split(from);
        n += parts.length - 1;
        text = parts.join(to);
      }
      if (n > 0) changes.push({ id: c.id, before: c.content ?? "", after: text, n });
    }
    const total = changes.reduce((a, c) => a + c.n, 0);
    console.log(`${WRITE ? "WRITE" : "DRY RUN"}: ${total} replacements in ${changes.length} components`);
    for (const c of changes) console.log(`  component ${c.id}: ${c.n}`);
    // 3 examples x 4 fields x 2 copies = 24, plus 2 sentences x 2 copies = 4
    if (total !== 28) throw new Error(`Expected 28 replacements, found ${total}; the page changed, so nothing was written.`);
    if (!WRITE) return;

    const dir = join("evals", "function-docs", "backups");
    mkdirSync(dir, { recursive: true });
    const backup = join(dir, `matpow-fix-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
    writeFileSync(backup, JSON.stringify({ components: changes.map((c) => ({ id: c.id, content: c.before })) }));
    console.log(`Backup written to ${backup}`);
    for (const c of changes) await db.component.update({ where: { id: c.id }, data: { content: c.after } });
    console.log("Done.");
  } finally {
    await db.$disconnect();
  }
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
