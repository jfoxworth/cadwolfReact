// Fills the document "Bolt tensile forces in a flanged pipe" (slug 7xZXTZ-AO9), the Mathcad flange-pipe example, with the
// continuity and momentum calculation. The page holds one image block already; the script puts a title and intro above
// it (by moving the image down) and adds the rest below. It stops unless the page holds exactly that one image block.
// Dry run by default: every equation is solved first. --write saves a backup (evals/function-docs/backups/) and writes.
//
// Run:  pnpm dlx tsx --env-file=.env.local scripts/create-docs/build-flange-bolts-doc.ts [--write]
import { mkdirSync, writeFileSync } from "fs";
import { join } from "path";
import { randomUUID } from "crypto";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { solveDocument } from "../../solver/worker/document-solver";
import type { OrderedBlock } from "../../solver/types";

const WRITE = process.argv.includes("--write");
const SLUG = "7xZXTZ-AO9";

type Block = { typeId: number; content: Record<string, unknown>; name: string | null };
const h1 = (text: string): Block => ({ typeId: 2, content: { _v2: true, text, level: 1 }, name: null });
const h2 = (text: string): Block => ({ typeId: 2, content: { _v2: true, text, level: 2 }, name: null });
const txt = (html: string): Block => ({ typeId: 1, content: { _v2: true, text: html }, name: null });
const eq = (raw: string): Block => ({ typeId: 3, content: { _v2: true, raw }, name: raw.split("=")[0].trim() });
const IMAGE = "IMAGE";

const BLOCKS: (Block | typeof IMAGE)[] = [
  h1("Bolt tensile forces in a flanged pipe"),
  txt(
    "<p>A pipe carries water that splits into two streams. The part of the pipe after the flange is held to the rest of the pipe by six bolts. " +
    "The question is how much force the bolts must carry, and whether they are in tension or compression.</p>" +
    "<p>The answer comes from a <strong>control volume</strong> drawn around the pipe after the flange. Water enters through the flange and leaves through two outlets, so the water changes momentum. " +
    "The force needed to change that momentum comes from the pressure at the flange and from the bolts. Writing the momentum balance in the horizontal direction gives the bolt force.</p>",
  ),
  IMAGE,

  h2("Given"),
  eq("rho = 1.94 slug/ft^3"),
  eq("p1 = 10 psi"),
  eq("A1 = 0.8 ft^2"),
  eq("V1 = 20 ft/s"),
  eq("A2 = 0.4 ft^2"),
  eq("V2 = 30 ft/s"),
  eq("A3 = 0.8 ft^2"),
  eq("th = 43 deg"),
  eq("nb = 6"),
  eq("Dbolt = 1 in"),
  txt(
    "<p>Section 1 is the inlet at the flange: area <strong>A1</strong>, speed <strong>V1</strong>, and gauge pressure <strong>p1</strong>. Section 2 is the outlet leaving to the left, with area <strong>A2</strong> and speed <strong>V2</strong>. " +
    "Section 3 is the outlet leaving down and to the right at the angle <strong>th</strong> below horizontal, with area <strong>A3</strong>. <strong>nb</strong> is the number of bolts.</p>" +
    "<p><strong>Assumptions.</strong> The figure does not give the fluid or the bolt size, so the fluid is taken to be water (<strong>rho</strong> = 1.94 slug/ft³) and the bolts are taken to be <strong>Dbolt</strong> = 1 in in diameter. " +
    "Change <strong>Dbolt</strong> to the real bolt size; the bolt force does not depend on it, only the stress does. The pressure at both outlets is atmospheric, so their gauge pressure is zero. " +
    "The weight of the water and of the pipe is neglected, because it acts downward and the balance below is horizontal.</p>",
  ),

  h2("Continuity"),
  txt("<p>The water that enters must leave, so the flow rate into section 1 equals the sum of the flow rates out of sections 2 and 3. Section 3's speed follows from its flow rate and area.</p>"),
  eq("Q1 = V1*A1"),
  eq("Q2 = V2*A2"),
  eq("Q3 = Q1 - Q2"),
  eq("V3 = Q3/A3"),

  h2("Momentum balance"),
  txt(
    "<p>Take <em>x</em> to the right, along the pipe. For the control volume the sum of the forces in <em>x</em> equals the momentum flux leaving minus the momentum flux entering. " +
    "The forces are the pressure force at the flange, <strong>Fp</strong> = p1 · A1, which pushes to the right, and the bolt force <strong>Fb</strong>, whose sign is not known yet. " +
    "Each momentum flux is the density times the flow rate times the speed, and only the part along <em>x</em> counts.</p>" +
    "<ul>" +
    "<li><strong>Min</strong> = rho · Q1 · V1 enters moving right.</li>" +
    "<li><strong>M2</strong> = rho · Q2 · V2 leaves moving left, so it counts as negative.</li>" +
    "<li><strong>M3x</strong> = rho · Q3 · V3 · cos(th) leaves moving right, using only the horizontal part of its velocity.</li>" +
    "</ul>" +
    "<p>The balance is <em>Fp + Fb = M3x − M2 − Min</em>, so <em>Fb = M3x − M2 − Min − Fp</em>.</p>",
  ),
  eq("Fp = p1*A1"),
  eq("Min = rho*Q1*V1"),
  eq("M2 = rho*Q2*V2"),
  eq("M3x = rho*Q3*V3*cos(th)"),
  eq("Fb = M3x - M2 - Min - Fp"),
  txt("<p><strong>Fb</strong> is negative, so the bolts push on the pipe to the left. They pull the pipe back against the flange, so they are in <strong>tension</strong>, as assumed.</p>"),

  h2("Force and stress in each bolt"),
  txt("<p>The tension in the bolts is the size of <strong>Fb</strong>. It is shared equally by the six bolts, and the stress is the force on one bolt divided by its cross-sectional area.</p>"),
  eq("Ftotal = abs(Fb)"),
  eq("Fbolt = Ftotal/nb"),
  eq("Abolt = pi*Dbolt^2/4"),
  eq("stress = Fbolt/Abolt"),
  txt("<p>The same results in US units, as plain numbers:</p>"),
  eq("Ftotal_lbf = Ftotal/(1 lbf)"),
  eq("Fbolt_lbf = Fbolt/(1 lbf)"),
  eq("stress_psi = stress/(1 psi)"),

  h2("Notes"),
  txt(
    "<ul>" +
    "<li>The result depends on the pressure, the three momentum fluxes and the angle. If the bolts came out in compression, <strong>Fb</strong> would be positive.</li>" +
    "<li>Using the actual weight of the water would add a vertical force and a vertical balance. It does not change the horizontal bolt force.</li>" +
    "<li>The stress is the average tensile stress. It does not include the stress concentration at the thread or any preload.</li>" +
    "<li>The values come from the figure in the Munson fluid mechanics example used in the original worksheet. The worksheet's own numbers were not available, so the bolt diameter and the fluid are assumptions, as stated above.</li>" +
    "</ul>",
  ),
];

async function verify() {
  const ordered: OrderedBlock[] = [];
  BLOCKS.forEach((b, i) => {
    if (b !== IMAGE && b.typeId === 3) ordered.push({ id: `b${i}`, order: i, type: "EQUATION", definition: { raw: b.content.raw as string } } as OrderedBlock);
  });
  const out = await solveDocument(ordered, ordered[0].id, []);
  const bad = out.results.filter((r) => r.errors.length > 0);
  console.log(`Solver check: ${out.results.length} equations solved, ${bad.length} with errors`);
  bad.forEach((r) => console.log("  ERROR", BLOCKS[Number(r.blockId.slice(1))] === IMAGE ? "" : (BLOCKS[Number(r.blockId.slice(1))] as Block).content.raw, "->", r.errors[0]));
  if (bad.length > 0) throw new Error("Some equations do not solve, so nothing was written.");
  for (const r of out.results) {
    const b = BLOCKS[Number(r.blockId.slice(1))] as Block;
    if (!r.solution) continue;
    const lhs = r.display.equation ?? "";
    const rhs = r.display.solution ?? "";
    b.content.solution = { real: r.solution.real, size: r.solution.size, units: r.solution.units, display: rhs ? `${lhs} = ${rhs}` : lhs, errors: [] };
    console.log(`  ${String(b.content.raw).padEnd(34)} ${r.solution.real["0-0"]} ${r.solution.units}`);
  }
}

async function main() {
  await verify();
  const db = new PrismaClient({
    adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL!, ssl: { rejectUnauthorized: false } }),
  });
  try {
    const file = await db.file.findFirst({ where: { slug: SLUG, deletedAt: null } });
    if (!file) throw new Error(`Document ${SLUG} not found`);
    const existing = await db.component.findMany({ where: { fileId: file.id, deletedAt: null }, orderBy: { order: "asc" } });
    console.log(`${WRITE ? "WRITE" : "DRY RUN"}: "${file.name}" (id ${file.id}) has ${existing.length} block(s); the image moves to position ${BLOCKS.indexOf(IMAGE)} and ${BLOCKS.length - 1} blocks are created`);
    if (existing.length !== 1 || existing[0].componentTypeId !== 10) throw new Error("Expected exactly the one image block; the page was edited, so nothing was written.");
    if (!WRITE) return;

    const dir = join("evals", "function-docs", "backups");
    mkdirSync(dir, { recursive: true });
    const backup = join(dir, `flange-bolts-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
    writeFileSync(backup, JSON.stringify({ fileId: file.id, slug: SLUG, components: existing }));
    console.log(`Backup written to ${backup}`);
    for (const [order, b] of BLOCKS.entries()) {
      if (b === IMAGE) { await db.component.update({ where: { id: existing[0].id }, data: { order } }); continue; }
      await db.component.create({
        data: { fileId: file.id, componentTypeId: b.typeId, content: JSON.stringify(b.content), order, itemid: randomUUID(), name: b.name, inEdit: 1 },
      });
    }
    console.log(`Done: http://localhost:3000/document/${SLUG}`);
  } finally {
    await db.$disconnect();
  }
}
main().catch((e) => { console.error(e); process.exitCode = 1; });
