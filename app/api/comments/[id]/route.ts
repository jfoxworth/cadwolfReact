import { NextRequest, NextResponse } from "next/server";
import { db } from "@/utils/db";
import { getSessionUser } from "@/utils/getSessionUser";
import { canComment, checkPermission } from "@/utils/checkPermission";
import { cleanBody } from "@/utils/documentComments";
import { positiveId, readJson } from "@/utils/inputChecks";

async function load(idParam: string) {
  const id = positiveId(idParam);
  if (id === null) return null;
  const c = await db.documentComment.findUnique({ where: { id } });
  return c && !c.deletedAt ? c : null;
}

// PATCH /api/comments/[id] — Body: { body } (only the author) or { resolved: boolean } (needs edit permission;
// only on the first comment of a thread).
export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const { userId } = await getSessionUser();
  const comment = await load(id);
  if (!comment) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (!(await canComment(comment.fileId, userId))) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const input = await readJson(req).catch(() => ({})) as { body?: unknown; resolved?: unknown };

  if (input.body !== undefined) {
    if (comment.authorId !== userId) return NextResponse.json({ error: "Only the author can edit a comment." }, { status: 403 });
    const body = cleanBody(input.body);
    if (!body) return NextResponse.json({ error: "A comment must have text and be under 5000 characters." }, { status: 400 });
    await db.documentComment.update({ where: { id: comment.id }, data: { body, editedAt: new Date() } });
  }

  if (typeof input.resolved === "boolean") {
    if (comment.parentId !== null) return NextResponse.json({ error: "Resolve the first comment of the thread." }, { status: 400 });
    if (!(await checkPermission(comment.fileId, userId, "edit"))) {
      return NextResponse.json({ error: "Only editors can resolve comments." }, { status: 403 });
    }
    await db.documentComment.update({
      where: { id: comment.id },
      data: input.resolved ? { resolvedAt: new Date(), resolvedBy: userId } : { resolvedAt: null, resolvedBy: null },
    });
  }

  return NextResponse.json({ ok: true });
}

// DELETE /api/comments/[id] — the author, or anyone with edit permission on the document. Deleting the first
// comment of a thread deletes its replies too.
export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const { userId } = await getSessionUser();
  const comment = await load(id);
  if (!comment) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const allowed = comment.authorId === userId || (await checkPermission(comment.fileId, userId, "edit"));
  if (!allowed) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const now = new Date();
  await db.documentComment.updateMany({
    where: { OR: [{ id: comment.id }, { parentId: comment.id }], deletedAt: null },
    data: { deletedAt: now },
  });
  return NextResponse.json({ ok: true });
}
