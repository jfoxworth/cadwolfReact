import { NextRequest, NextResponse } from "next/server";
import { db } from "@/utils/db";
import { getSessionUser } from "@/utils/getSessionUser";
import { syncTeamSeats } from "@/utils/teamSeats";
import { badRequest, positiveId, readJson } from "@/utils/inputChecks";

// DELETE /api/teams/[id]/members/[userId] — remove a member
export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string; userId: string }> },
) {
  const { id, userId: targetUserIdStr } = await params;
  const { userId } = await getSessionUser();
  const targetUserId = positiveId(targetUserIdStr);
  if (targetUserId === null) return badRequest("Invalid id");

  const team = await db.team.findUnique({ where: { id: Number(id) }, select: { ownerId: true } });
  if (!team) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (!Number.isSafeInteger(targetUserId)) return NextResponse.json({ error: "Invalid id" }, { status: 400 });

  const isAdmin = team.ownerId === userId || !!(await db.teamMember.findFirst({
    where: { teamId: Number(id), userId, role: "admin" },
  }));
  // Users can also remove themselves
  if (!isAdmin && userId !== targetUserId) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  // The owner is always a member of their own team; nobody, the owner included, can remove them.
  if (targetUserId === team.ownerId) {
    return NextResponse.json({ error: "The team owner cannot be removed" }, { status: 403 });
  }

  const removed = await db.teamMember.deleteMany({ where: { teamId: Number(id), userId: targetUserId } });
  if (removed.count === 0) return NextResponse.json({ error: "Not a member of this team" }, { status: 404 });

  // The owner pays per member: lower the team's Stripe seats to match. A Stripe failure must not
  // undo the removal; the next add or remove recounts and fixes it.
  try {
    await syncTeamSeats(Number(id));
  } catch (err) {
    console.error(`[teams] could not update Stripe seats for team ${id}:`, err);
  }

  return NextResponse.json({ removed: true });
}

// PATCH /api/teams/[id]/members/[userId] — change a member's role. Body: { role: "member" | "admin" }
// Only the owner or an admin of the team may do it. The owner's role cannot be changed (a team always keeps
// its owner as an admin), and only people who are members can be given a role. The number of members, and so
// the bill, does not change.
export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; userId: string }> },
) {
  const { id, userId: targetUserIdStr } = await params;
  const { userId } = await getSessionUser();
  const teamId = positiveId(id);
  const targetUserId = positiveId(targetUserIdStr);
  if (teamId === null || targetUserId === null) return badRequest("Invalid id");

  const team = await db.team.findUnique({ where: { id: teamId }, select: { ownerId: true } });
  if (!team) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const isAdmin = team.ownerId === userId || !!(await db.teamMember.findFirst({ where: { teamId, userId, role: "admin" } }));
  if (!isAdmin) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const { role } = await readJson(req).catch(() => ({})) as { role?: unknown };
  if (role !== "member" && role !== "admin") return badRequest("Role must be member or admin");

  if (targetUserId === team.ownerId) {
    return NextResponse.json({ error: "The role of the team owner cannot be changed" }, { status: 403 });
  }

  const changed = await db.teamMember.updateMany({ where: { teamId, userId: targetUserId }, data: { role } });
  if (changed.count === 0) return NextResponse.json({ error: "Not a member of this team" }, { status: 404 });

  return NextResponse.json({ userId: targetUserId, role });
}
