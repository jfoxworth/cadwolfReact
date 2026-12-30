import { NextRequest, NextResponse } from "next/server";
import { db } from "@/utils/db";
import { getSessionUser } from "@/utils/getSessionUser";
import { cancelSubscription } from "@/utils/cancelSubscription";
import { teamJson } from "@/utils/teamJson";
import { TEAM_NAME_MESSAGE, validTeamName } from "@/utils/teamName";
import { badRequest, positiveId, readJson } from "@/utils/inputChecks";

// GET /api/teams/[id] — team details + members with user info
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const numId = positiveId(id);
  if (numId === null) return badRequest("Invalid id");
  const { userId } = await getSessionUser();

  const team = await db.team.findUnique({
    where: { id: numId },
    include: { members: true },
  });
  if (!team) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const isMember = team.members.some((m) => m.userId === userId);
  if (!isMember && team.ownerId !== userId) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  // Attach user info to each member
  const memberUserIds = team.members.map((m) => m.userId);
  const users = await db.user.findMany({
    where: { id: { in: memberUserIds } },
    select: { id: true, name: true, email: true, username: true },
  });
  const userMap = Object.fromEntries(users.map((u) => [u.id, u]));

  return NextResponse.json({
    ...team,
    storageUsed: Number(team.storageUsed),
    storageQuota: Number(team.storageQuota),
    members: team.members.map((m) => ({ ...m, user: userMap[m.userId] })),
  });
}

// PATCH /api/teams/[id] — edit team name/description (owner only)
export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const numId = positiveId(id);
  if (numId === null) return badRequest("Invalid id");
  const { userId } = await getSessionUser();
  const body = await readJson(req) as { name?: unknown; description?: string };
  const { description } = body;

  const team = await db.team.findUnique({ where: { id: numId }, select: { ownerId: true } });
  if (!team) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (team.ownerId !== userId) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  let name: string | undefined;
  if (body.name !== undefined) {
    const valid = validTeamName(body.name);
    if (!valid) return NextResponse.json({ error: TEAM_NAME_MESSAGE }, { status: 400 });
    name = valid;
  }

  const updated = await db.team.update({
    where: { id: numId },
    data: { ...(name !== undefined && { name }), ...(description !== undefined && { description }) },
    include: { members: true },
  });

  return NextResponse.json(teamJson(updated));
}

// DELETE /api/teams/[id] — delete team (owner only)
export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const numId = positiveId(id);
  if (numId === null) return badRequest("Invalid id");
  const { userId } = await getSessionUser();

  const team = await db.team.findUnique({ where: { id: numId }, select: { ownerId: true, stripeSubscriptionId: true } });
  if (!team) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (team.ownerId !== userId) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  // Stop billing first. If Stripe cannot cancel, the team stays, so it is never deleted while still being charged.
  try {
    await cancelSubscription(team.stripeSubscriptionId);
  } catch (err) {
    console.error(`[teams] could not cancel the subscription of team ${id}:`, err);
    return NextResponse.json({ error: "Could not cancel the team's subscription, so the team was not deleted. Please try again." }, { status: 502 });
  }

  // Grants on files made to this team would otherwise be left pointing at a team that no longer exists.
  await db.$transaction([
    db.filePermission.deleteMany({ where: { subjectType: "team", subjectId: numId } }),
    // Member spending limits, and anyone's AI billing or current team that pointed at this team.
    db.teamAiLimit.deleteMany({ where: { teamId: numId } }),
    db.user.updateMany({ where: { aiAccountTeamId: numId }, data: { aiAccountTeamId: null } }),
    db.user.updateMany({ where: { currentTeamId: numId }, data: { currentTeamId: null } }),
    db.team.delete({ where: { id: numId } }),
  ]);
  return NextResponse.json({ deleted: true });
}
