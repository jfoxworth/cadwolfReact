// Recounts what every paying account stores and prints what is over its allowance (2 GB Pro, 20 GB Business).
//   pnpm dlx tsx --env-file=.env.local scripts/recount-storage.ts          report only, changes nothing
//   pnpm dlx tsx --env-file=.env.local scripts/recount-storage.ts --write  also resets each account's saved
//                                                                          picture total to the recount
// An account is a Pro user, or a Business team (the owner plus every member).
import { db } from "../utils/db";
import { measureStorage } from "../utils/storageUsage";

import { INCLUDED_STORAGE_BYTES } from "../lib/billing/storageOverage";
const write = process.argv.includes("--write");
const mb = (b: bigint) => (Number(b) / 1048576).toFixed(1);

async function main() {
  const teams = await db.team.findMany({
    where: { tier: "business" },
    select: { id: true, name: true, ownerId: true, storageUsed: true, members: { select: { userId: true } } },
  });
  const inTeam = new Set<number>();
  const rows: { allowance: bigint; label: string; saved: bigint; images: bigint; content: bigint; apply: () => Promise<unknown> }[] = [];

  for (const t of teams) {
    const ids = [...new Set([t.ownerId, ...t.members.map((m) => m.userId)])];
    ids.forEach((id) => inTeam.add(id));
    const m = await measureStorage(ids);
    rows.push({
      allowance: INCLUDED_STORAGE_BYTES.business, label: `team ${t.id} "${t.name}" (${ids.length} people)`, saved: t.storageUsed, images: m.imageBytes, content: m.contentBytes,
      apply: () => db.team.update({ where: { id: t.id }, data: { storageUsed: m.imageBytes } }),
    });
  }

  const pros = await db.user.findMany({ where: { tier: "pro" }, select: { id: true, email: true, storageUsed: true } });
  for (const u of pros) {
    if (inTeam.has(u.id)) continue; // counted with their team
    const m = await measureStorage([u.id]);
    rows.push({
      allowance: INCLUDED_STORAGE_BYTES.pro, label: `pro user ${u.id}`, saved: u.storageUsed, images: m.imageBytes, content: m.contentBytes,
      apply: () => db.user.update({ where: { id: u.id }, data: { storageUsed: m.imageBytes } }),
    });
  }

  console.log("account | saved picture total MB | counted pictures MB | counted content MB | over allowance MB");
  for (const r of rows) {
    const over = r.images + r.content > r.allowance ? r.images + r.content - r.allowance : BigInt(0);
    console.log(`${r.label} | ${mb(r.saved)} | ${mb(r.images)} | ${mb(r.content)} | ${mb(over)}`);
    if (write && r.saved !== r.images) await r.apply();
  }
  console.log(write ? "Saved picture totals reset to the recount." : "Report only. Nothing was changed.");
  console.log(`${rows.length} paying account(s).`);
}

main().finally(() => db.$disconnect());
