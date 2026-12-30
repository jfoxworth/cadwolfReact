import { NextRequest, NextResponse } from "next/server";
import { publicOrigin } from "@/utils/publicOrigin";
import { startOAuthState } from "@/utils/oauthState";

export async function GET(req: NextRequest) {
  const clientId = process.env.FUSION_CLIENT_ID;
  const appUrl = publicOrigin(req);

  if (!clientId) {
    return NextResponse.json({ error: "FUSION_CLIENT_ID not configured" }, { status: 500 });
  }

  const redirectUri = `${appUrl}/CAD`;
  const params = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: redirectUri,
    scope: "data:read data:write",
    state: await startOAuthState("fusion"),
  });

  return NextResponse.redirect(
    `https://developer.api.autodesk.com/authentication/v2/authorize?${params.toString()}`,
  );
}
