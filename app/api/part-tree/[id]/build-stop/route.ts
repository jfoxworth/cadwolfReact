import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/utils/getSessionUser";
import { checkPermission } from "@/utils/checkPermission";
import { badRequest, positiveId } from "@/utils/inputChecks";
import { requestStop } from "@/utils/buildState";
import { db } from "@/utils/db";

// POST /api/part-tree/[id]/build-stop — asks the background build on this part tree to stop. It stops at its next look
// (a few seconds), keeps what it built and is charged for what it used. A build tied to a tab is not touched by this:
// closing that tab stops it. Needs edit permission on the tree.
export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { userId } = await getSessionUser();
  const partTreeId = positiveId(id);
  if (partTreeId === null) return badRequest("Invalid id");

  const tree = await db.file.findUnique({ where: { id: partTreeId }, select: { fileTypeId: true, deletedAt: true } });
  if (!tree || tree.deletedAt || !["PartTree", "Part Tree"].includes(tree.fileTypeId)) {
    return NextResponse.json({ error: "Part tree not found" }, { status: 404 });
  }
  if (!(await checkPermission(partTreeId, userId, "edit"))) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  return NextResponse.json({ stopping: await requestStop(partTreeId) });
}
