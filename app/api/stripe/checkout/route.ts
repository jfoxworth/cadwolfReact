import { NextRequest, NextResponse } from "next/server";
import { stripe, PRICE_IDS } from "@/utils/stripe";
import { db } from "@/utils/db";
import { getSessionUser } from "@/utils/getSessionUser";
import { billedSeats } from "@/utils/teamSeats";
import { readJson } from "@/utils/inputChecks";
import { tooManyRequests } from "@/utils/rateLimit";

export async function POST(req: NextRequest) {
  const session = await getSessionUser();
  // Each call creates a Stripe checkout session: 20 an hour per person.
  const limited = tooManyRequests(`stripe:${session.userId}`, { limit: 20, windowMs: 60 * 60 * 1000 });
  if (limited) return limited;
  // Paying needs a verified email, so receipts and billing notices reach the person.
  const buyer = await db.user.findUnique({ where: { id: session.userId }, select: { emailVerifiedAt: true } });
  if (!buyer?.emailVerifiedAt) {
    return NextResponse.json({ error: "Verify your email address before buying a plan. We sent you a link when you signed up." }, { status: 403 });
  }
  const body = await readJson(req) as {
    plan: "pro" | "business";
    interval: "monthly" | "yearly";
    teamId?: number;
  };
  const { plan, interval, teamId } = body;
  if ((plan !== "pro" && plan !== "business") || (interval !== "monthly" && interval !== "yearly")) {
    return NextResponse.json({ error: "Unknown plan or interval" }, { status: 400 });
  }
  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";

  const priceId = PRICE_IDS[plan][interval];

  if (plan === "pro") {
    const user = await db.user.findUniqueOrThrow({ where: { id: session.userId } });
    if (user.tier === "pro" && user.stripeSubscriptionId) {
      return NextResponse.json({ error: "You already have a Pro subscription. Manage it on the Billing page." }, { status: 409 });
    }

    // Get or create Stripe customer
    let customerId = user.stripeCustomerId;
    if (!customerId) {
      const customer = await stripe.customers.create({
        email: user.email,
        name: user.name,
        metadata: { userId: String(user.id) },
      });
      customerId = customer.id;
      await db.user.update({ where: { id: user.id }, data: { stripeCustomerId: customerId } });
    }

    const checkoutSession = await stripe.checkout.sessions.create({
      customer: customerId,
      mode: "subscription",
      line_items: [{ price: priceId, quantity: 1 }],
      success_url: `${appUrl}/billing?success=1`,
      cancel_url: `${appUrl}/pricing`,
      metadata: { userId: String(user.id), plan: "pro" },
      // On the subscription itself, so renewals and portal changes can tell whose it is.
      subscription_data: { metadata: { userId: String(user.id), plan: "pro" } },
    });

    return NextResponse.json({ url: checkoutSession.url });
  }

  // Business plan — billed at team level
  const user = await db.user.findUniqueOrThrow({ where: { id: session.userId } });

  let team;
  if (teamId) {
    team = await db.team.findFirst({
      where: { id: teamId, ownerId: session.userId },
      include: { members: { select: { userId: true } } },
    });
    if (!team) return NextResponse.json({ error: "Team not found or not owner" }, { status: 403 });
  } else {
    // Buying from the pricing page: use a team this user owns that has no subscription yet, or make one.
    const owned = await db.team.findMany({
      where: { ownerId: session.userId },
      include: { members: { select: { userId: true } } },
      orderBy: { id: "asc" },
    });
    if (owned.some((t) => t.stripeSubscriptionId)) {
      return NextResponse.json({ error: "You already have a Business team. Manage it on the Billing page." }, { status: 409 });
    }
    team = owned[0] ?? await db.team.create({
      data: { name: `${user.name}'s team`, ownerId: session.userId, members: { create: { userId: session.userId, role: "admin" } } },
      include: { members: { select: { userId: true } } },
    });
  }
  if (team.stripeSubscriptionId) {
    return NextResponse.json({ error: "This team already has a subscription. Manage it on the Billing page." }, { status: 409 });
  }

  let customerId = team.stripeCustomerId;
  if (!customerId) {
    const customer = await stripe.customers.create({
      email: team.billingEmail ?? user.email,
      name: team.name,
      metadata: { teamId: String(team.id) },
    });
    customerId = customer.id;
    await db.team.update({ where: { id: team.id }, data: { stripeCustomerId: customerId } });
  }

  // One seat for each person on the team other than the owner (at least one, which Stripe requires).
  // From here on the seat count follows the team (utils/teamSeats.ts).
  const seatCount = billedSeats(team.members.map((m) => m.userId), team.ownerId);
  const checkoutSession = await stripe.checkout.sessions.create({
    customer: customerId,
    mode: "subscription",
    line_items: [{ price: priceId, quantity: seatCount }],
    success_url: `${appUrl}/billing?success=1&teamId=${team.id}`,
    cancel_url: `${appUrl}/pricing`,
    metadata: { teamId: String(team.id), plan: "business", seats: String(seatCount) },
    // On the subscription itself, so renewals and portal changes can tell whose it is.
    subscription_data: { metadata: { teamId: String(team.id), plan: "business" } },
  });

  return NextResponse.json({ url: checkoutSession.url });
}
