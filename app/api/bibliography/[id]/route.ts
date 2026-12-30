import { NextRequest, NextResponse } from "next/server";
import { db } from "@/utils/db";
import { getSessionUser } from "@/utils/getSessionUser";
import { checkPermission } from "@/utils/checkPermission";
import { badRequest, positiveId, readJson } from "@/utils/inputChecks";
import { checkReference } from "@/utils/bibliographyChecks";

// PUT /api/bibliography/[id] — update fields
export async function PUT(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const numId = positiveId(id);
  if (numId === null) return badRequest("Invalid id");
  const { userId } = await getSessionUser();

  const existing = await db.bibliography.findUnique({ where: { id: numId }, select: { fileId: true } });
  if (!existing) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const canEdit = await checkPermission(existing.fileId, userId, "edit");
  if (!canEdit) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const body = await readJson(req);
  const checked = checkReference(body);
  if (!checked.ok) return badRequest(checked.error);

  const entry = await db.bibliography.update({
    where: { id: numId },
    data: {
      authors: checked.data.authors ?? undefined,
      title:   checked.data.title   ?? undefined,
      year:    checked.data.year,
      source:  checked.data.source  ?? undefined,
      url:     checked.data.url,
      doi:     checked.data.doi     ?? undefined,
      note:    checked.data.note    ?? undefined,
    },
  });

  return NextResponse.json(entry);
}

// DELETE /api/bibliography/[id] — hard delete (no soft-delete column on this table)
export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const numId = positiveId(id);
  if (numId === null) return badRequest("Invalid id");
  const { userId } = await getSessionUser();

  const existing = await db.bibliography.findUnique({ where: { id: numId }, select: { fileId: true } });
  if (!existing) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const canEdit = await checkPermission(existing.fileId, userId, "edit");
  if (!canEdit) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  await db.bibliography.delete({ where: { id: numId } });
  return NextResponse.json({ deleted: true });
}
