import bcrypt from "bcryptjs";
async function main() {
  if (!process.env.DATABASE_URL?.includes("@localhost:")) throw new Error("Refusing: not the local database.");
  const { db } = await import("@/utils/db");
  const data = { name: "Local Test", email: "local@example.test", password: await bcrypt.hash("local-test-only", 10) };
  await db.user.upsert({ where: { id: 1 }, create: { id: 1, ...data }, update: data });
  console.log("local test user ready");
  await db.$disconnect();
}
main();
