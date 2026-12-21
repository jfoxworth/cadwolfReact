// Soft-deletes (sets deletedAt) the generated duplicate documentation pages whose function rows now point at the
// original hand-written pages: append, first-pos, int-vec, num-inds, rand, randmat in
// /Documentation/Function Validation. Each file is checked by id, name and slug first. Dry run by default;
// --write sets deletedAt (undo: set deletedAt back to NULL on the listed ids).
//
// Run:  pnpm dlx tsx --env-file=.env.local scripts/delete-duplicate-function-pages.ts [--write]
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";

const WRITE = process.argv.includes("--write");
const TARGETS = [
  { id: 35959, name: "append", slug: "doc-append" },
  { id: 36354, name: "first-pos", slug: "5y-3XK2s7o" },
  { id: 35958, name: "int-vec", slug: "doc-intvec" },
  { id: 35965, name: "num-inds", slug: "doc-numind" },
  { id: 36222, name: "rand", slug: "tWqiQegq-9" },
  { id: 35964, name: "randmat", slug: "doc-randmt" },
];

async function main() {
  const db = new PrismaClient({
    adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL!, ssl: { rejectUnauthorized: false } }),
  });
  try {
    for (const t of TARGETS) {
      const f = await db.file.findFirst({ where: { id: t.id, name: t.name, slug: t.slug, deletedAt: null, fileTypeId: "Document" } });
      if (!f) throw new Error(`Page ${t.name} (id ${t.id}, slug ${t.slug}) not found as expected; nothing was deleted.`);
    }
    for (const t of TARGETS) console.log(`${WRITE ? "DELETE" : "DRY RUN"} [${t.id}] ${t.name} (${t.slug})`);
    if (!WRITE) return;
    await db.file.updateMany({ where: { id: { in: TARGETS.map((t) => t.id) } }, data: { deletedAt: new Date() } });
    console.log("Done. To undo, set deletedAt back to NULL on ids:", TARGETS.map((t) => t.id).join(", "));
  } finally {
    await db.$disconnect();
  }
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
