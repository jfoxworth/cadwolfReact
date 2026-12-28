import { NextRequest, NextResponse } from "next/server";
import { getSessionUserOrNull } from "@/utils/getSessionUser";
import { checkPermission } from "@/utils/checkPermission";
import { getSeries } from "@/utils/documentVersions";
import { badRequest, positiveId } from "@/utils/inputChecks";

// GET /api/file/[id]/series — every version of the document this file belongs to (as the live document or as
// a stored version), newest first, with the current one marked. Same permission as viewing the document.
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const session = await getSessionUserOrNull();
  const fileId = positiveId(id);
  if (fileId === null) return badRequest("Invalid id");
  if (!Number.isInteger(fileId)) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const canView = await checkPermission(fileId, session?.userId ?? 0, "view");
  if (!canView) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const series = await getSeries(fileId);
  if (!series) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json(series);
}
