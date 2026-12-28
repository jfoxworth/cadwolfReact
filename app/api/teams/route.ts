import { NextRequest, NextResponse } from "next/server";
import { db } from "@/utils/db";
import { getSessionUser } from "@/utils/getSessionUser";
import { teamJson } from "@/utils/teamJson";
import { TEAM_NAME_MESSAGE, validTeamName } from "@/utils/teamName";
import { readJson } from "@/utils/inputChecks";

// GET /api/teams — teams the user owns or is a member of
export async function GET() {
  const { userId } = await getSessionUser();

  const [owned, memberships] = await Promise.all([
    db.team.findMany({ where: { ownerId: userId }, include: { members: true } }),
    db.teamMember.findMany({ where: { userId }, include: { team: { include: { members: true } } } }),
  ]);

  const memberTeams = memberships.map((m) => m.team);
  const ownedIds = new Set(owned.map((t) => t.id));
  const allTeams = [...owned, ...memberTeams.filter((t) => !ownedIds.has(t.id))];

  return NextResponse.json(allTeams.map(teamJson));
}

// POST /api/teams — create a team
export async function POST(req: NextRequest) {
  const { userId } = await getSessionUser();
  const body = await readJson(req) as { name?: unknown; description?: string };
  const description = body.description ?? "";
  const name = validTeamName(body.name);
  if (!name) return NextResponse.json({ error: TEAM_NAME_MESSAGE }, { status: 400 });

  const team = await db.team.create({
    data: { name, description, ownerId: userId, members: { create: { userId, role: "admin" } } },
    include: { members: true },
  });

  return NextResponse.json(teamJson(team), { status: 201 });
}
