// Runs once before the API tests: writes the SQL for the current Prisma schema to a temp file, so the
// test database always matches prisma/schema.prisma.
import { execFileSync } from "child_process";
import { mkdtempSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import path from "path";

export default function setup() {
  const root = path.resolve(__dirname, "../..");
  const sql = execFileSync(
    path.join(root, "node_modules/.bin/prisma"),
    ["migrate", "diff", "--from-empty", "--to-schema", "prisma/schema.prisma", "--script"],
    { cwd: root, encoding: "utf8", env: { ...process.env, DATABASE_URL: "postgresql://unused@localhost/unused" } },
  );
  const dir = mkdtempSync(path.join(tmpdir(), "engentic-test-"));
  const file = path.join(dir, "schema.sql");
  writeFileSync(file, sql);
  process.env.TEST_SCHEMA_SQL = file;
}
