import { describe, it, expect, vi, beforeEach } from "vitest";

type FileRow = { userId: number; parentId: number | null; itemData: string; fileTypeId: string };
const files = new Map<number, FileRow>();
let grants: { fileId: number; subjectType: string; subjectId: number; level: string }[] = [];

vi.mock("@/utils/db", () => ({
  db: {
    file: { findUnique: async ({ where }: { where: { id: number } }) => files.get(where.id) ?? null },
    teamMember: { findMany: async () => [] },
    filePermission: {
      findFirst: async ({ where }: { where: { fileId: number; OR: { subjectId: number }[] } }) =>
        grants.find((g) => g.fileId === where.fileId && where.OR.some((o) => o.subjectId === g.subjectId)) ?? null,
    },
  },
}));

import { checkPermission, canComment } from "@/utils/checkPermission";
import { remapComponentId } from "@/utils/documentVersionRules";
import { cleanBody } from "@/utils/documentComments";

const OWNER = 1, COMMENTER = 2, EDITOR = 3, STRANGER = 4;

beforeEach(() => {
  files.clear();
  // workspace 10 (public to view, comment and edit by list) > document 11 > stored version 12 (child of 11)
  files.set(10, { userId: OWNER, parentId: null, fileTypeId: "Workspace", itemData: JSON.stringify({ viewPerm: "everyone", commentPerm: "list", editPerm: "list", adminPerm: "list" }) });
  files.set(11, { userId: OWNER, parentId: 10, fileTypeId: "Document", itemData: "{}" });
  files.set(12, { userId: OWNER, parentId: 11, fileTypeId: "DocumentVersion", itemData: "{}" });
  grants = [
    { fileId: 10, subjectType: "user", subjectId: COMMENTER, level: "comment" },
    { fileId: 10, subjectType: "user", subjectId: EDITOR, level: "edit" },
  ];
});

describe("comment permission level", () => {
  it("lets a granted commenter comment but not edit", async () => {
    expect(await canComment(11, COMMENTER)).toBe(true);
    expect(await checkPermission(11, COMMENTER, "edit")).toBe(false);
  });
  it("lets editors comment, through their edit grant", async () => {
    expect(await canComment(11, EDITOR)).toBe(true);
  });
  it("does not let a stranger or anonymous visitor comment, even on a public document", async () => {
    expect(await checkPermission(11, STRANGER, "view")).toBe(true);
    expect(await canComment(11, STRANGER)).toBe(false);
    expect(await canComment(11, 0)).toBe(false);
  });
  it("lets the owner comment", async () => {
    expect(await canComment(11, OWNER)).toBe(true);
  });
  it("allows comments on a locked version but never edits, even by the owner", async () => {
    expect(await canComment(12, COMMENTER)).toBe(true);
    expect(await canComment(12, OWNER)).toBe(true);
    expect(await checkPermission(12, OWNER, "edit")).toBe(false);
    expect(await checkPermission(12, EDITOR, "edit")).toBe(false);
  });
});

describe("comment helpers", () => {
  it("points a copied comment at the copy of its block, keeping ids of deleted blocks and null", () => {
    const map = new Map([[5, 105], [6, 106]]);
    expect(remapComponentId(5, map)).toBe(105);
    expect(remapComponentId(null, map)).toBeNull();
    expect(remapComponentId(99, map)).toBe(99);
  });
  it("cleans comment text", () => {
    expect(cleanBody("  hi  ")).toBe("hi");
    expect(cleanBody("   ")).toBeNull();
    expect(cleanBody(5)).toBeNull();
    expect(cleanBody("x".repeat(5001))).toBeNull();
  });
});
