import { NextRequest, NextResponse } from "next/server";
import { db } from "@/utils/db";
import { getSessionUser } from "@/utils/getSessionUser";
import { canComment } from "@/utils/checkPermission";
import { cleanBody, listComments, MAX_COMMENTS_PER_USER_PER_FILE } from "@/utils/documentComments";
import { badRequest, positiveId, readJson } from "@/utils/inputChecks";

// GET /api/file/[id]/comments — every comment on this document (or version). Needs the comment level or edit.
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const { userId } = await getSessionUser();
  const fileId = positiveId(id);
  if (fileId === null) return badRequest("Invalid id");
  if (!Number.isInteger(fileId)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (!(await canComment(fileId, userId))) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  return NextResponse.json(await listComments(fileId));
}

// POST /api/file/[id]/comments — add a comment. Body: { body, componentId?, parentId? }
// A comment with no componentId is on the whole document. A reply (parentId) goes on the same block as the
// comment it answers.
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const { userId } = await getSessionUser();
  const fileId = positiveId(id);
  if (fileId === null) return badRequest("Invalid id");
  if (!Number.isInteger(fileId)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (!(await canComment(fileId, userId))) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const file = await db.file.findUnique({ where: { id: fileId }, select: { fileTypeId: true, deletedAt: true } });
  if (!file || file.deletedAt || (file.fileTypeId !== "Document" && file.fileTypeId !== "DocumentVersion")) {
    return NextResponse.json({ error: "Comments are only for documents" }, { status: 400 });
  }

  const input = await readJson(req).catch(() => ({})) as { body?: unknown; componentId?: unknown; parentId?: unknown };
  const body = cleanBody(input.body);
  if (!body) return NextResponse.json({ error: "A comment must have text and be under 5000 characters." }, { status: 400 });

  let componentId: number | null = null;
  let parentId: number | null = null;

  if (input.parentId !== undefined && input.parentId !== null) {
    const parent = await db.documentComment.findUnique({ where: { id: Number(input.parentId) } });
    if (!parent || parent.fileId !== fileId || parent.deletedAt || parent.parentId !== null) {
      return NextResponse.json({ error: "That comment cannot be replied to." }, { status: 400 });
    }
    parentId = parent.id;
    componentId = parent.componentId;
  } else if (input.componentId !== undefined && input.componentId !== null) {
    const block = await db.component.findUnique({ where: { id: Number(input.componentId) }, select: { fileId: true, deletedAt: true } });
    if (!block || block.fileId !== fileId || block.deletedAt) {
      return NextResponse.json({ error: "That block is not in this document." }, { status: 400 });
    }
    componentId = Number(input.componentId);
  }

  const mine = await db.documentComment.count({ where: { fileId, authorId: userId, deletedAt: null } });
  if (mine >= MAX_COMMENTS_PER_USER_PER_FILE) {
    return NextResponse.json({ error: "You have reached the comment limit for this document." }, { status: 429 });
  }

  const made = await db.documentComment.create({ data: { fileId, componentId, parentId, authorId: userId, body } });
  const all = await listComments(fileId);
  return NextResponse.json(all.find((c) => c.id === made.id), { status: 201 });
}
