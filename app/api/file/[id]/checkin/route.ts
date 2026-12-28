import { NextRequest, NextResponse } from "next/server";
import { db } from "@/utils/db";
import { getSessionUser } from "@/utils/getSessionUser";
import { checkPermission } from "@/utils/checkPermission";
import { badRequest, positiveId } from "@/utils/inputChecks";

// POST /api/file/[id]/checkin — release the edit lock (does not create a version)
export async function POST(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const { userId } = await getSessionUser();
  const fileId = positiveId(id);
  if (fileId === null) return badRequest("Invalid id");

  const file = await db.file.findUnique({
    where: { id: fileId },
    select: { id: true, lockedBy: true },
  });
  if (!file) return NextResponse.json({ error: "Not found" }, { status: 404 });

  // Must be the lock holder or an admin
  if (file.lockedBy !== userId) {
    const isAdmin = await checkPermission(fileId, userId, "admin");
    if (!isAdmin) return NextResponse.json({ error: "You do not hold the checkout for this file" }, { status: 403 });
  }

  // Check In only releases the edit lock. Making a new version is a separate action (Properties > Versions).
  await db.file.update({ where: { id: fileId }, data: { lockedBy: null, lockedAt: null } });

  // Flag all files that import from this one as needing an update.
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
    await Promise.all([
      db.fileImport.updateMany({ where: { sourceFileId: fileId, fileId: { in: dependentFileIds } }, data: { needsUpdate: true } }),
      db.file.updateMany({ where: { id: { in: dependentFileIds } }, data: { needsUpdate: true } }),
    ]);
  }

  return NextResponse.json({ ok: true });
}
