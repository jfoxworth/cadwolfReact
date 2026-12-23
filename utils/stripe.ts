import Stripe from "stripe";
import { INCLUDED_STORAGE_BYTES } from "@/lib/billing/storageOverage";

// Production uses the live key; everything else uses the test key (see deploy.md).
export const stripe = new Stripe(
  (process.env.NODE_ENV === "production" ? process.env.STRIPE_LIVE_SECRET_KEY : process.env.STRIPE_SECRET_KEY)!,
);

export const PRICE_IDS = {
  pro: {
    monthly: process.env.STRIPE_PRO_MONTHLY!,
    yearly: process.env.STRIPE_PRO_YEARLY!,
  },
  business: {
    monthly: process.env.STRIPE_BIZ_MONTHLY!,
    yearly: process.env.STRIPE_BIZ_YEARLY!,
  },
} as const;

// Storage included with each plan, in bytes. Pro includes 2 GB; a Business team shares 20 GB
// whatever its number of members; anything above is billed on the next invoice (lib/billing/storageOverage.ts).
export const STORAGE_QUOTAS = {
  free: 524_288_000,          // 500 MB
  pro: Number(INCLUDED_STORAGE_BYTES.pro),
  business: Number(INCLUDED_STORAGE_BYTES.business),
} as const;

export function priceIdToTier(priceId: string): "pro" | "business" | null {
  if (priceId === PRICE_IDS.pro.monthly || priceId === PRICE_IDS.pro.yearly) return "pro";
  if (priceId === PRICE_IDS.business.monthly || priceId === PRICE_IDS.business.yearly) return "business";
  return null;
}

// AI credit packs sold as one-time payments. A pack of $N adds $N of AI use to the balance
// (N * 1,000 credits). Change the amounts here.
export const CREDIT_PACKS = [
  { id: "10", dollars: 10 },
  { id: "25", dollars: 25 },
  { id: "50", dollars: 50 },
] as const;
