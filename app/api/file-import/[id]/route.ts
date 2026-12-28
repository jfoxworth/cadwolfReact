import { NextRequest, NextResponse } from "next/server";
import { db } from "@/utils/db";
import { getSessionUser } from "@/utils/getSessionUser";
import { checkPermission } from "@/utils/checkPermission";
import { badRequest, positiveId, readJson } from "@/utils/inputChecks";

// PUT /api/file-import/[id] — update localAlias, value, units, needsUpdate
export async function PUT(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const { userId } = await getSessionUser();
  const importId = positiveId(id);
  if (importId === null) return badRequest("Invalid id");

  const existing = await db.fileImport.findUnique({ where: { id: importId }, select: { fileId: true } });
  if (!existing) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const canEdit = await checkPermission(existing.fileId, userId, "edit");
  if (!canEdit) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const body = await readJson(req);

  const entry = await db.fileImport.update({
    where: { id: importId },
    data: {
      ...(body.localAlias  !== undefined && { localAlias:  body.localAlias }),
      ...(body.value       !== undefined && { value:       body.value }),
      ...(body.units       !== undefined && { units:       body.units }),
      ...(body.needsUpdate !== undefined && { needsUpdate: body.needsUpdate }),
    },
  });

  return NextResponse.json(entry);
}

// DELETE /api/file-import/[id]
export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const { userId } = await getSessionUser();
  const importId = positiveId(id);
  if (importId === null) return badRequest("Invalid id");

  const existing = await db.fileImport.findUnique({ where: { id: importId }, select: { fileId: true } });
  if (!existing) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const canEdit = await checkPermission(existing.fileId, userId, "edit");
  if (!canEdit) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  await db.fileImport.delete({ where: { id: importId } });
  return NextResponse.json({ deleted: true });
}
