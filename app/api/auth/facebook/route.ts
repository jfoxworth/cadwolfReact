import { NextRequest, NextResponse } from "next/server";
import { publicOrigin } from "@/utils/publicOrigin";
import { startOAuthState } from "@/utils/oauthState";

export async function GET(req: NextRequest) {
  const clientId = process.env.FACEBOOK_CLIENT_ID;
  const appUrl = publicOrigin(req);

  if (!clientId) {
    return NextResponse.json({ error: "FACEBOOK_CLIENT_ID not configured" }, { status: 500 });
  }

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: `${appUrl}/api/auth/facebook/callback`,
    response_type: "code",
    scope: "email,public_profile",
    state: await startOAuthState("facebook"),
  });

  return NextResponse.redirect(
    `https://www.facebook.com/v18.0/dialog/oauth?${params.toString()}`,
  );
}
