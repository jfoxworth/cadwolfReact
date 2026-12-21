// The Syntax line that scripts/add-syntax-and-notes.ts generated for the Cholesky page (file 129) said A = L·Lᵀ,
// copied from the functions-page row. The function returns the upper factor (A = Uᵀ·U), and the row was corrected,
// so this makes the page match. Only that one string changes. Dry run by default; --write saves a backup first.
//
// Run:  pnpm dlx tsx --env-file=.env.local scripts/fix-cholesky-syntax-line.ts [--write]
import { mkdirSync, writeFileSync } from "fs";
import { join } from "path";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";

const WRITE = process.argv.includes("--write");
const FROM = "Cholesky decomposition A = L·Lᵀ (A must be symmetric positive-definite)";
const TO = "Cholesky decomposition A = Uᵀ·U, returns the upper-triangular U (A must be symmetric positive-definite)";

async function main() {
  const db = new PrismaClient({
    adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL!, ssl: { rejectUnauthorized: false } }),
  });
  try {
    const comps = await db.component.findMany({ where: { fileId: 129, deletedAt: null } });
    const hits = comps.filter((c) => String(c.content).includes(FROM));
    console.log(`${WRITE ? "WRITE" : "DRY RUN"}: ${hits.length} block(s): ${hits.map((c) => c.id).join(", ")}`);
    if (hits.length !== 1) throw new Error("Expected exactly one block; nothing was written.");
    if (!WRITE) return;
    const dir = join("evals", "function-docs", "backups");
    mkdirSync(dir, { recursive: true });
    const backup = join(dir, `cholesky-syntax-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
    writeFileSync(backup, JSON.stringify({ components: hits.map((c) => ({ id: c.id, content: String(c.content) })) }));
    for (const c of hits) await db.component.update({ where: { id: c.id }, data: { content: String(c.content).split(FROM).join(TO) } });
    console.log(`Backup ${backup}\nDone.`);
  } finally {
    await db.$disconnect();
  }
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
