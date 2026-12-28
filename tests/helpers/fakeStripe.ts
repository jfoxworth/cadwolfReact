// A stand-in for the Stripe client: keeps subscriptions in memory and records every call. Signatures on
// webhooks are checked by the real Stripe library, so signing tests are honest.
import Stripe from "stripe";

const real = new Stripe("sk_test_fake");

export interface FakeSub { id: string; customer: string; status: string; items: { data: { id: string; quantity: number; price: { id: string } }[] }; metadata: Record<string, string> }

export const calls: { method: string; args: unknown[] }[] = [];
export const subs = new Map<string, FakeSub>();
let n = 0;
let failNext: string | null = null;

export function resetFakeStripe() { calls.length = 0; subs.clear(); n = 0; failNext = null; }
/** Makes the next call to the named method throw (for testing what happens when Stripe is down). */
export function failNextCall(method: string) { failNext = method; }
export function addSub(sub: Partial<FakeSub> & { id: string; priceId: string; quantity?: number }): FakeSub {
  const full: FakeSub = {
    id: sub.id, customer: sub.customer ?? "cus_test", status: sub.status ?? "active", metadata: sub.metadata ?? {},
    items: { data: [{ id: `si_${sub.id}`, quantity: sub.quantity ?? 1, price: { id: sub.priceId } }] },
  };
  subs.set(full.id, full);
  return full;
}

function rec<T>(method: string, args: unknown[], fn: () => T): T {
  calls.push({ method, args });
  if (failNext === method) { failNext = null; throw new Error(`Stripe is down (${method})`); }
  return fn();
}

export const fakeStripe = {
  webhooks: real.webhooks,
  customers: { create: async (...args: unknown[]) => rec("customers.create", args, () => ({ id: `cus_${++n}` })) },
  checkout: { sessions: { create: async (...args: unknown[]) => rec("checkout.sessions.create", args, () => ({ id: `cs_${++n}`, url: `https://checkout.test/${n}` })) } },
  billingPortal: { sessions: { create: async (...args: unknown[]) => rec("billingPortal.sessions.create", args, () => ({ url: "https://portal.test/x" })) } },
  invoiceItems: { create: async (...args: unknown[]) => rec("invoiceItems.create", args, () => ({ id: `ii_${++n}` })) },
  subscriptions: {
    retrieve: async (id: string) => rec("subscriptions.retrieve", [id], () => {
      const s = subs.get(id);
      if (!s) throw new Error(`No such subscription: ${id}`);
      return structuredClone(s);
    }),
    update: async (id: string, params: { items?: { id: string; quantity: number }[] }) => rec("subscriptions.update", [id, params], () => {
      const s = subs.get(id);
      if (!s) throw new Error(`No such subscription: ${id}`);
      for (const it of params.items ?? []) {
        const item = s.items.data.find((i) => i.id === it.id);
        if (item) item.quantity = it.quantity;
      }
      return structuredClone(s);
    }),
    cancel: async (id: string) => rec("subscriptions.cancel", [id], () => { subs.delete(id); return { id, status: "canceled" }; }),
  },
};

export const PRICE_IDS = {
  pro: { monthly: "price_pro_monthly", yearly: "price_pro_yearly" },
  business: { monthly: "price_biz_monthly", yearly: "price_biz_yearly" },
} as const;

export function priceIdToTier(priceId: string): "pro" | "business" | null {
  if (priceId === PRICE_IDS.pro.monthly || priceId === PRICE_IDS.pro.yearly) return "pro";
  if (priceId === PRICE_IDS.business.monthly || priceId === PRICE_IDS.business.yearly) return "business";
  return null;
}

export const STORAGE_QUOTAS = { free: 524_288_000, pro: 2_147_483_648, business: 21_474_836_480 } as const;
export const CREDIT_PACKS = [{ id: "10", dollars: 10 }, { id: "25", dollars: 25 }, { id: "50", dollars: 50 }] as const;

/** A signed webhook request for the app's webhook route, as Stripe would send it. */
export function signedWebhook(event: { id?: string; type: string; data: { object: unknown } }) {
  const payload = JSON.stringify({ id: event.id ?? `evt_${++n}`, object: "event", ...event });
  const header = real.webhooks.generateTestHeaderString({ payload, secret: process.env.STRIPE_WEBHOOK_SECRET! });
  return { payload, header };
}
