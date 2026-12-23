import { stripe } from "@/utils/stripe";
import { db } from "@/utils/db";

/** Seats a team is billed for: one per member other than the owner (the owner pays for the people
 *  they add, not for themselves). Stripe needs at least one seat on a subscription. */
export function billedSeats(memberUserIds: number[], ownerId: number): number {
  return Math.max(1, memberUserIds.filter((id) => id !== ownerId).length);
}

/** Makes the team's Stripe subscription match its membership: sets the seat quantity to the current
 *  number of billed seats (charged or credited for the rest of the billing period) and saves it as
 *  `seatCount`. Safe to call any number of times, because it always recounts from the database.
 *  Does nothing for a team with no subscription. Returns the seat count, or null if there was nothing to do. */
export async function syncTeamSeats(teamId: number): Promise<number | null> {
  const team = await db.team.findUnique({
    where: { id: teamId },
    select: { ownerId: true, stripeSubscriptionId: true, members: { select: { userId: true } } },
  });
  if (!team?.stripeSubscriptionId) return null;

  const seats = billedSeats(team.members.map((m) => m.userId), team.ownerId);

  const subscription = await stripe.subscriptions.retrieve(team.stripeSubscriptionId);
  const item = subscription.items.data[0];
  if (!item) throw new Error(`Subscription ${team.stripeSubscriptionId} has no items`);

  if (item.quantity !== seats) {
    await stripe.subscriptions.update(team.stripeSubscriptionId, {
      items: [{ id: item.id, quantity: seats }],
      proration_behavior: "create_prorations",
    });
  }

  await db.team.update({ where: { id: teamId }, data: { seatCount: seats } });
  return seats;
}
