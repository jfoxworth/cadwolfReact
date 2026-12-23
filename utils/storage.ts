import { db } from "@/utils/db";

interface QuotaResult {
  allowed: boolean;
  reason?: string;
  trackOn: "user" | "team";
  teamId?: number;
}

async function resolveTracking(userId: number): Promise<QuotaResult & { storageUsed: bigint; storageQuota: bigint }> {
  // Anyone on a Business team (the owner or an invited member) stores into that team's pool, which
  // belongs to the owner. A person on several teams uses the one they own, otherwise the oldest.
  const teams = await db.team.findMany({
    where: { tier: "business", OR: [{ ownerId: userId }, { members: { some: { userId } } }] },
    select: { id: true, ownerId: true, storageUsed: true, storageQuota: true },
    orderBy: { id: "asc" },
  });
  const team = teams.find((t) => t.ownerId === userId) ?? teams[0];
  if (team) {
    return { allowed: true, trackOn: "team", teamId: team.id, storageUsed: team.storageUsed, storageQuota: team.storageQuota };
  }

  const user = await db.user.findUniqueOrThrow({
    where: { id: userId },
    select: { tier: true, storageUsed: true, storageQuota: true },
  });

  if (user.tier === "pro") {
    return { allowed: true, trackOn: "user", storageUsed: user.storageUsed, storageQuota: user.storageQuota };
  }

  return {
    allowed: false,
    reason: "Image uploads require a Pro or Business subscription.",
    trackOn: "user",
    storageUsed: user.storageUsed,
    storageQuota: user.storageQuota,
  };
}

export async function checkStorageQuota(userId: number): Promise<QuotaResult> {
  const result = await resolveTracking(userId);
  if (!result.allowed) return result;

  // Going over the included storage is not blocked: the extra is billed on the next invoice.
  return { allowed: true, trackOn: result.trackOn, teamId: result.teamId };
}

/** Adds to a pool's storage total. `teamId` is the pool returned by checkStorageQuota (the team's pool),
 *  or null/undefined for the user's own. */
export async function incrementStorageUsed(userId: number, bytes: number, teamId?: number | null): Promise<void> {
  if (teamId) {
    await db.team.update({ where: { id: teamId }, data: { storageUsed: { increment: BigInt(bytes) } } });
  } else {
    await db.user.update({ where: { id: userId }, data: { storageUsed: { increment: BigInt(bytes) } } });
  }
}

/** Takes from the pool the bytes were added to: the team's if `teamId` is given (it is saved on the
 *  file when it is uploaded), otherwise the user's own. Never goes below zero. */
export async function decrementStorageUsed(userId: number, bytes: number, teamId?: number | null): Promise<void> {
  if (teamId) {
    const team = await db.team.findUnique({ where: { id: teamId }, select: { storageUsed: true } });
    if (!team) return;
    const newVal = team.storageUsed - BigInt(bytes);
    await db.team.update({ where: { id: teamId }, data: { storageUsed: newVal < 0n ? 0n : newVal } });
  } else {
    const user = await db.user.findUnique({ where: { id: userId }, select: { storageUsed: true } });
    const newVal = (user?.storageUsed ?? 0n) - BigInt(bytes);
    await db.user.update({ where: { id: userId }, data: { storageUsed: newVal < 0n ? 0n : newVal } });
  }
}
