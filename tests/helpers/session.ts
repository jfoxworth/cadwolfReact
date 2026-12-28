// Acting as a person: puts a real, sealed session cookie in the jar, exactly as the login route does.
import { sealData } from "iron-session";
import { jar } from "./cookieJar";

export async function actAs(user: { id: number; name: string; email: string; username?: string | null } | null) {
  jar.clear();
  if (!user) return;
  const sealed = await sealData(
    { userId: user.id, userName: user.name, userEmail: user.email, userUsername: user.username ?? null },
    { password: process.env.SESSION_SECRET!, ttl: 60 * 60 },
  );
  jar.set("cadwolf_session", sealed);
}
export const actAsAnon = () => actAs(null);
