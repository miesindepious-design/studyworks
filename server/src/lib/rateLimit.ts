/**
 * rateLimit.ts — tiny in-memory rate limiter and quota counters for the AI proxy.
 *
 * No external deps (no Redis, no @hono/rate-limiter). Just a per-user
 * counter that resets every minute (rate limit) or every day/month (quota).
 * Suitable for the scale of a single backend; if we move to a multi-instance
 * deployment, swap this for `@hono/rate-limiter` with a shared store.
 *
 * Three things live here:
 *   - `rateLimit` / `rateLimitMiddleware` — the original per-minute limiter.
 *   - `consumeQuota` / `consumeDailyQuota` / `consumeMonthlyQuota` — counters
 *     that allow a variable `amount` (TTS is metered in characters) and
 *     reset at a calendar boundary.
 *   - `tierRateLimitMiddleware` — the per-minute AI burst limit, sized by the
 *     student's plan (Free / Pro / Max).
 */
import { limitsFor } from './plans.js';

type Bucket = { count: number; resetAt: number };

const buckets = new Map<string, Bucket>();
const DEFAULT_LIMIT  = 60;    // calls per window
const DEFAULT_WINDOW = 60_000; // 1 minute in ms

export interface RateLimitResult {
  allowed:    boolean;
  remaining:  number;
  resetAtMs:  number;
}

export function rateLimit(
  key:        string,
  limit:      number = DEFAULT_LIMIT,
  windowMs:   number = DEFAULT_WINDOW
): RateLimitResult {
  return consumeQuota(key, limit, windowMs, 1);
}

/**
 * Consume `amount` from a windowed bucket. All-or-nothing: if the bucket
 * does not have room for the whole amount, nothing is consumed and the call
 * is refused, so a partial charge can never be left behind.
 */
export function consumeQuota(
  key:        string,
  limit:      number,
  windowMs:   number,
  amount:     number = 1
): RateLimitResult {
  const now = Date.now();
  const bucket = buckets.get(key);

  if (!bucket || now >= bucket.resetAt) {
    if (amount > limit) {
      return { allowed: false, remaining: 0, resetAtMs: now + windowMs };
    }
    buckets.set(key, { count: amount, resetAt: now + windowMs });
    return { allowed: true, remaining: limit - amount, resetAtMs: now + windowMs };
  }

  if (bucket.count + amount > limit) {
    return { allowed: false, remaining: Math.max(0, limit - bucket.count), resetAtMs: bucket.resetAt };
  }

  bucket.count += amount;
  return { allowed: true, remaining: limit - bucket.count, resetAtMs: bucket.resetAt };
}

/** How much of a bucket has been used in its current window. */
export function quotaUsed(key: string): number {
  const bucket = buckets.get(key);
  if (!bucket || Date.now() >= bucket.resetAt) return 0;
  return bucket.count;
}

/**
 * Drop buckets. Tests call this between cases; production never needs it.
 * With a prefix, only keys starting with it are dropped (e.g. 'ai:' clears the
 * per-minute burst buckets without touching the monthly quota).
 */
export function resetRateLimits(prefix?: string): void {
  if (!prefix) { buckets.clear(); return; }
  for (const key of [...buckets.keys()]) {
    if (key.startsWith(prefix)) buckets.delete(key);
  }
}

function utcDay(d: Date): string {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}
function utcMonth(d: Date): string {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}
function msUntilDayEnd(now = Date.now()): number {
  const d = new Date(now);
  const next = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
  return Math.max(1, next - now);
}
function msUntilMonthEnd(now = Date.now()): number {
  const d = new Date(now);
  const next = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
  return Math.max(1, next - now);
}

/** Key for a daily quota bucket (resets at UTC midnight). */
export function dailyKey(kind: string, userId: string, now = Date.now()): string {
  return `q:d:${kind}:${userId}:${utcDay(new Date(now))}`;
}
/** Key for a monthly quota bucket (resets on the 1st, UTC). */
export function monthlyKey(kind: string, userId: string, now = Date.now()): string {
  return `q:m:${kind}:${userId}:${utcMonth(new Date(now))}`;
}

export function consumeDailyQuota(
  kind: string, userId: string, limit: number, amount = 1
): RateLimitResult {
  return consumeQuota(dailyKey(kind, userId), limit, msUntilDayEnd(), amount);
}

export function consumeMonthlyQuota(
  kind: string, userId: string, limit: number, amount = 1
): RateLimitResult {
  return consumeQuota(monthlyKey(kind, userId), limit, msUntilMonthEnd(), amount);
}

/** How much of today's quota has been used. */
export function dailyUsed(kind: string, userId: string): number {
  return quotaUsed(dailyKey(kind, userId));
}
/** How much of this month's quota has been used. */
export function monthlyUsed(kind: string, userId: string): number {
  return quotaUsed(monthlyKey(kind, userId));
}

/** Hono middleware factory. */
export function rateLimitMiddleware(limit = DEFAULT_LIMIT, windowMs = DEFAULT_WINDOW) {
  return async (c: any, next: any) => {
    const user = c.get('user');
    if (!user) return next(); // requireAuth will handle; this is defense-in-depth.
    const result = rateLimit(user.id, limit, windowMs);
    c.header('X-RateLimit-Limit',     String(limit));
    c.header('X-RateLimit-Remaining', String(result.remaining));
    c.header('X-RateLimit-Reset',     String(Math.floor(result.resetAtMs / 1000)));
    if (!result.allowed) {
      return c.json({
        error: 'Rate limit exceeded. Slow down.',
        retryAfter: result.resetAtMs,
        retryAfterMs: Math.max(0, result.resetAtMs - Date.now()),
      }, 429);
    }
    await next();
  };
}

/**
 * Per-minute burst limit sized by the student's effective plan.
 *
 * Free gets 10 AI requests a minute, Pro 60, Max 120. The plan's monthly
 * quota is enforced separately by `requireAI`; this only stops a runaway
 * client from hammering the provider.
 */
export function tierRateLimitMiddleware() {
  return async (c: any, next: any) => {
    const user = c.get('user');
    if (!user) return next();
    const limits = limitsFor(user.effectiveTier ?? user.tier);
    const limit = limits.aiPerMinute;
    const result = rateLimit(`ai:${user.id}`, limit, DEFAULT_WINDOW);
    c.header('X-RateLimit-Limit',     String(limit));
    c.header('X-RateLimit-Remaining', String(result.remaining));
    c.header('X-RateLimit-Reset',     String(Math.floor(result.resetAtMs / 1000)));
    if (!result.allowed) {
      return c.json({
        error: 'Rate limit exceeded. Slow down.',
        code: 'rate_limit',
        retryAfter: result.resetAtMs,
        retryAfterMs: Math.max(0, result.resetAtMs - Date.now()),
      }, 429);
    }
    await next();
  };
}
