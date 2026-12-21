// One-off fix for the function documentation at /Documentation/Function Validation.
//
// The solver reads a hyphen as a minus sign, so a call like `num-inds(v)` fails. The functions are
// registered (and work) without the hyphen: `numinds(v)`. This script rewrites the documentation pages:
//   - function calls:           `num-inds(`            -> `numinds(`
//   - code references:          `<code>dot-mult</code>` -> `<code>dotmult</code>`
//   - header text (page title): `num-inds`             -> `numinds`   (also inside "rand / rand-mat")
//   - "<em>rand-mat only</em>"                          -> "<em>randmat only</em>"
//   - the page's own name, when no sibling page already has the new name
// Prose such as "the Newton-Cotes method" is left alone: only the lowercase function spelling is matched.
//
// Dry run by default. Nothing is written without --write, and a backup of every component and page name
// that will change is written to evals/function-docs/backups/ before the first change.
//
// Run:  pnpm dlx tsx --env-file=.env.local scripts/fix-hyphenated-function-names.ts [--write]
import { mkdirSync, writeFileSync } from "fs";
import { join } from "path";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";

const WRITE = process.argv.includes("--write");
const FOLDER_SLUG = "I10oUo82d-";
const HEADER_TYPE = 2;

const NAMES = [
  "create-matrix", "num-el", "dot-mult", "dot-div", "inverse-lu", "lu-decomp", "mat-pow", "gauss-e", "cs-norm",
  "rs-norm", "is-pos-def", "null-space", "int-vec", "rand-mat", "num-inds", "first-pos", "count-nonzero",
  "derivative-un", "newton-cotes", "false-pos", "inc-search", "parse-date", "if-else",
];
const fixed = (n: string) => n.replace(/-/g, "");
const alt = NAMES.join("|");
const NOT_WORD = "(?<![A-Za-z0-9_-])";
const NOT_WORD_AFTER = "(?![A-Za-z0-9_-])";

/** Rewrites the content of one component. Returns the new text and the number of replacements. */
function rewrite(content: string, componentTypeId: number): { text: string; count: number } {
  let count = 0;
  const sub = (re: RegExp, make: (m: string, ...g: string[]) => string) => {
    content = content.replace(re, (...args) => { count++; return make(args[0], ...(args.slice(1, -2) as string[])); });
  };
  // Calls: name(
  sub(new RegExp(`${NOT_WORD}(${alt})(?=\\()`, "g"), (_m, n) => fixed(n));
  // <code>name</code>
  sub(new RegExp(`(<code>)(${alt})(</code>)`, "g"), (_m, a, n, b) => a + fixed(n) + b);
  // <em>name only</em>
  sub(new RegExp(`(<em>)(${alt})( only)`, "g"), (_m, a, n, b) => a + fixed(n) + b);
  // Header text: any whole-word occurrence
  if (componentTypeId === HEADER_TYPE) sub(new RegExp(`${NOT_WORD}(${alt})${NOT_WORD_AFTER}`, "g"), (_m, n) => fixed(n));
  return { text: content, count };
}

async function main() {
  const db = new PrismaClient({
    adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL!, ssl: { rejectUnauthorized: false } }),
  });
  try {
    const root = await db.file.findFirst({ where: { slug: FOLDER_SLUG, deletedAt: null }, select: { id: true } });
    if (!root) throw new Error(`Folder ${FOLDER_SLUG} not found`);
    const subs = await db.file.findMany({ where: { parentId: root.id, deletedAt: null }, select: { id: true } });
    const docs = await db.file.findMany({
      where: { parentId: { in: subs.map((s) => s.id) }, deletedAt: null },
      select: { id: true, name: true, parentId: true },
    });
    const docName = new Map(docs.map((d) => [d.id, d.name]));

    const comps = await db.component.findMany({ where: { fileId: { in: docs.map((d) => d.id) }, deletedAt: null } });
    const changes: { id: number; fileId: number; before: string; after: string; count: number }[] = [];
    for (const c of comps) {
      if (!c.content) continue;
      const { text, count } = rewrite(c.content, c.componentTypeId);
      if (count > 0 && text !== c.content) changes.push({ id: c.id, fileId: c.fileId, before: c.content, after: text, count });
    }

    // Page names that are exactly a hyphenated function name, unless a sibling already has the new name.
    const renames: { id: number; before: string; after: string }[] = [];
    const skipped: string[] = [];
    for (const d of docs) {
      const n = d.name.trim().toLowerCase();
      if (!NAMES.includes(n)) continue;
      const after = fixed(n);
      const clash = docs.some((o) => o.id !== d.id && o.parentId === d.parentId && o.name.trim().toLowerCase() === after);
      if (clash) skipped.push(`${d.name} (a page called "${after}" already exists in the same folder)`);
      else renames.push({ id: d.id, before: d.name, after });
    }

    const total = changes.reduce((a, c) => a + c.count, 0);
    console.log(`${WRITE ? "WRITE" : "DRY RUN"}: ${total} replacements in ${changes.length} components; ${renames.length} page renames.`);
    for (const c of changes) console.log(`  component ${c.id} in "${docName.get(c.fileId)}": ${c.count}`);
    for (const r of renames) console.log(`  rename page ${r.id}: "${r.before}" -> "${r.after}"`);
    for (const s of skipped) console.log(`  NOT renamed: ${s}`);
    if (!WRITE) return;

    const dir = join("evals", "function-docs", "backups");
    mkdirSync(dir, { recursive: true });
    const backup = join(dir, `hyphen-fix-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
    writeFileSync(backup, JSON.stringify({
      components: changes.map((c) => ({ id: c.id, content: c.before })),
      pages: renames.map((r) => ({ id: r.id, name: r.before })),
    }));
    console.log(`Backup written to ${backup}`);

    for (const c of changes) await db.component.update({ where: { id: c.id }, data: { content: c.after } });
    for (const r of renames) await db.file.update({ where: { id: r.id }, data: { name: r.after } });
    console.log("Done.");
  } finally {
    await db.$disconnect();
  }
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
