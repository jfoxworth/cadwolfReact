// One-off fixes for the curve-fitting documentation pages (polyfit id 185, expfit id 187, logfit id 186
// in /Documentation/Function Validation).
//
// What is wrong with them and what this script does:
//  - polyfit/expfit: blocks holding half equations ("R2=", "R4=", "d") are removed. Blocks of the form
//    "R<n>=polyfit(...)" / "R<n>=expfit(...)" returned the coefficients again under the name R<n> (that was how
//    the page tried to show the second result before the function returned it). The functions now return the
//    coefficient of determination as a second result, so each example is one line: [C<n>, R<n>]=fit(...).
//  - logfit: the page is a template with "New Symbolic", "Enter text here." and "newEquation=1" placeholders and no
//    data. It is filled in with a description, the formulas, a call description, and two examples (exact data
//    and noisy data), in the same layout as the polyfit page.
// Removed blocks get deletedAt set (nothing is hard-deleted). Every change is applied to both copies of the
// block (inEdit 0 and 1). Dry run by default; --write saves a backup of every touched row first
// (evals/function-docs/backups/).
//
// Run:  pnpm dlx tsx --env-file=.env.local scripts/fix-fit-pages.ts [--write]
import { mkdirSync, writeFileSync } from "fs";
import { join } from "path";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";

const WRITE = process.argv.includes("--write");

type Change =
  | { kind: "delete"; compId: number; before: string }
  | { kind: "equation"; compId: number; before: string; after: string }
  | { kind: "text"; compId: number; before: string; after: string };

const norm = (s: string) => s.replace(/\s+/g, "");

function eqText(o: any): string {
  return String(o?.Equation?.newEquation ?? o?.Equation?.Format_equation ?? "");
}

function withEquation(o: any, text: string): any {
  const i = text.indexOf("=");
  const lhs = text.slice(0, i).trim();
  const rhs = text.slice(i + 1).trim();
  const eq = { ...o.Equation };
  eq.newEquation = text;
  eq.Format_equation = text;
  if (eq.Format_equationinuse) eq.Format_equationinuse = text;
  eq.Format_left = lhs;
  eq.Format_right = rhs;
  eq.Format_name = lhs;
  eq.Format_showequation = "";
  return { ...o, Equation: eq };
}

async function main() {
  const db = new PrismaClient({
    adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL!, ssl: { rejectUnauthorized: false } }),
  });
  const changes: Change[] = [];
  const touched = new Map<number, string>(); // component id -> original content (for the backup)
  const pendingWrites: { id: number; content?: string; deleted?: boolean }[] = [];

  try {
    for (const [fileId, name, fn] of [[185, "polyfit", "polyfit"], [187, "expfit", "expfit"]] as const) {
      const file = await db.file.findFirst({ where: { id: fileId, name, deletedAt: null } });
      if (!file) throw new Error(`${name} page (id ${fileId}) not found`);
      const comps = await db.component.findMany({ where: { fileId, deletedAt: null }, orderBy: [{ order: "asc" }, { id: "asc" }] });
      const live = comps.filter((c) => c.inEdit === 1 && c.componentTypeId === 3);
      // Which example numbers already have a [C<n>, R<n>]= line?
      const hasPair = new Set<string>();
      for (const c of live) {
        const m = norm(eqText(JSON.parse(String(c.content)))).match(/^\[C(\d),R(\d)\]=/);
        if (m) hasPair.add(m[1]);
      }
      const rewritten = new Set<string>();
      for (const c of comps.filter((c) => c.componentTypeId === 3)) {
        const o = JSON.parse(String(c.content));
        const t = eqText(o);
        const s = norm(t);
        let action: "delete" | { to: string } | null = null;
        if (/^R\d=$/.test(s) || s === "d") action = "delete";
        const m = s.match(new RegExp(`^R(\\d)=${fn}\\(`));
        if (m) {
          const n = m[1];
          if (hasPair.has(n)) action = "delete";
          else {
            const call = t.slice(t.indexOf("=") + 1).trim();
            // the first R<n>= block becomes the pair line; every other one is removed
            const key = `${n}:${c.inEdit}`;
            if (!rewritten.has(key)) { rewritten.add(key); action = { to: `[C${n}, R${n}]=${call}` }; }
            else action = "delete";
          }
        }
        if (!action) continue;
        touched.set(c.id, String(c.content));
        if (action === "delete") {
          changes.push({ kind: "delete", compId: c.id, before: t });
          pendingWrites.push({ id: c.id, deleted: true });
        } else {
          changes.push({ kind: "equation", compId: c.id, before: t, after: action.to });
          pendingWrites.push({ id: c.id, content: JSON.stringify(withEquation(o, action.to)) });
        }
      }
    }

    // ── logfit ──────────────────────────────────────────────────────────────────
    const logfit = await db.file.findFirst({ where: { id: 186, name: "logfit", deletedAt: null } });
    if (!logfit) throw new Error("logfit page (id 186) not found");
    const lcomps = await db.component.findMany({ where: { fileId: 186, deletedAt: null }, orderBy: [{ order: "asc" }, { id: "asc" }] });
    const byItem = new Map<string, typeof lcomps>();
    for (const c of lcomps) {
      const o = JSON.parse(String(c.content));
      const key = String(o.itemid ?? c.itemid);
      byItem.set(key, [...(byItem.get(key) ?? []), c]);
    }
    const liveL = lcomps.filter((c) => c.inEdit === 1);
    if (liveL.length !== 31) throw new Error(`logfit page has ${liveL.length} live blocks, expected 31; it changed, so nothing was written.`);

    const P = (s: string) => `<p>${s}</p>`;
    // order index -> action ("del", or the new content)
    const plan: Record<number, { del: true } | { sym: string } | { head: string } | { html: string } | { eq: string }> = {
      4: { sym: "y=A+B\\ln\\left(x\\right)" },
      5: { html: P("This is a linear least squares fit of y against ln(x): the natural logarithm of every x value is taken, and a straight line is then fitted to y versus ln(x). The coefficients are found from the following equations, where n is the number of points.") },
      6: { sym: "B=\\frac{n\\sum\\left(y_i\\ln x_i\\right)-\\sum\\ln x_i\\sum y_i}{n\\sum\\left(\\ln x_i\\right)^2-\\left(\\sum\\ln x_i\\right)^2}" },
      7: { sym: "A=\\frac{\\sum y_i-B\\sum\\ln x_i}{n}" },
      8: { head: "Coefficient of Determination" },
      9: { html: P("In addition to the desired coefficients, the logfit function returns the coefficient of determination. This number is determined by the following equation, where y with a hat is the value the fitted equation gives at each x and y with a bar is the mean of the y values:") },
      10: { sym: "r^2=1-\\frac{\\sum{\\left(y_i-\\hat{y}_i\\right)^2}}{\\sum{\\left(y_i-\\bar{y}\\right)^2}}" },
      11: { head: "Function Call" },
      12: { html: P("The logfit function expects to receive two inputs: a vector containing the x values and a vector containing the y values. The x values must be greater than zero, because the logarithm of zero or of a negative number is not defined; a point with such an x value is left out of the fit. The function returns the coefficients as a column vector with A first and B second, and the coefficient of determination as a second result. To receive both, write [C, R]=logfit(x, y). Writing C=logfit(x, y) returns the coefficients only.") },
      13: { del: true },
      14: { head: "Examples" },
      15: { html: P("To demonstrate the logfit function, an x vector is created running from 1 to 20, and a y vector is built from the equation y = 2 + 3 ln(x). Because the data follow the equation exactly, the function returns A = 2 and B = 3, and a coefficient of determination of 1.") },
      16: { eq: "x=[1:1:20]" },
      17: { eq: "y1=2+3*ln(x)" },
      18: { eq: "[C1, R1]=logfit(x, y1)" },
      19: { del: true },
      20: { del: true },
      21: { html: P("Next, a vector is created with some noise added to simulate sampled data. The noise is set to a maximum of 10 percent of each value. The coefficients are now close to, but not exactly, 2 and 3, and the coefficient of determination is slightly below 1.") },
      22: { eq: "y2=y1+DotMult(y1, randMat(-0.1, 0.1, 2, 1, 20))" },
      23: { eq: "[C2, R2]=logfit(x, y2)" },
      24: { del: true },
      25: { del: true },
      26: { del: true },
      27: { html: P("The logfit function expects exactly two inputs. If a vector is empty or has fewer than two usable points, the function returns zeros for the coefficients.") },
      29: { head: "Errors" },
      30: { html: P("The logfit function will return an error if either input is a variable that has not been defined above it on the page.") },
    };
    const orderIdx = new Map(liveL.map((c, i) => [c.id, i]));
    for (const live of liveL) {
      const idx = orderIdx.get(live.id)!;
      const step = plan[idx];
      if (!step) continue;
      const itemKey = String(JSON.parse(String(live.content)).itemid ?? live.itemid);
      for (const c of byItem.get(itemKey) ?? [live]) {
        const o = JSON.parse(String(c.content));
        touched.set(c.id, String(c.content));
        if ("del" in step) {
          changes.push({ kind: "delete", compId: c.id, before: eqText(o) || String(o.text ?? "").slice(0, 60) });
          pendingWrites.push({ id: c.id, deleted: true });
        } else if ("eq" in step) {
          changes.push({ kind: "equation", compId: c.id, before: eqText(o), after: step.eq });
          pendingWrites.push({ id: c.id, content: JSON.stringify(withEquation(o, step.eq)) });
        } else {
          const after = "sym" in step ? step.sym : "head" in step ? step.head : step.html;
          changes.push({ kind: "text", compId: c.id, before: String(o.text ?? "").slice(0, 60), after: after.slice(0, 80) });
          pendingWrites.push({ id: c.id, content: JSON.stringify({ ...o, text: after }) });
        }
      }
    }

    console.log(`${WRITE ? "WRITE" : "DRY RUN"}: ${changes.length} changes in ${touched.size} component rows`);
    for (const c of changes) {
      if (c.kind === "delete") console.log(`  [${c.compId}] DELETE   ${c.before}`);
      else console.log(`  [${c.compId}] ${c.kind.toUpperCase().padEnd(8)} ${c.before}  ->  ${c.after}`);
    }
    if (!WRITE) return;

    const dir = join("evals", "function-docs", "backups");
    mkdirSync(dir, { recursive: true });
    const backup = join(dir, `fit-pages-fix-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
    writeFileSync(backup, JSON.stringify({ components: [...touched].map(([id, content]) => ({ id, content, deletedAt: null })) }));
    console.log(`Backup written to ${backup}`);
    for (const w of pendingWrites) {
      await db.component.update({
        where: { id: w.id },
        data: w.deleted ? { deletedAt: new Date() } : { content: w.content! },
      });
    }
    console.log("Done.");
  } finally {
    await db.$disconnect();
  }
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
