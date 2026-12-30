import { NextRequest, NextResponse } from "next/server";
import { publicOrigin } from "@/utils/publicOrigin";
import { startOAuthState } from "@/utils/oauthState";

export async function GET(req: NextRequest) {
  const clientId = process.env.ONSHAPE_CLIENT_ID;
  const appUrl = publicOrigin(req);

  if (!clientId) {
    return NextResponse.json({ error: "ONSHAPE_CLIENT_ID not configured" }, { status: 500 });
  }

  const redirectUri = `${appUrl}/cadAuth`;
  const params = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: redirectUri,
    state: await startOAuthState("onshape"),
  });

  return NextResponse.redirect(
    `https://oauth.onshape.com/oauth/authorize?${params.toString()}`,
  );
}
