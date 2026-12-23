import Stripe from "stripe";
import { stripe } from "@/utils/stripe";

/** Cancels a Stripe subscription right away, so nobody is billed again. A subscription that Stripe no
 *  longer has (already cancelled or deleted) counts as done. Any other Stripe error is thrown, so the
 *  caller can stop before deleting an account or team that is still being billed. */
export async function cancelSubscription(subscriptionId: string | null | undefined): Promise<void> {
  if (!subscriptionId) return;
  try {
    await stripe.subscriptions.cancel(subscriptionId);
  } catch (err) {
    if (err instanceof Stripe.errors.StripeError && err.code === "resource_missing") return;
    throw err;
  }
}
