import { cookies } from "next/headers";
import { unauthorized } from "next/navigation";
import { getIronSession } from "iron-session";
import { sessionOptions, type SessionData } from "./session";
import { db } from "./db";

/** A session cookie stays valid until it expires, so check the account it names still exists. */
async function accountExists(userId: number): Promise<boolean> {
  return !!(await db.user.findUnique({ where: { id: userId }, select: { id: true } }));
}

/** Use in Server Components and API routes. Signed out, an API route answers 401 (and a page shows the
 *  unauthorized page): `unauthorized()` stops the request and Next sends that answer. */
export async function getSessionUser(): Promise<SessionData> {
  const session = await getIronSession<SessionData>(await cookies(), sessionOptions);
  if (!session.userId || !(await accountExists(session.userId))) {
    unauthorized();
  }
  return session;
}

/** Returns null instead of throwing — use when auth is optional. */
export async function getSessionUserOrNull(): Promise<SessionData | null> {
  const session = await getIronSession<SessionData>(await cookies(), sessionOptions);
  return session.userId && (await accountExists(session.userId)) ? session : null;
}
