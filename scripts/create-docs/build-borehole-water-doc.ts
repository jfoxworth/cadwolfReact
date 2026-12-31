// Fills the document fpsGRXGQ-m with the PTC Mathcad example "Calculating Water Amount for Borehole Drilling" (worksheet by Chris Russell).
// The numbers and formulas are the worksheet's own. The page must be empty. Dry run by default: every equation is solved first.
// --write saves a backup and writes.
//
// Run:  pnpm dlx tsx --env-file=.env.local scripts/create-docs/build-borehole-water-doc.ts [--write]
import { mkdirSync, writeFileSync } from "fs";
import { join } from "path";
import { randomUUID } from "crypto";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { solveDocument } from "../../solver/worker/document-solver";
import type { OrderedBlock } from "../../solver/types";

const WRITE = process.argv.includes("--write");
const SLUG = "fpsGRXGQ-m";

type Block = { typeId: number; content: Record<string, unknown>; name: string | null };
const h = (text: string, level: number): Block => ({ typeId: 2, content: { _v2: true, text, level }, name: null });
const txt = (html: string): Block => ({ typeId: 1, content: { _v2: true, text: html }, name: null });
// `unit` is a display unit: it changes only how the result is shown.
const eq = (raw: string, unit?: string): Block => ({
  typeId: 3,
  content: { _v2: true, raw, ...(unit ? { displayOptions: { displayUnit: unit } } : {}) },
  name: raw.split("=")[0].trim(),
});

const BLOCKS: Block[] = [
  h("Water to inject into a borehole during air drilling", 1),
  txt(
    "<p>When a borehole is drilled with air, the air that comes up from the bottom of the hole already carries some water vapor. " +
    "It is usual to inject about that amount of water into the hole, which controls dust and helps bring up larger cuttings. " +
    "This page works out how much, from thermodynamics. It follows the PTC Mathcad example <em>Calculating Water Amount for Borehole Drilling</em> by Chris Russell, with the same inputs.</p>" +
    "<ol>" +
    "<li>Find the temperature at the bottom of the hole from the surface temperature and the depth.</li>" +
    "<li>Use the Clausius-Clapeyron equation to find the vapor pressure of water at that temperature.</li>" +
    "<li>Divide by atmospheric pressure to get the fraction of the air that is water.</li>" +
    "<li>Multiply by the density of air to get the amount of water to inject.</li>" +
    "<li>Check the result with Dalton's law and molar masses.</li>" +
    "</ol>",
  ),

  h("Given", 2),
  eq("P_atm = 14.7 psi"),
  eq("T_s_F = 60"),
  eq("grad_F_ft = 0.01"),
  eq("depth_ft = 6000"),
  txt(
    "<p><strong>P_atm</strong> is the atmospheric pressure. <strong>T_s_F</strong> is the surface temperature in degrees Fahrenheit and <strong>grad_F_ft</strong> is how many degrees Fahrenheit the ground warms for each foot of depth. " +
    "<strong>depth_ft</strong> is the hole depth in feet. The temperature, the gradient and the depth are plain numbers in these units, so the Fahrenheit scale is handled in the next section.</p>",
  ),

  h("Temperature at the bottom of the hole", 2),
  txt("<p>The temperature rises by the gradient for every foot of depth. It is then converted from degrees Fahrenheit to kelvin: subtract 32, divide by 1.8, and add 273.15.</p>"),
  eq("T_bh_F = T_s_F + grad_F_ft*depth_ft"),
  eq("T_surf = (T_s_F - 32)/1.8*1 K + 273.15 K"),
  eq("T_bh = (T_bh_F - 32)/1.8*1 K + 273.15 K"),

  h("Vapor pressure at the bottom of the hole (Clausius-Clapeyron)", 2),
  txt(
    "<p>The enthalpy of water as a liquid and as a gas comes from the CRC tables (<em>Thermodynamic Properties of Pure Water</em>, 57th edition). The tables give them in calories per mole, and 1 cal = 4.184 J, so the values below are converted to joules. Their difference is the heat needed to turn a mole of liquid into vapor. " +
    "The equation is referenced to the boiling point of water at 1 atm, <strong>T_1</strong> = 373 K, where the vapor pressure is <strong>P_1</strong> = 1 atm (101,325 Pa):</p>" +
    "<p>P_2 = P_1 · exp( −ΔH / R · (1 / T_bh − 1 / T_1) )</p>",
  ),
  eq("H_liq = -68320*4.184 J/mol"),
  eq("H_gas = -57800*4.184 J/mol"),
  eq("R_gas = 1.9872*4.184 J/(mol*K)"),
  eq("P_1 = 101325 Pa"),
  eq("T_1 = 373 K"),
  eq("dH = H_gas - H_liq"),
  eq("P_2 = P_1*exp(-dH/R_gas*(1/T_bh - 1/T_1))", "psi"),

  h("Amount of water to inject", 2),
  txt(
    "<p><strong>Yi</strong> is the vapor pressure over the atmospheric pressure, the fraction of the air that is water. " +
    "The density of air is its molar mass (29 lb per lb-mole) over the volume of a lb-mole at surface conditions (379 ft³). The water to inject is the fraction times that density, shown in grams per cubic meter.</p>",
  ),
  eq("Yi = P_2/P_atm"),
  eq("rho_air = 29 lb/(379 ft^3)", "lb/ft^3"),
  eq("amt_water = Yi*rho_air", "g/m^3"),

  h("Check with Dalton's law", 2),
  txt(
    "<p>By Dalton's law the water vapor takes its share of the total pressure, so the mole fraction of water is the vapor pressure over the total pressure. " +
    "One lb-mole of the mixture then holds Ywtr lb-moles of water, which weighs 18 lb per lb-mole, and the rest is air at 29 lb per lb-mole.</p>",
  ),
  eq("Ywtr = P_2/P_atm"),
  eq("lb_water = Ywtr*18 lb", "lb"),
  eq("lb_air = (1 - Ywtr)*29 lb", "lb"),
  eq("water_air_ratio = lb_water/lb_air"),

  h("Notes", 2),
  txt(
    "<ul>" +
    "<li>The first method multiplies the water fraction by the density of air, as the original worksheet does. It is a quick estimate. " +
    "The Dalton's law check weighs the water and the air in one lb-mole of the mixture, so the two do not give exactly the same amount.</li>" +
    "<li>Change the depth, the surface temperature or the gradient in the Given section and everything below follows.</li>" +
    "<li>The worksheet also has a Reynolds number calculation at the end. It is not included here.</li>" +
    "</ul>",
  ),
];

async function verify() {
  const ordered: OrderedBlock[] = [];
  BLOCKS.forEach((b, i) => {
    if (b.typeId === 3) ordered.push({ id: `b${i}`, order: i, type: "EQUATION", definition: { raw: b.content.raw as string, ...(b.content.displayOptions ? { displayOptions: b.content.displayOptions } : {}) } } as OrderedBlock);
  });
  const out = await solveDocument(ordered, ordered[0].id, []);
  const bad = out.results.filter((r) => r.errors.length > 0);
  console.log(`Solver check: ${out.results.length} equations solved, ${bad.length} with errors`);
  bad.forEach((r) => console.log("  ERROR", BLOCKS[Number(r.blockId.slice(1))].content.raw, "->", r.errors[0]));
  if (bad.length > 0) throw new Error("Some equations do not solve, so nothing was written.");
  for (const r of out.results) {
    const b = BLOCKS[Number(r.blockId.slice(1))];
    if (!r.solution) continue;
    const lhs = r.display.equation ?? "";
    const rhs = r.display.solution ?? "";
    b.content.solution = { real: r.solution.real, size: r.solution.size, units: r.solution.units, display: rhs ? `${lhs} = ${rhs}` : lhs, errors: [] };
    console.log(`  ${String(b.content.raw).padEnd(52)} ${rhs.replace(/\\,/g, "")}`);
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
    console.log(`${WRITE ? "WRITE" : "DRY RUN"}: "${file.name}" (id ${file.id}) has ${existing.length} block(s); ${BLOCKS.length} would be created`);
    if (existing.length > 0) throw new Error("The document is not empty, so nothing was written.");
    if (!WRITE) return;

    const dir = join("evals", "function-docs", "backups");
    mkdirSync(dir, { recursive: true });
    const backup = join(dir, `borehole-water-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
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
