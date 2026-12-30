import { NextRequest, NextResponse } from "next/server";
import { db } from "@/utils/db";
import { getSessionUser } from "@/utils/getSessionUser";
import { syncTeamSeats } from "@/utils/teamSeats";

export async function POST(
  _req: NextRequest,
  { params }: { params: Promise<{ token: string }> },
) {
  const session = await getSessionUser();
  const { token } = await params;

  const invite = await db.orgInvite.findUnique({ where: { token } });

  if (!invite) return NextResponse.json({ error: "Invite not found" }, { status: 404 });
  if (invite.acceptedAt) return NextResponse.json({ error: "This invite has already been used" }, { status: 409 });
  if (invite.expiresAt < new Date()) return NextResponse.json({ error: "This invite has expired" }, { status: 410 });

  if (invite.email.toLowerCase() !== session.userEmail.toLowerCase()) {
    return NextResponse.json(
      { error: `This invite was sent to ${invite.email}. Please sign in with that account.` },
      { status: 403 },
    );
  }

  // Someone already in the team keeps the higher of their role and the invited one: an invite never lowers a role.
  const RANK: Record<string, number> = { member: 1, admin: 2, owner: 3 };
  const current = await db.teamMember.findUnique({
    where: { teamId_userId: { teamId: invite.teamId, userId: session.userId } },
    select: { role: true },
  });
  const role = current && (RANK[current.role] ?? 0) > (RANK[invite.role] ?? 0) ? current.role : invite.role;

  await db.$transaction([
    db.teamMember.upsert({
      where: { teamId_userId: { teamId: invite.teamId, userId: session.userId } },
      create: { teamId: invite.teamId, userId: session.userId, role },
      update: { role },
    }),
    db.orgInvite.update({
      where: { id: invite.id },
      data: { acceptedAt: new Date() },
    }),
  ]);

  // The owner pays per member: bring the team's Stripe seats in line with the new member count.
  // A Stripe failure must not undo the join; the next add or remove recounts and fixes it.
  try {
    await syncTeamSeats(invite.teamId);
  } catch (err) {
    console.error(`[teams] could not update Stripe seats for team ${invite.teamId}:`, err);
  }

  return NextResponse.json({ ok: true, teamId: invite.teamId });
}
