import { NextRequest, NextResponse } from "next/server";
import { stripe, STORAGE_QUOTAS, priceIdToTier } from "@/utils/stripe";
import { db } from "@/utils/db";
import { grantCredits, WELCOME_GRANT_UNITS } from "@/utils/aiCredits";
import { measureStorage, teamPoolUserIds } from "@/utils/storageUsage";
import { INCLUDED_STORAGE_BYTES, OVERAGE_DOLLARS_PER_GB, overageCents, splitOverage } from "@/lib/billing/storageOverage";
import Stripe from "stripe";

export const config = { api: { bodyParser: false } };

export async function POST(req: NextRequest) {
  const rawBody = await req.text();
  const sig = req.headers.get("stripe-signature") ?? "";

  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(rawBody, sig, process.env.STRIPE_WEBHOOK_SECRET!);
  } catch {
    return NextResponse.json({ error: "Invalid signature" }, { status: 400 });
  }

  try {
    await handleEvent(event);
  } catch (err) {
    // A processing error must not look like success, or Stripe would never retry the event.
    console.error(`[webhook] could not process ${event.type} (${event.id}):`, err);
    return NextResponse.json({ error: "Processing failed" }, { status: 500 });
  }

  return NextResponse.json({ received: true });
}

async function handleEvent(event: Stripe.Event) {
  switch (event.type) {
    case "checkout.session.completed": {
      const cs = event.data.object as Stripe.Checkout.Session;

      // A one-time AI credit purchase: add the credits. The session id makes this safe to
      // receive twice (Stripe retries webhooks).
      if (cs.mode === "payment" && cs.metadata?.kind === "credits") {
        const userId = Number(cs.metadata.userId);
        const units = BigInt(cs.metadata.units ?? "0");
        // metadata.teamId is set when a team admin bought the pack for the team's shared credits.
        const teamId = cs.metadata.teamId ? Number(cs.metadata.teamId) : null;
        if (cs.payment_status === "paid" && userId && units > BigInt(0)) {
          await grantCredits({
            userId, teamId, units, source: "stripe", reference: cs.id,
            description: teamId ? "AI usage pack (team)" : "AI usage pack",
          });
        }
        break;
      }

      if (cs.mode !== "subscription" || !cs.subscription) break;

      const sub = await stripe.subscriptions.retrieve(cs.subscription as string);
      await syncSubscription(sub, cs.metadata ?? {});
      break;
    }

    case "customer.subscription.updated": {
      const sub = event.data.object as Stripe.Subscription;
      await syncSubscription(sub, sub.metadata ?? {});
      break;
    }

    case "invoice.created": {
      await addStorageOverage(event.data.object as Stripe.Invoice);
      break;
    }

    case "customer.subscription.deleted": {
      const sub = event.data.object as Stripe.Subscription;
      await handleCancellation(sub);
      break;
    }
  }
}

type Owner = { kind: "user"; id: number } | { kind: "team"; id: number };

/** Whose subscription this is. Tries, in order: the subscription id we saved, the user or team id
 *  stored on the subscription (or checkout session) when it was created, then the Stripe customer id.
 *  Renewals and portal changes carry only the subscription, so the first lookup is the one that matters. */
async function findOwner(sub: Stripe.Subscription, meta: Record<string, string>): Promise<Owner | null> {
  const customerId = typeof sub.customer === "string" ? sub.customer : sub.customer.id;

  const teamBySub = await db.team.findFirst({ where: { stripeSubscriptionId: sub.id }, select: { id: true } });
  if (teamBySub) return { kind: "team", id: teamBySub.id };
  const userBySub = await db.user.findFirst({ where: { stripeSubscriptionId: sub.id }, select: { id: true } });
  if (userBySub) return { kind: "user", id: userBySub.id };

  if (meta.teamId) return { kind: "team", id: Number(meta.teamId) };
  if (meta.userId) return { kind: "user", id: Number(meta.userId) };

  const teamByCustomer = await db.team.findFirst({ where: { stripeCustomerId: customerId }, select: { id: true } });
  if (teamByCustomer) return { kind: "team", id: teamByCustomer.id };
  const userByCustomer = await db.user.findFirst({ where: { stripeCustomerId: customerId }, select: { id: true } });
  if (userByCustomer) return { kind: "user", id: userByCustomer.id };

  return null;
}

async function syncSubscription(sub: Stripe.Subscription, meta: Record<string, string>) {
  const priceId = sub.items.data[0]?.price.id ?? "";
  const tier = priceIdToTier(priceId);
  if (!tier) return;

  const owner = await findOwner(sub, { ...(sub.metadata ?? {}), ...meta });
  if (!owner) {
    console.error(`[webhook] subscription ${sub.id} belongs to no user or team we know`);
    return;
  }

  // Access follows the subscription's status. A failed payment (past_due) keeps access: Stripe keeps
  // retrying the card, and after the retry period set in the Stripe dashboard (7 days) it moves the
  // subscription to unpaid or canceled, which ends access here.
  if (sub.status === "unpaid" || sub.status === "canceled" || sub.status === "incomplete_expired") {
    await downgradeOwner(owner, sub.status !== "unpaid");
    return;
  }
  if (sub.status !== "active" && sub.status !== "trialing" && sub.status !== "past_due") return; // "incomplete": not paid yet

  const customerId = typeof sub.customer === "string" ? sub.customer : sub.customer.id;

  // A user who starts paying gets a one-time AI credit allotment (once per user, however many
  // times this runs). A Business plan's allotment goes to the team owner.
  let grantUserId: number | null = owner.kind === "user" ? owner.id : null;
  if (!grantUserId && tier === "business" && owner.kind === "team") {
    const team = await db.team.findUnique({ where: { id: owner.id }, select: { ownerId: true } });
    grantUserId = team?.ownerId ?? null;
  }
  if (grantUserId) {
    await grantCredits({
      userId: grantUserId, units: BigInt(WELCOME_GRANT_UNITS), source: "grant",
      reference: `welcome:${grantUserId}`, description: "Welcome AI balance for a paid plan",
    });
  }

  if (tier === "business" && owner.kind === "team") {
    const seats = sub.items.data[0]?.quantity ?? 1;
    await db.team.update({
      where: { id: owner.id },
      data: {
        tier: "business",
        seatCount: seats,
        storageQuota: BigInt(STORAGE_QUOTAS.business),
        stripeSubscriptionId: sub.id,
        stripeCustomerId: customerId,
      },
    });
  } else if (tier === "pro" && owner.kind === "user") {
    await db.user.update({
      where: { id: owner.id },
      data: {
        tier: "pro",
        storageQuota: BigInt(STORAGE_QUOTAS.pro),
        stripeSubscriptionId: sub.id,
        stripeCustomerId: customerId,
      },
    });
  }
}

/** Puts an account back on the Free plan. `forgetSubscription` is false for an unpaid subscription,
 *  which still exists in Stripe and may become active again once the card is fixed. */
async function downgradeOwner(owner: Owner, forgetSubscription: boolean) {
  const sub = forgetSubscription ? { stripeSubscriptionId: null } : {};
  if (owner.kind === "user") {
    await db.user.update({
      where: { id: owner.id },
      data: { tier: "free", storageQuota: BigInt(STORAGE_QUOTAS.free), ...sub },
    });
  } else {
    await db.team.update({
      where: { id: owner.id },
      data: { tier: "free", seatCount: 0, storageQuota: BigInt(0), ...sub },
    });
  }
}

async function handleCancellation(sub: Stripe.Subscription) {
  const owner = await findOwner(sub, sub.metadata ?? {});
  if (owner) await downgradeOwner(owner, true);
}

/** Stripe is about to bill a subscription: add a line for any storage over the included amount (2 GB Pro, 20 GB Business). This runs
 *  while the invoice is still a draft, an hour or so before Stripe charges it. The first invoice of a
 *  subscription is skipped, and so is anyone at or under their allowance. */
async function addStorageOverage(invoice: Stripe.Invoice) {
  if (invoice.billing_reason !== "subscription_cycle") return;
  const subRef = invoice.parent?.subscription_details?.subscription;
  const subscriptionId = typeof subRef === "string" ? subRef : subRef?.id;
  const customerId = typeof invoice.customer === "string" ? invoice.customer : invoice.customer?.id;
  if (!subscriptionId || !customerId) return;

  let userIds: number[];
  let included: bigint;
  const team = await db.team.findFirst({ where: { stripeSubscriptionId: subscriptionId }, select: { id: true } });
  if (team) {
    userIds = await teamPoolUserIds(team.id);
    included = INCLUDED_STORAGE_BYTES.business;
  } else {
    const user = await db.user.findFirst({ where: { stripeSubscriptionId: subscriptionId }, select: { id: true } });
    if (!user) return;
    userIds = [user.id];
    included = INCLUDED_STORAGE_BYTES.pro;
  }

  const { imageBytes, contentBytes } = await measureStorage(userIds);
  const over = splitOverage(imageBytes, contentBytes, included);
  const lines = [
    { key: "images", bytes: over.imageBytes, label: "Image storage over the included amount", price: OVERAGE_DOLLARS_PER_GB.images },
    { key: "content", bytes: over.contentBytes, label: "Document storage over the included amount", price: OVERAGE_DOLLARS_PER_GB.content },
  ];
  for (const line of lines) {
    const cents = overageCents(line.bytes, line.price);
    if (cents <= 0) continue;
    const gb = (Number(line.bytes) / 1_073_741_824).toFixed(2);
    // The key makes a retried event add the line only once.
    await stripe.invoiceItems.create(
      {
        customer: customerId,
        invoice: invoice.id,
        amount: cents,
        currency: invoice.currency,
        description: `${line.label}: ${gb} GB at $${line.price.toFixed(2)} per GB`,
      },
      { idempotencyKey: `storage-overage-${invoice.id}-${line.key}` },
    );
  }
}
