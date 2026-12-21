// Creates the three documentation pages that had no page and no row on /functions: isnan, isinf and squash.
// Same layout as the other generated pages (title, description, Syntax table, Examples, Notes) and the same way
// of creating the document (see scripts/create-docs/create-function-docs.ts). Slugs are fixed here and must match
// the rows added to app/(app)/functions/page.tsx. A page that already exists is skipped.
// Dry run by default; --write creates the pages (nothing is overwritten, so no backup is needed; to undo, delete
// the three documents).
//
// Run:  pnpm dlx tsx --env-file=.env.local scripts/create-missing-function-pages.ts [--write]
import { randomUUID } from "crypto";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";

const WRITE = process.argv.includes("--write");
const P = (s: string) => `<p>${s}</p>`;
const H1 = (t: string) => ({ typeId: 2, content: { _v2: true, text: t, level: 1 } });
const H2 = (t: string) => ({ typeId: 2, content: { _v2: true, text: t, level: 2 } });
const TXT = (h: string) => ({ typeId: 1, content: { _v2: true, text: h } });
const EQ = (r: string) => ({ typeId: 3, content: { _v2: true, raw: r } });
const table = (rows: [string, string][]) =>
  `<table><thead><tr><th>Parameter</th><th>Description</th></tr></thead><tbody>${rows.map(([a, b]) => `<tr><td>${a}</td><td>${b}</td></tr>`).join("")}</tbody></table>`;

const PAGES = [
  {
    name: "isnan", slug: "isNaNfn0a1x", category: "Basic Math",
    blocks: [
      H1("isnan"),
      TXT(P("<strong>isnan(x)</strong> tests each element of x and returns 1 where the element is not a number (NaN) and 0 where it is a number. The result has the same shape as x.")),
      H2("Syntax"),
      TXT(P("<code>result = isnan(x)</code>") + table([["x", "Scalar, vector, or matrix"]])),
      H2("Examples"),
      TXT(P("Every element of an ordinary vector is a number, so every result is 0:")),
      EQ("v = [1, 2, 3]"),
      EQ("flags = isnan(v)"),
      TXT(P("The result has the shape of the input, so a matrix gives a matrix:")),
      EQ("M = [4, 5; 6, 7]"),
      EQ("flagsM = isnan(M)"),
      H2("Notes"),
      TXT("<ul><li>Returns 1 for NaN and 0 for every other value, including infinity (use <code>isinf</code> to test for infinity).</li><li>Works element by element, so a vector gives a vector and a matrix gives a matrix.</li><li>A calculation that produces NaN, such as <code>ln(-1)</code>, stops the equation with an error before the value can be passed to <code>isnan</code>, so in practice the result is 0 for every value that can be stored in a variable.</li></ul>"),
    ],
  },
  {
    name: "isinf", slug: "isInFfn0b2y", category: "Basic Math",
    blocks: [
      H1("isinf"),
      TXT(P("<strong>isinf(x)</strong> tests each element of x and returns 1 where the element is positive or negative infinity and 0 where it is a finite number. The result has the same shape as x.")),
      H2("Syntax"),
      TXT(P("<code>result = isinf(x)</code>") + table([["x", "Scalar, vector, or matrix"]])),
      H2("Examples"),
      TXT(P("Every element of an ordinary vector is finite, so every result is 0:")),
      EQ("v = [1, 2, 3]"),
      EQ("flags = isinf(v)"),
      TXT(P("The natural logarithm of 0 is negative infinity, so isinf returns 1:")),
      EQ("flagLn = isinf(ln(0))"),
      H2("Notes"),
      TXT("<ul><li>Returns 1 for +infinity and −infinity and 0 for every other value, including NaN (use <code>isnan</code> to test for NaN).</li><li>Works element by element, so a vector gives a vector and a matrix gives a matrix.</li><li>Division by zero is an error in an equation, so <code>1/0</code> cannot be used to produce infinity; <code>ln(0)</code> can.</li></ul>"),
    ],
  },
  {
    name: "squash", slug: "squashPh0c3z", category: "Linear Algebra",
    blocks: [
      H1("squash"),
      TXT(P("<strong>squash</strong> is a placeholder. It is registered as a function so that the name is reserved, but it is not implemented yet: it returns 0 regardless of its input.")),
      H2("Syntax"),
      TXT(P("<code>result = squash(x)</code>") + table([["x", "Input value (currently ignored)"]])),
      H2("Notes"),
      TXT("<ul><li>This function is currently under development — it returns 0 for all inputs.</li><li>The behavior will be documented here once it is implemented.</li></ul>"),
    ],
  },
];

async function main() {
  const db = new PrismaClient({
    adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL!, ssl: { rejectUnauthorized: false } }),
  });
  try {
    const root = await db.file.findFirst({ where: { id: 79, deletedAt: null } });
    if (!root) throw new Error("Function Validation folder (id 79) not found");
    for (const page of PAGES) {
      const folder = await db.file.findFirst({ where: { parentId: 79, name: page.category, deletedAt: null } });
      if (!folder) throw new Error(`Category folder "${page.category}" not found`);
      const existing = await db.file.findFirst({ where: { OR: [{ slug: page.slug }, { name: page.name, parentId: folder.id }], deletedAt: null } });
      if (existing) { console.log(`SKIP ${page.name}: already exists (id ${existing.id})`); continue; }
      console.log(`${WRITE ? "CREATE" : "DRY RUN"} ${page.name} in "${page.category}" (folder ${folder.id}), slug ${page.slug}, ${page.blocks.length} blocks`);
      if (!WRITE) continue;
      const siblingCount = await db.file.count({ where: { parentId: folder.id, deletedAt: null } });
      const doc = await db.file.create({
        data: { fileTypeId: "Document", name: page.name, parentId: folder.id, userId: folder.userId, order: siblingCount, slug: page.slug, itemData: "{}", lft: 0, rgt: 0 },
      });
      for (let order = 0; order < page.blocks.length; order++) {
        const b = page.blocks[order];
        await db.component.create({
          data: { fileId: doc.id, componentTypeId: b.typeId, content: JSON.stringify(b.content), order, itemid: randomUUID(), inEdit: 1 },
        });
      }
      console.log(`  created file ${doc.id}`);
    }
  } finally {
    await db.$disconnect();
  }
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
