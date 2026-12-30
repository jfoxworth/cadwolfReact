import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/utils/getSessionUser";
import { checkPermission } from "@/utils/checkPermission";
import { badRequest, positiveId } from "@/utils/inputChecks";
import { getBuildStatus } from "@/utils/buildState";
import { db } from "@/utils/db";

// GET /api/part-tree/[id]/build-status — where the AI build is for every system and part of this
// part tree (the status lights), and the latest run. Anyone who can view the tree may read it.
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { userId } = await getSessionUser();
  const partTreeId = positiveId(id);
  if (partTreeId === null) return badRequest("Invalid id");

  const tree = await db.file.findUnique({ where: { id: partTreeId }, select: { fileTypeId: true, deletedAt: true } });
  if (!tree || tree.deletedAt || !["PartTree", "Part Tree"].includes(tree.fileTypeId)) {
    return NextResponse.json({ error: "Part tree not found" }, { status: 404 });
  }
  if (!(await checkPermission(partTreeId, userId, "view"))) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  return NextResponse.json(await getBuildStatus(partTreeId));
}
