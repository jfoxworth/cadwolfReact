import { NextRequest } from "next/server";
import { POST as createInvite } from "../invites/route";

// POST /api/teams/[id]/members — add a person by email.
// Nobody is added directly any more: this sends an invite, and the person joins (and the team
// owner's bill goes up by one seat) only when they accept it. Same body and permissions as
// POST /api/teams/[id]/invites.
export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  return createInvite(req, ctx);
}
