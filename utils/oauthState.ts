// The `state` check of "Sign in with Google/Facebook". The start route makes a random value, keeps it in a
// short-lived cookie in this browser and sends it to the provider, which sends it back with the code. The
// callback accepts the code only if the value that came back matches the cookie, so a code from a sign-in
// this browser never started (a link an attacker sends) is refused.
import { cookies } from "next/headers";
import { randomBytes, timingSafeEqual } from "crypto";

const cookieName = (provider: string) => `oauth_state_${provider}`;

/** Makes the state for a sign-in that is starting and remembers it in this browser for 10 minutes. */
export async function startOAuthState(provider: string): Promise<string> {
  const state = randomBytes(24).toString("base64url");
  (await cookies()).set(cookieName(provider), state, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax", // sent when the provider sends the browser back to us
    path: "/",
    maxAge: 600,
  });
  return state;
}

/** True if `returned` is the state this browser started with. The value can be used once. */
export async function checkOAuthState(provider: string, returned: string | null): Promise<boolean> {
  const jar = await cookies();
  const saved = jar.get(cookieName(provider))?.value;
  jar.delete(cookieName(provider));
  if (!saved || !returned) return false;
  const a = Buffer.from(saved);
  const b = Buffer.from(returned);
  return a.length === b.length && timingSafeEqual(a, b);
}
