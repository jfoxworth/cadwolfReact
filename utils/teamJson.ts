/** A team row with its storage numbers (stored as BigInt, which JSON cannot carry) turned into plain numbers. */
export function teamJson<T extends { storageUsed: bigint; storageQuota: bigint }>(team: T) {
  return { ...team, storageUsed: Number(team.storageUsed), storageQuota: Number(team.storageQuota) };
}
