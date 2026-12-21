// One-off fixes for two documentation pages in /Documentation/Function Validation.
//  - qr (file 36427): the example named its result R, which is a reserved constant (the gas constant), so the
//    block errors. The variable is renamed Rm, in the example and in the syntax table.
//  - root function (file 107): the vector example wrote x=0:1:100; a range needs brackets, x=[0:1:100].
// Only those strings change, in every copy of every block. Dry run by default; --write saves a backup first
// (evals/function-docs/backups/).
//
// Run:  pnpm dlx tsx --env-file=.env.local scripts/fix-qr-root-docs.ts [--write]
import { mkdirSync, writeFileSync } from "fs";
import { join } from "path";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";

const WRITE = process.argv.includes("--write");
const JOBS: { fileId: number; name: string; edits: [string, string][] }[] = [
  { fileId: 36427, name: "qr", edits: [["R = qr(A, 2)", "Rm = qr(A, 2)"]] },
  { fileId: 107, name: "root function", edits: [["x=0:1:100", "x=[0:1:100]"]] },
];

async function main() {
  const db = new PrismaClient({
    adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL!, ssl: { rejectUnauthorized: false } }),
  });
  try {
    const writes: { id: number; before: string; after: string }[] = [];
    for (const job of JOBS) {
      const file = await db.file.findFirst({ where: { id: job.fileId, name: job.name, deletedAt: null } });
      if (!file) throw new Error(`${job.name} page (id ${job.fileId}) not found`);
      const comps = await db.component.findMany({ where: { fileId: job.fileId, deletedAt: null } });
      let n = 0;
      for (const c of comps) {
        let text = String(c.content ?? "");
        let hit = 0;
        for (const [from, to] of job.edits) {
          const parts = text.split(from);
          hit += parts.length - 1;
          text = parts.join(to);
        }
        if (hit > 0) { n += hit; writes.push({ id: c.id, before: String(c.content), after: text }); }
      }
      console.log(`${WRITE ? "WRITE" : "DRY RUN"} ${job.name}: ${n} replacements`);
      if (n === 0) throw new Error(`${job.name}: nothing to replace; the page changed, so nothing was written.`);
    }
    for (const w of writes) console.log(`  component ${w.id}`);
    if (!WRITE) return;
    const dir = join("evals", "function-docs", "backups");
    mkdirSync(dir, { recursive: true });
    const backup = join(dir, `qr-root-fix-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
    writeFileSync(backup, JSON.stringify({ components: writes.map((w) => ({ id: w.id, content: w.before })) }));
    console.log(`Backup written to ${backup}`);
    for (const w of writes) await db.component.update({ where: { id: w.id }, data: { content: w.after } });
    console.log("Done.");
  } finally {
    await db.$disconnect();
  }
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
