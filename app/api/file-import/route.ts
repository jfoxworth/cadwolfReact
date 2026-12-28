import { NextRequest, NextResponse } from "next/server";
import { db } from "@/utils/db";
import { getSessionUser } from "@/utils/getSessionUser";
import { checkPermission } from "@/utils/checkPermission";
import { badRequest, positiveId, readJson } from "@/utils/inputChecks";

// GET /api/file-import?fileId=123
// Returns imports enriched with the source file's slug for building links.
export async function GET(req: NextRequest) {
  const { userId } = await getSessionUser();
  const fileId = Number(req.nextUrl.searchParams.get("fileId"));
  if (!fileId) return NextResponse.json({ error: "fileId required" }, { status: 400 });

  const canView = await checkPermission(fileId, userId, "view");
  if (!canView) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const imports = await db.fileImport.findMany({
    where:   { fileId },
    orderBy: { order: "asc" },
  });

  // Look up slugs for all source files in one query
  const sourceIds = [...new Set(imports.map((i) => i.sourceFileId))];
  const sourceFiles = sourceIds.length
    ? await db.file.findMany({
        where:  { id: { in: sourceIds } },
        select: { id: true, slug: true },
      })
    : [];
  // A source the person may not view gives no slug (it would only lead to a refused page).
  const viewable = new Set<number>();
  for (const f of sourceFiles) if (await checkPermission(f.id, userId, "view")) viewable.add(f.id);
  const slugMap = new Map(sourceFiles.filter((f) => viewable.has(f.id)).map((f) => [f.id, f.slug]));

  const enriched = imports.map((imp) => ({
    ...imp,
    sourceFileSlug: slugMap.get(imp.sourceFileId) ?? null,
  }));

  return NextResponse.json(enriched);
}

// POST /api/file-import — create a new import
export async function POST(req: NextRequest) {
  const { userId } = await getSessionUser();
  const body = await readJson(req);
  const { sourceFileName, sourceVariableName, localAlias, value, units } = body;
  const fileId = positiveId(String(body.fileId));
  const sourceFileId = positiveId(String(body.sourceFileId));
  if (fileId === null || sourceFileId === null) return badRequest("Invalid id");
  if (typeof sourceVariableName !== "string" || !sourceVariableName.trim()) return badRequest("An imported variable needs a name");

  const canEdit = await checkPermission(fileId, userId, "edit");
  if (!canEdit) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  // The source must be a document the person may view: otherwise its name and link would be handed out.
  if (!(await checkPermission(sourceFileId, userId, "view"))) {
    return NextResponse.json({ error: "You cannot import from a document you cannot view." }, { status: 403 });
  }

  // No circles: a document cannot import from itself, or from one that already uses values from it
  // (directly or through other documents).
  if (sourceFileId === fileId) return NextResponse.json({ error: "A document cannot import from itself." }, { status: 409 });
  const seen = new Set<number>([sourceFileId]);
  let frontier = [sourceFileId];
  while (frontier.length > 0) {
    const next = await db.fileImport.findMany({ where: { fileId: { in: frontier } }, select: { sourceFileId: true } });
    const ids = [...new Set(next.map((n) => n.sourceFileId))].filter((x) => !seen.has(x));
    if (ids.includes(fileId)) {
      return NextResponse.json({ error: "That would make a circular import: the document you picked already uses values from this one (directly or through other documents)." }, { status: 409 });
    }
    ids.forEach((x) => seen.add(x));
    frontier = ids;
  }

  const count = await db.fileImport.count({ where: { fileId } });

  const entry = await db.fileImport.create({
    data: {
      fileId,
      sourceFileId,
      sourceFileName: sourceFileName ?? "",
      sourceVariableName,
      localAlias:     localAlias ?? sourceVariableName,
      value:          value  ?? null,
      units:          units  ?? null,
      needsUpdate:    false,
      order:          count,
    },
  });

  // Look up slug for the newly created import's source file
  const sourceFile = await db.file.findUnique({
    where:  { id: sourceFileId },
    select: { slug: true },
  });

  return NextResponse.json(
    { ...entry, sourceFileSlug: sourceFile?.slug ?? null },
    { status: 201 },
  );
}
