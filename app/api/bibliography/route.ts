import { NextRequest, NextResponse } from "next/server";
import { db } from "@/utils/db";
import { getSessionUser } from "@/utils/getSessionUser";
import { checkPermission } from "@/utils/checkPermission";
import { badRequest, positiveId, readJson } from "@/utils/inputChecks";
import { checkReference, MAX_REFERENCES_PER_DOCUMENT } from "@/utils/bibliographyChecks";

// GET /api/bibliography?fileId=123 — fetch all entries for a document
export async function GET(req: NextRequest) {
  const { userId } = await getSessionUser();
  const fileId = Number(req.nextUrl.searchParams.get("fileId"));
  if (!fileId) return NextResponse.json({ error: "fileId required" }, { status: 400 });

  const canView = await checkPermission(fileId, userId, "view");
  if (!canView) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const entries = await db.bibliography.findMany({
    where:   { fileId },
    orderBy: { order: "asc" },
  });

  return NextResponse.json(entries);
}

// POST /api/bibliography — create a new entry
export async function POST(req: NextRequest) {
  const { userId } = await getSessionUser();
  const body = await readJson(req);
  const fileId = positiveId(body.fileId);
  if (fileId === null) return badRequest("Invalid file id");

  const canEdit = await checkPermission(fileId, userId, "edit");
  if (!canEdit) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const checked = checkReference(body);
  if (!checked.ok) return badRequest(checked.error);

  const count = await db.bibliography.count({ where: { fileId } });
  if (count >= MAX_REFERENCES_PER_DOCUMENT) return badRequest(`A document can hold at most ${MAX_REFERENCES_PER_DOCUMENT} references`);

  const entry = await db.bibliography.create({
    data: {
      fileId,
      authors: checked.data.authors ?? "",
      title:   checked.data.title   ?? "",
      year:    checked.data.year    ?? null,
      source:  checked.data.source  ?? null,
      url:     checked.data.url     ?? null,
      doi:     checked.data.doi     ?? null,
      note:    checked.data.note    ?? null,
      order:   count,
    },
  });

  return NextResponse.json(entry, { status: 201 });
}
