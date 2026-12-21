// Read-only audit of the function documentation at /Documentation/Function Validation.
//
// For every function in the solver registry it checks that a page exists, that the page explains the
// function (description, syntax, examples, notes), and that every example equation solves with the
// real solver. It writes report.md and report.json and never writes to the database.
//
// Run:  pnpm dlx tsx --env-file=.env.local scripts/audit-function-docs.ts [--only text]
//   --only text   audit only the pages whose name or category contains this text (case-insensitive)
import { readFileSync, mkdirSync, writeFileSync } from "fs";
import { join } from "path";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { BUILTIN_FUNCTIONS } from "@/solver/functions/index";
import { solvePartEquations, type SolvedEquation } from "@/agents/solvePartDocument";
import { componentToBlock } from "@/utils/transformers";

const FOLDER_SLUG = "I10oUo82d-"; // /Documentation/Function Validation
const PAGE_FILE = "app/(app)/functions/page.tsx";
const SOLVE_TIMEOUT_MS = 30_000;

const onlyIdx = process.argv.indexOf("--only");
const only = onlyIdx >= 0 ? (process.argv[onlyIdx + 1] ?? "").toLowerCase() : "";

const db = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL!, ssl: { rejectUnauthorized: false } }),
});

const norm = (s: string) => s.toLowerCase().replace(/-/g, "");
const strip = (html: string) =>
  html.replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&[a-z]+;/g, " ").replace(/\s+/g, " ").trim();

// Block types that compute something but are not run by this audit.
const NOT_RUN = new Set(["SLIDER", "DROPDOWN", "SELECT_BLOCK", "FOR_LOOP", "WHILE_LOOP", "IF_ELSE", "CARD"]);

interface PageRow { name: string; slug: string }

/** The rows of the functions page: every `name: "..."` followed by its `slug: "..."`. */
function readFunctionsPage(): PageRow[] {
  const src = readFileSync(PAGE_FILE, "utf8");
  const rows: PageRow[] = [];
  for (const m of src.matchAll(/name:\s*"([^"]+)"[\s\S]*?slug:\s*"([^"]+)"/g)) {
    // The lazy match must not run past the next row's name.
    if (/name:\s*"/.test(m[0].slice(m[0].indexOf(m[1]) + m[1].length))) continue;
    rows.push({ name: m[1], slug: m[2] });
  }
  return rows;
}

/** A value as the page would show it, capped so a report line stays readable. */
function showValue(s: SolvedEquation): string {
  if (s.error || !s.solution) return s.summary;
  const { real, size, units } = s.solution;
  const u = units ? ` ${units}` : "";
  if (size === "1x1") return `${Number(Number(real["0-0"]).toPrecision(8))}${u}`;
  const [r, c] = size.split("x").map(Number);
  const rows: string[] = [];
  let shown = 0;
  for (let i = 0; i < r && shown < 24; i++) {
    const cells: string[] = [];
    for (let k = 0; k < c && shown < 24; k++, shown++) cells.push(String(Number(Number(real[`${i}-${k}`] ?? 0).toPrecision(6))));
    rows.push(cells.join(", "));
  }
  return `[${rows.join(" ; ")}]${r * c > 24 ? " …" : ""} (${size})${u}`;
}

interface PageReport {
  file: { id: number; slug: string; name: string };
  category: string;
  blocks: number;
  textChars: number;
  flags: string[];
  equations: { raw: string; result: string; error?: string }[];
  notRun: string[];
  functions: string[]; // function names on the functions page that point here
  text: string;
}

async function main() {
  const registry = new Map<unknown, string[]>(); // implementation -> every registered name
  for (const [name, fn] of BUILTIN_FUNCTIONS) registry.set(fn, [...(registry.get(fn) ?? []), name]);

  const rows = readFunctionsPage();
  const rowsBySlug = new Map<string, string[]>();
  for (const r of rows) rowsBySlug.set(r.slug.trim(), [...(rowsBySlug.get(r.slug.trim()) ?? []), r.name]);

  const root = await db.file.findFirst({ where: { slug: FOLDER_SLUG, deletedAt: null }, select: { id: true, name: true } });
  if (!root) throw new Error(`Folder ${FOLDER_SLUG} not found`);
  const subs = await db.file.findMany({ where: { parentId: root.id, deletedAt: null }, select: { id: true, name: true } });
  const catName = new Map(subs.map((s) => [s.id, s.name]));
  const docs = await db.file.findMany({
    where: { parentId: { in: subs.map((s) => s.id) }, deletedAt: null, fileTypeId: "Document" },
    select: { id: true, slug: true, name: true, parentId: true },
    orderBy: { name: "asc" },
  });
  console.log(`Folder "${root.name}": ${subs.length} categories, ${docs.length} documents, ${rows.length} rows on the functions page.`);

  const comps = await db.component.findMany({
    // inEdit: 1 is the copy the document page loads; older pages also keep an inEdit: 0 snapshot of every block.
    where: { fileId: { in: docs.map((d) => d.id) }, inEdit: 1, deletedAt: null },
    orderBy: [{ fileId: "asc" }, { order: "asc" }, { id: "asc" }],
  });
  const compsByFile = new Map<number, typeof comps>();
  for (const c of comps) compsByFile.set(c.fileId, [...(compsByFile.get(c.fileId) ?? []), c]);

  const pages: PageReport[] = [];
  for (const d of docs) {
    const category = catName.get(d.parentId!) ?? "?";
    if (only && !(d.name.toLowerCase().includes(only) || category.toLowerCase().includes(only))) continue;
    const blocks = (compsByFile.get(d.id) ?? []).map((c) => componentToBlock(c as never));
    const headers = blocks.filter((b) => b.type === "HEADER").map((b) => String((b.definition as { text?: string }).text ?? ""));
    const texts = blocks.filter((b) => b.type === "TEXT").map((b) => strip(String((b.definition as { text?: string }).text ?? "")));
    const eqRaws = blocks.filter((b) => b.type === "EQUATION").map((b) => String((b.definition as { raw?: string }).raw ?? "").trim());
    const html = blocks.filter((b) => b.type === "TEXT").map((b) => String((b.definition as { text?: string }).text ?? "")).join(" ");
    const textChars = texts.join(" ").length;
    const notRun = [...new Set(blocks.filter((b) => NOT_RUN.has(b.type) || b.type === "PLOT").map((b) => b.type))];

    const flags: string[] = [];
    if (blocks.length === 0) flags.push("EMPTY_PAGE");
    if (blocks.length > 0 && !texts.some((t) => t.length >= 60)) flags.push("NO_DESCRIPTION");
    if (blocks.length > 0 && !(headers.some((h) => /syntax|usage|parameter/i.test(h)) || /<table|parameter/i.test(html))) flags.push("NO_SYNTAX");
    if (blocks.length > 0 && eqRaws.length === 0) flags.push("NO_EXAMPLES");
    else if (blocks.length > 0 && eqRaws.length < 2) flags.push("ONE_EXAMPLE");
    if (blocks.length > 0 && !headers.some((h) => /notes?/i.test(h))) flags.push("NO_NOTES");
    if (blocks.length > 0 && textChars < 300) flags.push("SHORT_TEXT");
    if (eqRaws.some((r) => r === "")) flags.push("EMPTY_EQUATION");

    // Solve the examples with the real solver, in page order.
    const equations: PageReport["equations"] = [];
    const solvable = eqRaws.map((raw, index) => ({ index, raw })).filter((e) => e.raw !== "");
    if (solvable.length > 0) {
      try {
        const out = await Promise.race([
          solvePartEquations(solvable, []),
          new Promise<never>((_, rej) => setTimeout(() => rej(new Error("timed out")), SOLVE_TIMEOUT_MS)),
        ]);
        for (const s of out) equations.push({ raw: s.raw, result: showValue(s), error: s.error });
      } catch (err) {
        for (const e of solvable) equations.push({ raw: e.raw, result: `ERROR: ${String(err)}`, error: String(err) });
      }
      if (equations.some((e) => e.error)) flags.push(notRun.length > 0 ? "EXAMPLE_ERROR(page has blocks the audit does not run)" : "EXAMPLE_ERROR");
    }

    pages.push({
      file: { id: d.id, slug: d.slug ?? "", name: d.name },
      category, blocks: blocks.length, textChars, flags, equations, notRun,
      functions: rowsBySlug.get((d.slug ?? "").trim()) ?? [],
      text: texts.join("\n"),
    });
  }

  // Per function: row on the page, document found, and is the function named on its page.
  const pageBySlug = new Map(pages.map((p) => [p.file.slug.trim(), p]));
  const docSlugs = new Set(docs.map((d) => (d.slug ?? "").trim()));
  const functionFindings: { names: string[]; problems: string[]; pages: string[] }[] = [];
  for (const names of registry.values()) {
    const keys = new Set(names.map(norm));
    const myRows = rows.filter((r) => keys.has(norm(r.name)));
    const problems: string[] = [];
    if (myRows.length === 0) problems.push("NO_ROW_ON_FUNCTIONS_PAGE");
    const myPages: string[] = [];
    for (const r of myRows) {
      const slug = r.slug.trim();
      if (!docSlugs.has(slug)) { problems.push(`SLUG_NOT_FOUND(${r.slug})`); continue; }
      if (r.slug !== slug) problems.push(`SLUG_HAS_WHITESPACE("${r.slug}")`);
      const p = pageBySlug.get(slug);
      if (!p) continue; // filtered out by --only
      myPages.push(p.file.name);
      const haystack = norm(`${p.file.name} ${p.text} ${p.equations.map((e) => e.raw).join(" ")}`);
      if (![...keys].some((k) => haystack.includes(k))) problems.push(`NOT_NAMED_ON_PAGE(${p.file.name})`);
      for (const f of p.flags) problems.push(`${f}(${p.file.name})`);
    }
    functionFindings.push({ names, problems: [...new Set(problems)], pages: [...new Set(myPages)] });
  }
  const linkedSlugs = new Set(rows.map((r) => r.slug.trim()));
  const unlinkedPages = docs.filter((d) => !linkedSlugs.has((d.slug ?? "").trim())).map((d) => `${catName.get(d.parentId!)} / ${d.name} (${d.slug})`);

  // ── Report ──
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const dir = join("evals", "function-docs", stamp);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "report.json"), JSON.stringify({ pages, functionFindings, unlinkedPages }, null, 2));

  const count = (flag: string) => pages.filter((p) => p.flags.some((f) => f.startsWith(flag))).length;
  const bad = functionFindings.filter((f) => f.problems.length > 0);
  const md: string[] = [];
  md.push(`# Function documentation audit — ${stamp}`, "");
  md.push(`Functions in the registry: ${functionFindings.length}. Pages audited: ${pages.length}. Functions with at least one problem: ${bad.length}.`, "");
  md.push("## Page problems (count of pages)", "");
  for (const f of ["EMPTY_PAGE", "NO_DESCRIPTION", "NO_SYNTAX", "NO_EXAMPLES", "ONE_EXAMPLE", "NO_NOTES", "SHORT_TEXT", "EMPTY_EQUATION", "EXAMPLE_ERROR"]) md.push(`- ${f}: ${count(f)}`);
  md.push("", "## Function problems", "");
  for (const f of bad) md.push(`- **${f.names.join(" / ")}**: ${f.problems.join("; ")}`);
  md.push("", "## Documents in the folder that the functions page does not link to", "");
  for (const u of unlinkedPages) md.push(`- ${u}`);
  md.push("", "## Pages", "");
  for (const p of pages) {
    md.push(`### ${p.category} / ${p.file.name} (${p.file.slug})`, "");
    md.push(`Functions linked: ${p.functions.join(", ") || "none"}. Blocks: ${p.blocks}. Text: ${p.textChars} characters. Flags: ${p.flags.join(", ") || "none"}.`);
    if (p.notRun.length) md.push(`Not run by the audit: ${p.notRun.join(", ")}.`);
    md.push("");
    for (const e of p.equations) md.push(`- \`${e.raw}\`  →  ${e.error ? "**" + e.result + "**" : e.result}`);
    md.push("");
  }
  writeFileSync(join(dir, "report.md"), md.join("\n"));
  console.log(`Report written to ${dir}/report.md`);
  console.log(`Functions with problems: ${bad.length} of ${functionFindings.length}. Example errors on ${count("EXAMPLE_ERROR")} pages.`);
}

main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => db.$disconnect());
