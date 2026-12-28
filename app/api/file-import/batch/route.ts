import { NextRequest, NextResponse } from "next/server";
import { db } from "@/utils/db";
import { getSessionUserOrNull } from "@/utils/getSessionUser";
import { viewableFileIds } from "@/utils/viewableIds";
import { readJson } from "@/utils/inputChecks";

// POST /api/file-import/batch
// Body: { fileIds: number[] }
// Returns every FileImport row whose fileId is in the given set, in one query — lets a page
// with many items (e.g. a whole part tree) render the import graph without an N+1 fetch.
// Only files the caller may view are included (public files work signed out).
export async function POST(req: NextRequest) {
  const session = await getSessionUserOrNull();
  const body = await readJson(req) as { fileIds: number[] };
  const ids = await viewableFileIds(body.fileIds, session?.userId ?? null);
  if (ids.length === 0) return NextResponse.json([]);

  const imports = await db.fileImport.findMany({
    where: { fileId: { in: ids } },
    orderBy: { order: "asc" },
  });

  return NextResponse.json(imports);
}
