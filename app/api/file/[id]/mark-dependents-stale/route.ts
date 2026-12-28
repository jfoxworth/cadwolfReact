import { NextRequest, NextResponse } from "next/server";
import { db } from "@/utils/db";
import { getSessionUser } from "@/utils/getSessionUser";
import { checkPermission } from "@/utils/checkPermission";
import { badRequest, positiveId } from "@/utils/inputChecks";

// POST /api/file/[id]/mark-dependents-stale
// Called after a document save to flag all files that import from this one as needing an update.
export async function POST(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const { userId } = await getSessionUser();
  const fileId = positiveId(id);
  if (fileId === null) return badRequest("Invalid id");

  const canEdit = await checkPermission(fileId, userId, "edit");
  if (!canEdit) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  // Find all files that import from this one — new system (file_imports) and
  // old system (component content JSON with inputFile pointing to this file).
  const like1 = `%"inputFile":${fileId}%`;
  const like2 = `%"inputFile":"${fileId}"%`;
  const rows = await db.$queryRaw<Array<{ file_id: number }>>`
    SELECT DISTINCT file_id FROM file_imports WHERE source_file_id = ${fileId}
    UNION
    SELECT DISTINCT file_id FROM components
    WHERE deleted_at IS NULL AND file_id != ${fileId}
      AND (content LIKE ${like1} OR content LIKE ${like2})
  `;

  const candidateIds = rows.map((r) => Number(r.file_id));
  // Locked versions keep the values they had; only live documents are flagged.
  const versionRows = candidateIds.length
    ? await db.file.findMany({ where: { id: { in: candidateIds }, fileTypeId: "DocumentVersion" }, select: { id: true } })
    : [];
  const versionIds = new Set(versionRows.map((v) => v.id));
  const dependentFileIds = candidateIds.filter((x) => !versionIds.has(x));

  if (dependentFileIds.length > 0) {
    await db.file.updateMany({ where: { id: { in: dependentFileIds } }, data: { needsUpdate: true } });
  }

  return NextResponse.json({ markedStale: dependentFileIds.length });
}
