import { NextRequest, NextResponse } from "next/server";
import { db } from "@/utils/db";
import { getSessionUser } from "@/utils/getSessionUser";
import { checkPermission } from "@/utils/checkPermission";
import { badRequest, positiveId } from "@/utils/inputChecks";

// GET /api/file/[id]/versions/[version] — get snapshot data for a specific version
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string; version: string }> },
) {
  const { id, version } = await params;
  const { userId } = await getSessionUser();
  const fileId = positiveId(id);
  if (fileId === null) return badRequest("Invalid id");
  const versionNum = positiveId(version);
  if (versionNum === null) return badRequest("Invalid id");

  const canView = await checkPermission(fileId, userId, "view");
  if (!canView) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const record = await db.fileVersion.findFirst({
    where: { fileId, version: versionNum, partTreeId: null },
    select: { snapshotData: true },
  });
  if (!record) return NextResponse.json({ error: "Version not found" }, { status: 404 });

  let blocks: unknown[] = [];
  try { blocks = JSON.parse(record.snapshotData); } catch { /* ignore */ }

  return NextResponse.json({ version: versionNum, blocks });
}
