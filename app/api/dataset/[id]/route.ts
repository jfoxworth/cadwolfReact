import { NextRequest, NextResponse } from "next/server";
import { db } from "@/utils/db";
import { getSessionUser } from "@/utils/getSessionUser";
import { badRequest, positiveId, readJson, validFileName } from "@/utils/inputChecks";

// PUT /api/dataset/[id] — update name or description
export async function PUT(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const { userId } = await getSessionUser();
  const datasetId = positiveId(id);
  if (datasetId === null) return badRequest("Invalid id");

  const existing = await db.dataset.findUnique({ where: { id: datasetId }, select: { userId: true } });
  if (!existing) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (existing.userId !== userId) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const body = await readJson(req);
  const { name, description } = body;
  if (name !== undefined && validFileName(name) === null) return badRequest("A dataset needs a name of 1 to 200 characters");
  if (description !== undefined && typeof description !== "string") return badRequest("Invalid description");

  const dataset = await db.dataset.update({
    where: { id: datasetId },
    data: {
      ...(name !== undefined && { name: validFileName(name)! }),
      ...(description !== undefined && { description }),
    },
  });

  return NextResponse.json({ id: dataset.id, name: dataset.name });
}

// DELETE /api/dataset/[id] — soft delete
export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const { userId } = await getSessionUser();
  const datasetId = positiveId(id);
  if (datasetId === null) return badRequest("Invalid id");

  const existing = await db.dataset.findUnique({ where: { id: datasetId }, select: { userId: true } });
  if (!existing) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (existing.userId !== userId) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  await db.dataset.update({
    where: { id: datasetId },
    data: { deletedAt: new Date() },
  });

  return NextResponse.json({ deleted: true });
}
