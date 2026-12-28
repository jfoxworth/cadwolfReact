// Quick ways to make the rows a test needs. Every call makes fresh, unique data.
import bcrypt from "bcryptjs";
import type { PrismaClient } from "@prisma/client";

const db = () => (globalThis as unknown as { __testDb: PrismaClient }).__testDb;
let seq = 0;
const next = () => ++seq;

export async function makeUser(over: Record<string, unknown> = {}) {
  const n = next();
  return db().user.create({
    data: {
      name: `User ${n}`, email: `user${n}@example.com`, username: `user${n}`,
      password: await bcrypt.hash("password123", 4), emailVerifiedAt: new Date(), ...over,
    } as never,
  });
}

/** A file row of any type. Tree columns are set simply (tests that need a real tree use the API). */
export async function makeFile(owner: { id: number }, over: Record<string, unknown> = {}) {
  const n = next();
  return db().file.create({
    data: { userId: owner.id, fileTypeId: "Document", name: `File ${n}`, itemData: "{}", lft: n * 2, rgt: n * 2 + 1, slug: `slug${n}x${Date.now()}`, ...over } as never,
  });
}

export async function setPerm(fileId: number, perms: Record<string, string>) {
  const f = await db().file.findUniqueOrThrow({ where: { id: fileId } });
  const data = { ...JSON.parse(f.itemData || "{}"), ...perms };
  await db().file.update({ where: { id: fileId }, data: { itemData: JSON.stringify(data) } });
}

export const grant = (fileId: number, subjectType: "user" | "team", subjectId: number, level: "view" | "comment" | "edit" | "admin") =>
  db().filePermission.create({ data: { fileId, subjectType, subjectId, level } });

export async function makeTeam(owner: { id: number }, members: { id: number }[] = [], name = `Team ${next()}`) {
  return db().team.create({
    data: { name, description: "", ownerId: owner.id, members: { create: [{ userId: owner.id, role: "admin" }, ...members.map((m) => ({ userId: m.id, role: "member" }))] } },
    include: { members: true },
  });
}
