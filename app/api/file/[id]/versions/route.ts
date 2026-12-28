import { NextRequest, NextResponse } from "next/server";
import { db } from "@/utils/db";
import { getSessionUser } from "@/utils/getSessionUser";
import { checkPermission } from "@/utils/checkPermission";
import { createNextVersion, VersionError } from "@/utils/documentVersions";
import { badRequest, positiveId } from "@/utils/inputChecks";

// GET /api/file/[id]/versions — list the old saved copies (the clock button's history)
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const { userId } = await getSessionUser();
  const fileId = positiveId(id);
  if (fileId === null) return badRequest("Invalid id");

  const canView = await checkPermission(fileId, userId, "view");
  if (!canView) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const versions = await db.fileVersion.findMany({
    where: { fileId, partTreeId: null },
    orderBy: { version: "desc" },
    select: { id: true, version: true, createdBy: true, createdAt: true },
  });

  // Fetch creator names
  const userIds = [...new Set(versions.map((v) => v.createdBy))];
  const users = await db.user.findMany({
    where: { id: { in: userIds } },
    select: { id: true, name: true },
  });
  const userMap = new Map(users.map((u) => [u.id, u.name]));

  return NextResponse.json(
    versions.map((v) => ({
      id: v.id,
      version: v.version,
      createdBy: v.createdBy,
      createdByName: userMap.get(v.createdBy) ?? "Unknown",
      createdAt: v.createdAt.toISOString(),
    })),
  );
}

// POST /api/file/[id]/versions — make the next version of a document. The document keeps its ID and moves
// to the next number; its previous state becomes a new, locked document (see utils/documentVersions.ts).
// Needs edit permission on the document. Does not use or change the checkout.
export async function POST(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const { userId } = await getSessionUser();
  const fileId = positiveId(id);
  if (fileId === null) return badRequest("Invalid id");
  if (!Number.isInteger(fileId)) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const canEdit = await checkPermission(fileId, userId, "edit");
  if (!canEdit) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  try {
    const result = await createNextVersion(fileId, userId);
    return NextResponse.json(result, { status: 201 });
  } catch (e) {
    if (e instanceof VersionError) {
      const status = e.code === "checked-out" ? 409 : e.code === "not-found" ? 404 : 400;
      return NextResponse.json({ error: e.message }, { status });
    }
    throw e;
  }
}
