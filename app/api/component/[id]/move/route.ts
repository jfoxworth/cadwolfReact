import { NextRequest, NextResponse } from "next/server";
import { db } from "@/utils/db";
import { getSessionUser } from "@/utils/getSessionUser";
import { checkPermission } from "@/utils/checkPermission";
import { badRequest, positiveId, readJson } from "@/utils/inputChecks";

// POST /api/component/[id]/move — move a block up or down
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const { userId } = await getSessionUser();
  const { direction } = await readJson(req); // "up" | "down"
  const numId = positiveId(id);
  if (numId === null) return badRequest("Invalid id");
  if (direction !== "up" && direction !== "down") return badRequest("direction must be 'up' or 'down'");

  const component = await db.component.findUnique({ where: { id: numId } });
  if (!component) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const canEdit = await checkPermission(component.fileId, userId, "edit");
  if (!canEdit) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const swapOrder = direction === "up" ? component.order - 1 : component.order + 1;

  const sibling = await db.component.findFirst({
    where: { fileId: component.fileId, inEdit: 1, deletedAt: null, order: swapOrder },
  });

  if (!sibling) {
    return NextResponse.json({ error: "Cannot move" }, { status: 400 });
  }

  await db.$transaction([
    db.component.update({ where: { id: numId }, data: { order: swapOrder } }),
    db.component.update({ where: { id: sibling.id }, data: { order: component.order } }),
  ]);

  return NextResponse.json({ moved: true });
}
