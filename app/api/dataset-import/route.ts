import { NextRequest, NextResponse } from "next/server";
import { db } from "@/utils/db";
import { getSessionUser } from "@/utils/getSessionUser";
import { checkPermission } from "@/utils/checkPermission";
import { badRequest, positiveId, readJson } from "@/utils/inputChecks";
import { importFieldsProblem } from "@/utils/datasetImportChecks";

// GET /api/dataset-import?fileId=123
export async function GET(req: NextRequest) {
  const { userId } = await getSessionUser();
  const fileId = Number(req.nextUrl.searchParams.get("fileId"));
  if (!fileId) return NextResponse.json({ error: "fileId required" }, { status: 400 });

  const canView = await checkPermission(fileId, userId, "view");
  if (!canView) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const imports = await db.datasetImport.findMany({
    where:   { fileId },
    orderBy: { order: "asc" },
  });

  return NextResponse.json(imports);
}

// POST /api/dataset-import — create a new dataset import
export async function POST(req: NextRequest) {
  const { userId } = await getSessionUser();
  const body = await readJson(req);
  const { datasetName, localAlias, cachedValues, datapointCount, matrixSize } = body;
  const fileId = positiveId(body.fileId);
  const datasetId = positiveId(body.datasetId);
  if (fileId === null) return badRequest("Invalid file id");
  if (datasetId === null) return badRequest("Invalid dataset id");

  const canEdit = await checkPermission(fileId, userId, "edit");
  if (!canEdit) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const problem = importFieldsProblem(body);
  if (problem) return badRequest(problem);

  // The dataset must exist, not be deleted, and be one the person may view.
  const dataset = await db.file.findFirst({ where: { id: datasetId, fileTypeId: "Dataset", deletedAt: null }, select: { id: true } });
  if (!dataset || !(await checkPermission(dataset.id, userId, "view"))) return NextResponse.json({ error: "Dataset not found" }, { status: 404 });

  const count = await db.datasetImport.count({ where: { fileId } });

  const entry = await db.datasetImport.create({
    data: {
      fileId,
      datasetId,
      datasetName:    datasetName    ?? "",
      localAlias:     localAlias     ?? datasetName ?? "",
      cachedValues:   cachedValues   ?? null,
      datapointCount: datapointCount ?? 0,
      matrixSize:     matrixSize     ?? null,
      needsUpdate:    false,
      order:          count,
    },
  });

  return NextResponse.json(entry, { status: 201 });
}
