import { NextRequest, NextResponse } from "next/server";
import { db } from "@/utils/db";
import { componentToBlock } from "@/utils/transformers";
import { getSessionUser } from "@/utils/getSessionUser";
import { checkPermission } from "@/utils/checkPermission";
import { embedComponent, deleteComponentEmbeddings } from "@/utils/embedComponent";
import { deriveIsRequirement } from "@/utils/requirementFlag";
import { textBlockTooLong, trimLargeResults } from "@/utils/blockLimits";
import { badRequest, positiveId, readJson } from "@/utils/inputChecks";
import { checkedOutByOther } from "@/utils/checkoutLock";

// PUT /api/component/[id] — save block content/definition
export async function PUT(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const { userId } = await getSessionUser();
  const numId = positiveId(id);
  if (numId === null) return badRequest("Invalid id");

  const existing = await db.component.findUnique({ where: { id: numId }, select: { fileId: true, componentTypeId: true } });
  if (!existing) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const canEdit = await checkPermission(existing.fileId, userId, "edit");
  if (!canEdit) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const locked = await checkedOutByOther(existing.fileId, userId);
  if (locked) return locked;

  const body = await readJson(req);
  const { content, name, order } = body;
  if (content !== undefined && typeof content !== "string") return badRequest("Block content must be text");
  if (order !== undefined && !Number.isInteger(order)) return badRequest("Invalid order");
  const tooLong = content !== undefined ? textBlockTooLong(existing.componentTypeId, content) : null;
  if (tooLong) return badRequest(tooLong);
  if (name !== undefined && name !== null && (typeof name !== "string" || name.length > 200)) return badRequest("Invalid name");

  const component = await db.component.update({
    where: { id: numId },
    data: {
      ...(content !== undefined && { content: trimLargeResults(content), isRequirement: deriveIsRequirement(existing.componentTypeId, content) }),
      ...(name !== undefined && { name }),
      ...(order !== undefined && { order }),
    },
  });

  // Fire-and-forget, same as the create path — see that route's comment.
  if (content !== undefined) {
    embedComponent(db, component).catch((err) => {
      console.error(`embedComponent failed for component ${component.id}:`, err);
    });
  }

  return NextResponse.json(componentToBlock(component));
}

// DELETE /api/component/[id] — soft delete and compact order
export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const { userId } = await getSessionUser();
  const numId = positiveId(id);
  if (numId === null) return badRequest("Invalid id");

  const component = await db.component.findUnique({ where: { id: numId } });
  if (!component) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const canEdit = await checkPermission(component.fileId, userId, "edit");
  if (!canEdit) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const locked = await checkedOutByOther(component.fileId, userId);
  if (locked) return locked;

  await db.component.update({
    where: { id: numId },
    data: { deletedAt: new Date() },
  });

  deleteComponentEmbeddings(db, numId).catch((err) => {
    console.error(`deleteComponentEmbeddings failed for component ${numId}:`, err);
  });

  return NextResponse.json({ deleted: true });
}
