import { NextRequest, NextResponse } from "next/server";
import { db } from "@/utils/db";
import { getSessionUser } from "@/utils/getSessionUser";
import { checkPermission } from "@/utils/checkPermission";
import { filterViewable } from "@/utils/filterViewable";
import { badRequest, positiveId } from "@/utils/inputChecks";

export interface BrowseItem {
  id:         number;
  name:       string;
  fileTypeId: string;
  slug:       string | null;
  parentId:   number | null;
}

// GET /api/file-browse?parentId=null|<id>
// No parentId → user's root workspaces
// With parentId → folders + datasets inside that container
export async function GET(req: NextRequest) {
  const raw = req.nextUrl.searchParams.get("parentId");
  const parentId = raw === null || raw === "null" ? null : positiveId(raw);
  if (raw !== null && raw !== "null" && parentId === null) return badRequest("Invalid parentId");

  const { userId } = await getSessionUser();

  // Inside a container: only for someone who may view it, and only the items they may view.
  if (parentId !== null && !(await checkPermission(parentId, userId, "view"))) return NextResponse.json([]);

  const files = await db.file.findMany({
    where: {
      parentId,
      deletedAt: null,
      fileTypeId: { in: parentId === null ? ["Workspace"] : ["Folder", "Document", "Dataset"] },
      ...(parentId === null ? { userId } : {}),
    },
    orderBy: [{ fileTypeId: "asc" }, { name: "asc" }],
    select: { id: true, name: true, fileTypeId: true, slug: true, parentId: true },
  });

  const shown = parentId === null ? files : await filterViewable(files, userId);
  return NextResponse.json(shown as BrowseItem[]);
}
