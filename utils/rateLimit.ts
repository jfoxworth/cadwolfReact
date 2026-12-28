import { NextResponse } from "next/server";

interface Bucket {
  count: number;
  resetAt: number;
}

// Global map persists across requests within the same Node.js process
const store = new Map<string, Bucket>();

// Clean up expired buckets every minute to prevent memory leaks
setInterval(() => {
  const now = Date.now();
  for (const [key, bucket] of store) {
    if (bucket.resetAt < now) store.delete(key);
  }
}, 60_000);

export interface RateLimitConfig {
  /** Max requests allowed in the window */
  limit: number;
  /** Window size in milliseconds */
  windowMs: number;
}

/**
 * Returns { limited: true } if the IP has exceeded the rate limit for this key.
 * Call at the top of sensitive API route handlers before any DB work.
 */
export function checkRateLimit(
  key: string,
  config: RateLimitConfig,
): { limited: boolean; remaining: number } {
  const now = Date.now();
  const bucket = store.get(key);

  if (!bucket || bucket.resetAt < now) {
    store.set(key, { count: 1, resetAt: now + config.windowMs });
    return { limited: false, remaining: config.limit - 1 };
  }

  bucket.count += 1;
  const remaining = Math.max(0, config.limit - bucket.count);
  return { limited: bucket.count > config.limit, remaining };
}

/**
 * The caller's address. Behind Heroku's router, `X-Forwarded-For` is "whatever the caller sent, then the address the
 * router actually saw": only the LAST entry can be trusted. The first entry is written by the caller, so using it
 * would let anyone dodge a limit by sending a different made-up address each time.
 */
export function getClientIp(req: Request): string {
  const forwarded = req.headers.get("x-forwarded-for");
  const parts = forwarded ? forwarded.split(",").map((p) => p.trim()).filter(Boolean) : [];
  return parts.length ? parts[parts.length - 1] : "unknown";
}

/** A 429 answer when `key` has used up its allowance, otherwise null. For routes that cost money or send email. */
export function tooManyRequests(key: string, config: RateLimitConfig): NextResponse | null {
  return checkRateLimit(key, config).limited
    ? NextResponse.json({ error: "Too many requests. Please try again later." }, { status: 429 })
    : null;
}

/** Forget every count. Used by tests, where each test starts a fresh database and so reuses user ids. */
export function resetRateLimits(): void {
  store.clear();
}
