// Fills the document "Coupled nonlinear equations with mixed units" (slug NYIbaraQp9) with a pipe-flow example that
// uses nsolve, the counterpart of Mathcad's Given/Find. The page must be empty: the script stops if it has any blocks.
// Dry run by default; --write saves a backup (evals/function-docs/backups/) and then creates the blocks.
//
// Run:  pnpm dlx tsx --env-file=.env.local scripts/create-docs/build-coupled-equations-doc.ts [--write]
import { mkdirSync, writeFileSync } from "fs";
import { join } from "path";
import { randomUUID } from "crypto";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";

const WRITE = process.argv.includes("--write");
const SLUG = "NYIbaraQp9";

type Block = { typeId: number; content: Record<string, unknown>; name: string | null };
const h1 = (text: string): Block => ({ typeId: 2, content: { _v2: true, text, level: 1 }, name: null });
const h2 = (text: string): Block => ({ typeId: 2, content: { _v2: true, text, level: 2 }, name: null });
const txt = (html: string): Block => ({ typeId: 1, content: { _v2: true, text: html }, name: null });
const eq = (raw: string, name: string | null = null): Block => ({ typeId: 3, content: { _v2: true, raw }, name });

const BLOCKS: Block[] = [
  h1("Coupled nonlinear equations with mixed units"),
  txt(
    "<p>Water flows through a long steel pipe. The pressure drop along the pipe and the flow rate are known, and the pipe diameter <strong>D</strong> " +
    "and the water speed <strong>V</strong> are needed. Two more unknowns come with them: the Reynolds number <strong>Re</strong> and the friction factor <strong>f</strong>. " +
    "The four equations depend on each other: <em>f</em> depends on <em>Re</em> and <em>D</em>, <em>Re</em> depends on <em>V</em> and <em>D</em>, and so on, so none of them can be solved alone.</p>" +
    "<p>The unknowns also have different units: a length, a speed, and two plain numbers. <strong>nsolve</strong> solves all four at once and returns each one in its own unit. " +
    "It does the same job as a <em>Given / Find</em> solve block in Mathcad.</p>",
  ),

  h2("Given"),
  eq("rho = 998 kg/m^3", "rho"),
  eq("mu = 0.001 Pa*s", "mu"),
  eq("L = 150 m", "L"),
  eq("dP = 250 kPa", "dP"),
  eq("Q = 0.02 m^3/s", "Q"),
  eq("eps = 0.046 mm", "eps"),
  txt("<p>Water density <strong>rho</strong>, its viscosity <strong>mu</strong>, the pipe length <strong>L</strong>, the pressure drop <strong>dP</strong>, the required flow rate <strong>Q</strong>, and the roughness of the steel wall <strong>eps</strong>.</p>"),

  h2("The four equations"),
  txt(
    "<ol>" +
    "<li><strong>Energy (Darcy–Weisbach):</strong> dP = f · (L / D) · rho · V² / 2</li>" +
    "<li><strong>Flow rate:</strong> Q = V · π · D² / 4</li>" +
    "<li><strong>Reynolds number:</strong> Re = rho · V · D / mu</li>" +
    "<li><strong>Colebrook:</strong> 1 / √f = −2 · log10( eps / (3.7 · D) + 2.51 / (Re · √f) )</li>" +
    "</ol>",
  ),

  h2("Solution"),
  txt(
    "<p>Give <code>nsolve</code> the equations first, then each unknown followed by a starting guess: " +
    "<code>[D, V, Re, f] = nsolve(eq1, eq2, eq3, eq4, D, guess, V, guess, Re, guess, f, guess)</code>. " +
    "An equation is written as <code>left == right</code>. The unit of each guess is the unit of that unknown, so <code>0.1 m</code> makes D a length and <code>1 m/s</code> makes V a speed. " +
    "Re and f get plain numbers.</p>",
  ),
  eq("[D, V, Re, f] = nsolve(dP == f*(L/D)*rho*V^2/2, Q == V*pi*D^2/4, Re == rho*V*D/mu, 1/sqrt(f) == -2*log10(eps/(3.7*D) + 2.51/(Re*sqrt(f))), D, 0.1 m, V, 1 m/s, Re, 100000, f, 0.02)"),
  txt("<p>The pipe needs a diameter of about 0.0815 m (81.5 mm), with the water moving at about 3.83 m/s. The Reynolds number is about 3.1 × 10<sup>5</sup>, so the flow is turbulent, and the friction factor is about 0.0185.</p>"),

  h2("Check"),
  txt("<p>Put the answers back into the equations. Each result should match its given value, and the Colebrook difference should be zero.</p>"),
  eq("Qcheck = V*pi*D^2/4", "Qcheck"),
  eq("dPcheck = f*(L/D)*rho*V^2/2", "dPcheck"),
  eq("Recheck = rho*V*D/mu", "Recheck"),
  eq("colebrook = 1/sqrt(f) + 2*log10(eps/(3.7*D) + 2.51/(Re*sqrt(f)))", "colebrook"),

  h2("Notes"),
  txt(
    "<ul>" +
    "<li>Write one equation for each unknown. The number of equations must equal the number of unknowns.</li>" +
    "<li>The guesses matter. The solver starts there and follows the equations to the nearest solution, so a system with more than one solution can give a different one from a different guess. If it cannot find one, it reports an error and asks for different guesses.</li>" +
    "<li>An equation can also be an expression that must equal zero, for example <code>dP - f*(L/D)*rho*V^2/2</code>.</li>" +
    "<li>Both sides of an equation must have the same units. An equation that adds a length to a time is reported as an error.</li>" +
    "<li>The first name in the brackets receives the main result and the others receive the remaining unknowns, in the order they were listed. With one unknown, write <code>x = nsolve(x^3 == 27, x, 2)</code>.</li>" +
    "<li>Complex unknowns work too, as long as the equations are written with functions that have complex versions.</li>" +
    "<li>In Mathcad this is written as a Given block followed by a Find. Here the equations and guesses are the arguments of one function.</li>" +
    "</ul>",
  ),
];

async function main() {
  const db = new PrismaClient({
    adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL!, ssl: { rejectUnauthorized: false } }),
  });
  try {
    const file = await db.file.findFirst({ where: { slug: SLUG, deletedAt: null } });
    if (!file) throw new Error(`Document ${SLUG} not found`);
    const existing = await db.component.findMany({ where: { fileId: file.id, deletedAt: null } });
    console.log(`${WRITE ? "WRITE" : "DRY RUN"}: "${file.name}" (id ${file.id}) has ${existing.length} blocks; ${BLOCKS.length} would be created`);
    if (existing.length > 0) throw new Error("The document is not empty, so nothing was written.");
    BLOCKS.forEach((b, i) => console.log(`  ${String(i).padStart(2)}  type ${b.typeId}  ${b.name ? `[${b.name}] ` : ""}${JSON.stringify(b.content).slice(0, 110)}`));
    if (!WRITE) return;

    const dir = join("evals", "function-docs", "backups");
    mkdirSync(dir, { recursive: true });
    const backup = join(dir, `coupled-equations-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
    writeFileSync(backup, JSON.stringify({ fileId: file.id, slug: SLUG, components: existing }));
    console.log(`Backup written to ${backup}`);
    for (const [order, b] of BLOCKS.entries()) {
      await db.component.create({
        data: { fileId: file.id, componentTypeId: b.typeId, content: JSON.stringify(b.content), order, itemid: randomUUID(), name: b.name, inEdit: 1 },
      });
    }
    console.log(`Created ${BLOCKS.length} blocks: http://localhost:3000/document/${SLUG}`);
  } finally {
    await db.$disconnect();
  }
}
main().catch((e) => { console.error(e); process.exitCode = 1; });
