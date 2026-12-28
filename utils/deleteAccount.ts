// What happens to a person's work when they delete their account.
//
//  - Files they made inside someone else's workspace are handed to that workspace's owner, so a team does not
//    lose work when a member leaves.
//  - Files in their own workspaces are deleted, with everything attached to them.
//  - The deletion is refused if it would take other people's work or access with it: they own a team that
//    still has members, other people have files in their workspaces, or they have shared their files.
//  - Comments they wrote anywhere are deleted, with the replies under them.
//  - The pictures of the Image files being deleted are deleted from S3 too (utils/uploadCleanup.ts).
import { db } from "@/utils/db";

type Tx = Parameters<Parameters<typeof db.$transaction>[0]>[0];

interface Node { id: number; userId: number; parentId: number | null; deletedAt: Date | null }

/** The files the user made, with every ancestor of each one (the chain up to its workspace). */
async function loadWithAncestors(userId: number): Promise<Map<number, Node>> {
  const select = { id: true, userId: true, parentId: true, deletedAt: true };
  const nodes = new Map<number, Node>();
  for (const f of await db.file.findMany({ where: { userId }, select })) nodes.set(f.id, f);
  let wanted = new Set([...nodes.values()].map((n) => n.parentId).filter((p): p is number => p !== null && !nodes.has(p)));
  while (wanted.size > 0) {
    const found = await db.file.findMany({ where: { id: { in: [...wanted] } }, select });
    for (const f of found) nodes.set(f.id, f);
    wanted = new Set(found.map((n) => n.parentId).filter((p): p is number => p !== null && !nodes.has(p)));
  }
  return nodes;
}

const rootOf = (nodes: Map<number, Node>, id: number): Node => {
  let node = nodes.get(id)!;
  const seen = new Set<number>();
  while (node.parentId !== null && nodes.has(node.parentId) && !seen.has(node.id)) {
    seen.add(node.id);
    node = nodes.get(node.parentId)!;
  }
  return node;
};

export interface DeletionPlan {
  /** Why the account cannot be deleted yet, or null. */
  blocker: string | null;
  /** Files the person made inside someone else's workspace, and who gets each. */
  handOver: { fileId: number; toUserId: number }[];
  /** Every file to delete: the person's own workspaces and everything under them (any owner, trashed or not). */
  deleteIds: number[];
  /** Teams they own that nobody else is in. */
  ownedTeamIds: number[];
}

export async function planAccountDeletion(userId: number): Promise<DeletionPlan> {
  const empty = (blocker: string): DeletionPlan => ({ blocker, handOver: [], deleteIds: [], ownedTeamIds: [] });

  // Teams they own.
  const owned = await db.team.findMany({ where: { ownerId: userId }, select: { id: true, members: { select: { userId: true } } } });
  if (owned.some((t) => t.members.some((m) => m.userId !== userId))) {
    return empty("You own a team that still has members. Remove the members or delete the team first, then delete your account.");
  }

  // Their files, split by whose workspace they sit in.
  const nodes = await loadWithAncestors(userId);
  const mine = [...nodes.values()].filter((n) => n.userId === userId);
  const handOver: DeletionPlan["handOver"] = [];
  const ownRoots: number[] = [];
  for (const f of mine) {
    const root = rootOf(nodes, f.id);
    if (root.userId !== userId) handOver.push({ fileId: f.id, toUserId: root.userId });
    else if (f.id === root.id) ownRoots.push(f.id);
  }

  // Everything under their own workspaces, whoever made it.
  const deleteIds = new Set<number>(ownRoots);
  let level = ownRoots;
  while (level.length > 0) {
    const children = await db.file.findMany({ where: { parentId: { in: level } }, select: { id: true, userId: true, deletedAt: true } });
    if (children.some((c) => c.userId !== userId && c.deletedAt === null)) {
      return empty("Other people have files in your workspaces. Ask them to move their files out, or remove them from the workspace, then delete your account.");
    }
    level = children.map((c) => c.id).filter((id) => !deleteIds.has(id));
    level.forEach((id) => deleteIds.add(id));
  }

  // Their own files that sit in no workspace of theirs and no one else's (loose rows) go too.
  for (const f of mine) if (!handOver.some((h) => h.fileId === f.id)) deleteIds.add(f.id);

  // Sharing: anyone else (a person or a team) with access to a file that would be deleted.
  const shared = await db.filePermission.count({
    where: { fileId: { in: [...deleteIds] }, NOT: { subjectType: "user", subjectId: userId } },
  });
  if (shared > 0) {
    return empty("You have shared your files with other people or teams. Remove that sharing first, then delete your account.");
  }

  return { blocker: null, handOver, deleteIds: [...deleteIds], ownedTeamIds: owned.map((t) => t.id) };
}

/** Does the deletion. Run inside the transaction that deletes the user. */
export async function removeAccountWork(tx: Tx, userId: number, plan: DeletionPlan): Promise<void> {
  // Work in someone else's workspace stays with them.
  for (const h of plan.handOver) await tx.file.update({ where: { id: h.fileId }, data: { userId: h.toUserId } });

  // Comments they wrote anywhere, and the replies under them.
  let ids = (await tx.documentComment.findMany({ where: { authorId: userId }, select: { id: true } })).map((c) => c.id);
  while (ids.length > 0) {
    await tx.documentComment.deleteMany({ where: { id: { in: ids } } });
    ids = (await tx.documentComment.findMany({ where: { parentId: { in: ids } }, select: { id: true } })).map((c) => c.id);
  }

  const fileIds = plan.deleteIds;
  if (fileIds.length > 0) {
    const inFiles = { fileId: { in: fileIds } };
    await tx.documentComment.deleteMany({ where: inFiles });
    await tx.documentVersion.deleteMany({ where: inFiles });
    await tx.fileImport.deleteMany({ where: inFiles });
    await tx.datasetImport.deleteMany({ where: inFiles });
    await tx.bibliography.deleteMany({ where: inFiles });
    await tx.component.deleteMany({ where: inFiles });
    await tx.fileVersion.deleteMany({ where: inFiles });
    await tx.filePermission.deleteMany({ where: inFiles });
    await tx.cadConnection.deleteMany({ where: { documentId: { in: fileIds.map(String) } } });
    await tx.file.deleteMany({ where: { id: { in: fileIds } } });
  }

  // Their own access to files that stay, and the teams only they were in.
  await tx.filePermission.deleteMany({ where: { subjectType: "user", subjectId: userId } });
  if (plan.ownedTeamIds.length > 0) {
    await tx.filePermission.deleteMany({ where: { subjectType: "team", subjectId: { in: plan.ownedTeamIds } } });
    await tx.team.deleteMany({ where: { id: { in: plan.ownedTeamIds } } });
  }
}
