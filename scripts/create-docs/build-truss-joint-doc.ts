// Fills the document "Calculating Force on a Truss Connection Joint" (slug p7Az6vuHxq) with a generic truss-joint example:
// member forces resolved at a joint, weld shear, riser (tube) buckling with an if-branch, combined axial and bending,
// and base-plate bearing. It is a generic version of the idea in the PTC Mathcad worksheet; every number is an assumption.
// The page must be empty. Dry run by default: every equation is solved first. --write saves a backup and writes.
//
// Run:  pnpm dlx tsx --env-file=.env.local scripts/create-docs/build-truss-joint-doc.ts [--write]
import { mkdirSync, writeFileSync } from "fs";
import { join } from "path";
import { randomUUID } from "crypto";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { solveDocument } from "../../solver/worker/document-solver";
import type { OrderedBlock } from "../../solver/types";

const WRITE = process.argv.includes("--write");
const SLUG = "p7Az6vuHxq";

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
  h("Force and stress on a truss connection joint", 1),
  txt(
    "<p>Two truss members meet at a joint at the top of a short steel tube, the <strong>riser</strong>. The riser stands on a round base plate that bears on a concrete footing. " +
    "The joint has to carry the members' forces safely, and this page checks each part of that load path in turn.</p>" +
    "<ol>" +
    "<li>Resolve the two member forces into one vertical force and one horizontal force at the joint, and the bending moment the horizontal force causes at the base of the riser.</li>" +
    "<li>Check the welds that connect each member to the joint.</li>" +
    "<li>Find the section properties of the riser, then check that it does not buckle, using Euler's formula for a slender column and Johnson's formula for a stocky one.</li>" +
    "<li>Check the riser under axial force and bending together.</li>" +
    "<li>Check the pressure the base plate puts on the concrete, and whether any part of the plate would lift.</li>" +
    "</ol>" +
    "<p>Every check is written as a <strong>ratio</strong> of what the part carries to what it is allowed to carry. A ratio below 1 passes. " +
    "The numbers are an example chosen for this page; replace any value in the Given section and everything below follows.</p>",
  ),

  h("Given", 2),
  h("Truss members", 3),
  eq("P_mem1 = 60 kN"),
  eq("ang_mem1 = 40 deg"),
  eq("P_mem2 = 58 kN"),
  eq("ang_mem2 = 45 deg"),
  txt(
    "<p>Both members push on the joint (compression). Member 1 comes in from the upper left and member 2 from the upper right. " +
    "<strong>P_mem1</strong> and <strong>P_mem2</strong> are their forces, and <strong>ang_mem1</strong> and <strong>ang_mem2</strong> are the angles each makes with the horizontal.</p>",
  ),
  h("Welds", 3),
  eq("L_weld = 120 mm"),
  eq("w_weld = 6 mm"),
  txt("<p>Each member is attached by two fillet welds of leg size <strong>w_weld</strong> and length <strong>L_weld</strong>.</p>"),
  h("Riser and base plate", 3),
  eq("D_riser = 150 mm"),
  eq("t_riser = 8 mm"),
  eq("h_riser = 1 m"),
  eq("D_base = 520 mm"),
  txt("<p>The riser is a round tube of outer diameter <strong>D_riser</strong> and wall thickness <strong>t_riser</strong>, and its height from the base plate to the joint is <strong>h_riser</strong>. The base plate is a disc of diameter <strong>D_base</strong>.</p>"),
  h("Materials and factors", 3),
  eq("Fyld = 250 MPa"),
  eq("Emod = 200 GPa"),
  eq("F_exx = 480 MPa"),
  eq("f_conc = 25 MPa"),
  eq("K_fac = 2.1"),
  eq("SF = 1.67"),
  txt(
    "<p><strong>Fyld</strong> and <strong>Emod</strong> are the yield strength and the modulus of elasticity of the riser steel. <strong>F_exx</strong> is the strength of the weld metal and <strong>f_conc</strong> the compressive strength of the concrete. " +
    "<strong>K_fac</strong> is the effective length factor of the riser: it is fixed at the base and free at the top, which is 2.1 for design. <strong>SF</strong> is the safety factor applied to the riser's capacity.</p>",
  ),
  txt(
    "<p><strong>Assumptions.</strong> The original worksheet's own numbers were not available, so all values above are chosen for this example. " +
    "The weight of the members, the joint and the riser is neglected. The members are pinned to the joint, so they carry only axial force. The base of the riser is fixed to the plate. " +
    "The weld and concrete limits follow the usual allowable-stress rules: weld shear 0.30 × F_exx and concrete bearing 0.35 × f_conc.</p>",
  ),

  h("Forces at the joint", 2),
  txt(
    "<p>Each member force is split into a vertical part (its force times the sine of its angle) and a horizontal part (its force times the cosine). " +
    "The vertical parts add, because both members push down. The horizontal parts push in opposite directions, so they partly cancel. " +
    "A positive <strong>H_tot</strong> means a net push to the right. The horizontal force acts at the top of the riser, a height <strong>h_riser</strong> above the base, so it bends the riser with a moment at the base.</p>",
  ),
  eq("V_tot = P_mem1*sin(ang_mem1) + P_mem2*sin(ang_mem2)", "kN"),
  eq("H_tot = P_mem1*cos(ang_mem1) - P_mem2*cos(ang_mem2)", "kN"),
  eq("M_base = abs(H_tot)*h_riser", "kN*m"),

  h("Weld check", 2),
  txt(
    "<p>A fillet weld fails by shearing across its <em>throat</em>, the shortest distance through the weld, which is 0.707 times the leg size. " +
    "The area that carries the load is the throat times the length of both welds. The shear stress is the member force divided by that area. The allowable stress is 0.30 times the weld metal strength.</p>",
  ),
  eq("A_weld = 2*0.707*w_weld*L_weld", "mm^2"),
  eq("tau_1 = P_mem1/A_weld", "MPa"),
  eq("tau_2 = P_mem2/A_weld", "MPa"),
  eq("tau_allow = 0.3*F_exx", "MPa"),
  eq("weld_ratio = max(tau_1, tau_2)/tau_allow"),

  h("Riser section properties", 2),
  txt(
    "<p>The area, the second moment of area <strong>I_riser</strong> and the section modulus <strong>S_riser</strong> of the tube come from its outer and inner diameters. " +
    "The radius of gyration <strong>r_gyr</strong> measures how the material is spread about the centre and sets how slender the column is.</p>",
  ),
  eq("D_in = D_riser - 2*t_riser", "mm"),
  eq("A_riser = pi/4*(D_riser^2 - D_in^2)", "mm^2"),
  eq("I_riser = pi/64*(D_riser^4 - D_in^4)"),
  eq("S_riser = I_riser/(D_riser/2)", "mm^3"),
  eq("r_gyr = sqrt(I_riser/A_riser)", "mm"),

  h("Buckling of the riser", 2),
  txt(
    "<p>A column can fail by buckling before the steel yields. How it behaves depends on its <strong>slenderness ratio</strong> KLr = K · h / r, the effective length over the radius of gyration. " +
    "The limit between the two behaviours is <strong>C_c</strong> = √(2π²E / Fy).</p>" +
    "<ul>" +
    "<li>A <strong>slender</strong> column (KLr above C_c) buckles elastically, and its critical stress is given by <strong>Euler's formula</strong>: F_e = π²E / KLr².</li>" +
    "<li>A <strong>stocky</strong> column (KLr below C_c) buckles after part of it has yielded, and <strong>Johnson's formula</strong> applies: F_j = Fy · (1 − KLr² / (2 C_c²)).</li>" +
    "</ul>" +
    "<p>The <code>ifelse</code> function picks the right one: <code>ifelse(KLr, &gt;, C_c, F_e, F_j)</code> returns F_e when KLr &gt; C_c, and F_j otherwise. " +
    "Change the height or the tube size in the Given section and the choice changes by itself.</p>",
  ),
  eq("KLr = K_fac*h_riser/r_gyr"),
  eq("C_c = sqrt(2*pi^2*Emod/Fyld)"),
  eq("F_e = pi^2*Emod/KLr^2", "MPa"),
  eq("F_j = Fyld*(1 - KLr^2/(2*C_c^2))", "MPa"),
  eq("F_cr = ifelse(KLr, >, C_c, F_e, F_j)", "MPa"),
  txt("<p>The critical stress times the area is the load at which the column buckles. Dividing by the safety factor gives the allowable axial load. The Euler load for a perfectly elastic column is shown for comparison.</p>"),
  eq("P_euler = pi^2*Emod*I_riser/(K_fac*h_riser)^2", "kN"),
  eq("P_allow = F_cr*A_riser/SF", "kN"),

  h("Axial force and bending together", 2),
  txt(
    "<p>The riser carries the vertical force <strong>V_tot</strong> and the moment <strong>M_base</strong> at once. Each uses up part of its own capacity. " +
    "The allowable moment is the moment that brings the extreme fibre to yield, divided by the safety factor. The two fractions are added, and the sum must not exceed 1: " +
    "V_tot / P_allow + M_base / M_allow ≤ 1.</p>",
  ),
  eq("M_allow = Fyld*S_riser/SF", "kN*m"),
  eq("interact = V_tot/P_allow + M_base/M_allow"),

  h("Base plate and footing", 2),
  txt(
    "<p>The base plate spreads the vertical force over a circle and the moment tips it. The pressure on the concrete is the average pressure plus or minus the pressure the moment adds. " +
    "The largest pressure <strong>p_max</strong> must stay below the allowable bearing pressure. The smallest, <strong>p_min</strong>, must not be negative: a negative value means that edge of the plate would lift off the concrete, and anchor bolts would have to hold it down.</p>",
  ),
  eq("A_base = pi/4*D_base^2"),
  eq("S_base = pi*D_base^3/32"),
  eq("p_max = V_tot/A_base + M_base/S_base", "MPa"),
  eq("p_min = V_tot/A_base - M_base/S_base", "MPa"),
  eq("p_allow = 0.35*f_conc", "MPa"),
  eq("bear_ratio = p_max/p_allow"),
  eq("full_contact = ifelse(p_min, >=, 0 Pa, 1, 0)"),

  h("Summary", 2),
  txt("<p>The joint is adequate when every ratio is at most 1 and the base plate stays in full contact. <strong>worst</strong> is the largest ratio, and <strong>design_ok</strong> is 1 when the whole joint passes and 0 when it does not.</p>"),
  eq("worst = max(weld_ratio, interact, bear_ratio)"),
  eq("design_ok = ifelse(worst, <=, 1, full_contact, 0)"),
  txt("<p>With the values in the Given section the weld, the riser and the footing all have a ratio below 1 and the plate stays in full contact, so <strong>design_ok</strong> is 1.</p>"),

  h("Notes", 2),
  txt(
    "<ul>" +
    "<li>The numbers here are an example. To see a failure, raise <strong>P_mem1</strong>, make <strong>L_weld</strong> shorter, or make <strong>h_riser</strong> longer, and watch the ratios and <strong>design_ok</strong> change.</li>" +
    "<li>Results are shown in kN, MPa and mm. Each equation block has a display unit setting that changes only how its result is shown; the values used by later blocks stay in SI.</li>" +
    "<li>The uplift check is only meaningful while the moment is small. A plate that lifts needs a separate anchor bolt calculation, which is not included.</li>" +
    "<li>The riser check does not include local buckling of the tube wall, which matters for thin walls, or the stress where the welds meet the joint.</li>" +
    "<li>This is a hand-calculation style check. A real design must follow the governing code for the load combinations, the factors and the connection details.</li>" +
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
    const backup = join(dir, `truss-joint-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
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
