// Makes images uploaded before uploads became private private too.
//
//   1. Every saved address of an uploaded image (document blocks, version snapshots, image files) is rewritten from its
//      public S3 address to the app's own (/api/image/...), which only serves the image to the app's own pages.
//   2. Only with --s3: every object under uploads/ in the bucket gets the private ACL. (Not needed when the bucket policy
//      itself is narrowed to the public folders; the policy overrides ACLs.)
// The order matters: the addresses are rewritten first, so no saved page points at an address that is about to stop working.
//
// It only reports what it would do unless --write is given:
//   DATABASE_URL=... AWS_ACCESS_KEY_ID=... AWS_SECRET_ACCESS_KEY=... S3_BUCKET=... npx tsx scripts/private-old-images.ts
//   (add --write to change anything)
// Before changing a row, --write saves the original text of every row it will change to a file
// (backups/private-old-images-backup-<time>.json; that folder is already git-ignored). To undo, run with --restore <that file>.
// Addresses in the bucket that are not uploads (stock pictures the site shows) are listed and never changed, and stock/ is
// never made private.

import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { ListObjectsV2Command, PutObjectAclCommand, S3Client } from "@aws-sdk/client-s3";
import { otherBucketAddresses, rewriteLegacyImageAddresses } from "../utils/legacyImageAddress";

const WRITE = process.argv.includes("--write");
const DO_S3 = process.argv.includes("--s3");
const RESTORE = process.argv.includes("--restore") ? process.argv[process.argv.indexOf("--restore") + 1] : null;
const bucket = process.env.S3_BUCKET ?? "cadwolf";
const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL!, ssl: { rejectUnauthorized: false } }) });
const s3 = new S3Client({ region: process.env.AWS_REGION ?? "us-west-2" });

const others = new Set<string>();
let changedRows = 0, changedAddresses = 0;

function fix(text: string | null): string | null {
  if (!text) return text;
  for (const a of otherBucketAddresses(text, bucket)) others.add(a);
  const { text: out, count } = rewriteLegacyImageAddresses(text, bucket);
  if (count === 0) return null;
  changedRows++; changedAddresses += count;
  return out;
}

type Change = { table: "components" | "file_versions" | "files"; id: number; before: string; after: string };
const changes: Change[] = [];

function collect(table: Change["table"], rows: { id: number; text: string | null }[]) {
  const before = changedRows;
  for (const r of rows) {
    const out = fix(r.text);
    if (out !== null) changes.push({ table, id: r.id, before: r.text!, after: out });
  }
  console.log(`${table}: ${changedRows - before} of ${rows.length} rows hold an old address`);
}

async function save(c: Change, text: string) {
  if (c.table === "components") await db.component.update({ where: { id: c.id }, data: { content: text } });
  else if (c.table === "file_versions") await db.fileVersion.update({ where: { id: c.id }, data: { snapshotData: text } });
  else await db.file.update({ where: { id: c.id }, data: { itemData: text } });
}

async function restore(file: string) {
  const saved: Change[] = JSON.parse(readFileSync(file, "utf8"));
  for (const c of saved) await save(c, c.before);
  console.log(`Restored the original text of ${saved.length} rows from ${file}`);
}

async function main() {
  if (RESTORE) return restore(RESTORE);
  console.log(WRITE ? "WRITING changes" : "DRY RUN: nothing will be changed (add --write)");

  const comps = await db.component.findMany({ select: { id: true, content: true } });
  collect("components", comps.map((c) => ({ id: c.id, text: c.content })));

  const versions = await db.fileVersion.findMany({ select: { id: true, snapshotData: true } });
  collect("file_versions", versions.map((v) => ({ id: v.id, text: v.snapshotData })));

  const files = await db.file.findMany({ select: { id: true, itemData: true } });
  collect("files", files.map((f) => ({ id: f.id, text: f.itemData })));

  if (WRITE && changes.length) {
    mkdirSync("backups", { recursive: true });
    const backup = `backups/private-old-images-backup-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
    writeFileSync(backup, JSON.stringify(changes, null, 2));
    console.log(`Saved the original text of ${changes.length} rows to ${backup}`);
    for (const c of changes) await save(c, c.after);
  }

  console.log(`${changedAddresses} addresses in ${changedRows} rows ${WRITE ? "rewritten" : "would be rewritten"}`);
  if (others.size) {
    console.log(`\n${others.size} other addresses in this bucket were found (not uploads; left alone). If any is private data it needs its own handling:`);
    for (const a of [...others].slice(0, 50)) console.log("  " + a);
    if (others.size > 50) console.log(`  ... and ${others.size - 50} more`);
  }

  if (!DO_S3) return console.log("\nS3 objects not touched (add --s3 to also set the private ACL on uploads/).");
  let token: string | undefined, objects = 0;
  do {
    const page = await s3.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: "uploads/", ContinuationToken: token }));
    for (const o of page.Contents ?? []) {
      objects++;
      if (WRITE && o.Key) await s3.send(new PutObjectAclCommand({ Bucket: bucket, Key: o.Key, ACL: "private" }));
    }
    token = page.NextContinuationToken;
  } while (token);
  console.log(`uploads/ objects ${WRITE ? "made private" : "that would be made private"}: ${objects}`);
}

main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => db.$disconnect());
