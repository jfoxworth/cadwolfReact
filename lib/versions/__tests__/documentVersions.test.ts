import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";
import { COPIED_TABLES, NOT_COPIED_TABLES, itemDataForVersion, markCurrent } from "@/utils/documentVersionRules";

// Finds every model in prisma/schema.prisma that points at a document (a fileId/documentId field, or a
// relation to File) and checks it is listed as copied or deliberately not copied.
function modelsPointingAtDocuments(): string[] {
  const schema = fs.readFileSync(path.join(process.cwd(), "prisma/schema.prisma"), "utf8");
  const out: string[] = [];
  for (const m of schema.matchAll(/^model (\w+) \{([\s\S]*?)^\}/gm)) {
    const [, name, body] = m;
    if (name === "File") continue;
    const points = /^\s*(fileId|documentId|sourceFileId)\s/m.test(body) || /^\s*\w+\s+File\??\s+@relation/m.test(body);
    if (!points) continue;
    const table = body.match(/@@map\("([^"]+)"\)/)?.[1];
    if (table) out.push(table);
  }
  return out;
}

describe("document versions: every table that points at a document is accounted for", () => {
  it("lists each such table as copied or deliberately not copied", () => {
    const known = new Set<string>([...COPIED_TABLES, ...Object.keys(NOT_COPIED_TABLES)]);
    const missing = modelsPointingAtDocuments().filter((t) => !known.has(t));
    expect(missing).toEqual([]);
  });
  it("does not list a table as both", () => {
    for (const t of COPIED_TABLES) expect(NOT_COPIED_TABLES[t]).toBeUndefined();
  });
});

describe("versions helpers", () => {
  it("marks the highest number as current, newest first", () => {
    const r = markCurrent([{ versionNumber: 1 }, { versionNumber: 3 }, { versionNumber: 2 }]);
    expect(r.map((x) => x.versionNumber)).toEqual([3, 2, 1]);
    expect(r.map((x) => x.isCurrent)).toEqual([true, false, false]);
  });
  it("drops permission keys but keeps other settings", () => {
    const out = JSON.parse(itemDataForVersion(JSON.stringify({ width: 900, viewPerm: "everyone", editPerm: "list", adminPerm: "list", solver: "browser" })));
    expect(out).toEqual({ width: 900, solver: "browser" });
  });
  it("copes with empty or broken itemData", () => {
    expect(itemDataForVersion(null)).toBe("{}");
    expect(itemDataForVersion("not json")).toBe("{}");
  });
});
