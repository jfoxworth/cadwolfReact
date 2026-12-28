import { NextRequest, NextResponse } from "next/server";
import { db } from "@/utils/db";
import { getSessionUser } from "@/utils/getSessionUser";
import { checkPermission } from "@/utils/checkPermission";
import { PERMISSION_LEVELS, PERMISSION_MODES, badRequest, positiveId, readJson } from "@/utils/inputChecks";

// GET /api/file/[id]/permissions — return perm modes + explicit grants with user/team names
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const { userId } = await getSessionUser();
  const fileId = positiveId(id);
  if (fileId === null) return badRequest("Invalid id");

  const canAdmin = await checkPermission(fileId, userId, "admin");
  if (!canAdmin) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const file = await db.file.findUnique({ where: { id: fileId }, select: { itemData: true } });
  let itemData: Record<string, unknown> = {};
  try { itemData = JSON.parse(file?.itemData ?? "{}"); } catch { /* ignore */ }

  const grants = await db.filePermission.findMany({ where: { fileId } });

  // Attach names to grants
  const userIds = grants.filter((g) => g.subjectType === "user").map((g) => g.subjectId);
  const teamIds = grants.filter((g) => g.subjectType === "team").map((g) => g.subjectId);

  const [users, teams] = await Promise.all([
    userIds.length ? db.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true, email: true } }) : [],
    teamIds.length ? db.team.findMany({ where: { id: { in: teamIds } }, select: { id: true, name: true } }) : [],
  ]);

  const userMap = Object.fromEntries(users.map((u) => [u.id, u]));
  const teamMap = Object.fromEntries(teams.map((t) => [t.id, t]));

  return NextResponse.json({
    viewPerm: (itemData.viewPerm as string) ?? "inherit",
    commentPerm: (itemData.commentPerm as string) ?? "inherit",
    editPerm: (itemData.editPerm as string) ?? "inherit",
    adminPerm: (itemData.adminPerm as string) ?? "inherit",
    grants: grants.map((g) => ({
      id: g.id,
      subjectId: g.subjectId,
      subjectType: g.subjectType,
      level: g.level,
      name: g.subjectType === "user"
        ? userMap[g.subjectId]?.name ?? userMap[g.subjectId]?.email ?? String(g.subjectId)
        : teamMap[g.subjectId]?.name ?? String(g.subjectId),
    })),
  });
}

// PUT /api/file/[id]/permissions — update modes and/or grants
export async function PUT(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const { userId } = await getSessionUser();
  const fileId = positiveId(id);
  if (fileId === null) return badRequest("Invalid id");

  const canAdmin = await checkPermission(fileId, userId, "admin");
  if (!canAdmin) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const body = await readJson(req) as {
    viewPerm?: string;
    commentPerm?: string;
    editPerm?: string;
    adminPerm?: string;
    grants?: { subjectId: number; subjectType: string; level: string }[];
    revokes?: { subjectId: number; subjectType: string }[];
    grantByEmail?: { email: string; level: string };
  };

  for (const mode of [body.viewPerm, body.commentPerm, body.editPerm, body.adminPerm]) {
    if (mode !== undefined && !PERMISSION_MODES.has(mode)) return badRequest("Unknown permission mode");
  }
  const everyGrant = [...(body.grants ?? []), ...(body.grantByEmail ? [body.grantByEmail] : [])];
  if (everyGrant.some((g) => !PERMISSION_LEVELS.has(g.level))) return badRequest("Unknown permission level");
  for (const g of body.grants ?? []) {
    if ((g.subjectType !== "user" && g.subjectType !== "team") || positiveId(g.subjectId) === null) return badRequest("Invalid person or team");
    const exists = g.subjectType === "user"
      ? await db.user.findUnique({ where: { id: g.subjectId }, select: { id: true } })
      : await db.team.findUnique({ where: { id: g.subjectId }, select: { id: true } });
    if (!exists) return badRequest("That person or team does not exist");
  }

  // Update perm modes in itemData
  const file = await db.file.findUnique({ where: { id: fileId }, select: { itemData: true } });
  let itemData: Record<string, unknown> = {};
  try { itemData = JSON.parse(file?.itemData ?? "{}"); } catch { /* ignore */ }

  if (body.viewPerm !== undefined) itemData.viewPerm = body.viewPerm;
  if (body.commentPerm !== undefined) itemData.commentPerm = body.commentPerm;
  if (body.editPerm !== undefined) itemData.editPerm = body.editPerm;
  if (body.adminPerm !== undefined) itemData.adminPerm = body.adminPerm;

  const ops: Promise<unknown>[] = [
    db.file.update({ where: { id: fileId }, data: { itemData: JSON.stringify(itemData) } }),
  ];

  // Add new grants (delete existing for same subject, then create)
  for (const g of body.grants ?? []) {
    ops.push(
      db.filePermission.deleteMany({
        where: { fileId, subjectId: g.subjectId, subjectType: g.subjectType },
      }).then(() =>
        db.filePermission.create({
          data: { fileId, subjectId: g.subjectId, subjectType: g.subjectType, level: g.level },
        })
      )
    );
  }

  // Grant by email — look up user then add grant
  if (body.grantByEmail) {
    const { email, level } = body.grantByEmail;
    const target = await db.user.findUnique({ where: { email }, select: { id: true } });
    if (!target) return NextResponse.json({ error: "User not found" }, { status: 404 });
    await db.filePermission.deleteMany({ where: { fileId, subjectId: target.id, subjectType: "user" } });
    await db.filePermission.create({ data: { fileId, subjectId: target.id, subjectType: "user", level } });
    return NextResponse.json({ ok: true });
  }

  // Revoke grants
  for (const r of body.revokes ?? []) {
    ops.push(
      db.filePermission.deleteMany({
        where: { fileId, subjectId: r.subjectId, subjectType: r.subjectType },
      })
    );
  }

  await Promise.all(ops);
  return NextResponse.json({ ok: true });
}
