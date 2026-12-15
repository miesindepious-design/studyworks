/**
 * tier.ts — plan gates and limits for the server.
 *
 * Effective tier = the paid plan (MAX, PRO) OR an active 7-day free trial
 * (which counts as PRO). The trial is started automatically by `requireAuth`
 * on the user's first authenticated request (covers email sign-up AND Google
 * OAuth).
 *
 * What lives here:
 *   - `requireTier(min)` / `requirePro` / `requireMax` — feature gates.
 *   - `requireAI` — the monthly AI action quota, sized by plan.
 *   - `enforceFreeItemLimit` — the Free plan's 50-item cap.
 *
 * Limits come from `lib/plans.ts`, which the client mirrors in
 * `src/config/plans.ts`.
 */
import type { Context, Next } from 'hono';
import { prisma } from './prisma.js';
import { limitsFor, normalizeTier, tierAtLeast, type PlanTier } from './plans.js';
import { consumeMonthlyQuota, monthlyUsed } from './rateLimit.js';

export const TRIAL_DAYS = 7;

export interface TierFields {
  tier: 'FREE' | 'PRO' | 'MAX';
  trialStartsAt?: Date | null;
  trialEndsAt?: Date | null;
}

/** True when the user is inside their 7-day trial window. */
export function isTrialActive(user: Pick<TierFields, 'trialEndsAt'>): boolean {
  return !!user.trialEndsAt && user.trialEndsAt.getTime() > Date.now();
}

/** Paid plan, or Pro while the trial is active. */
export function computeEffectiveTier(user: TierFields): 'FREE' | 'PRO' | 'MAX' {
  const tier = normalizeTier(user.tier);
  if (tier === 'MAX') return 'MAX';
  if (tier === 'PRO') return 'PRO';
  return isTrialActive(user) ? 'PRO' : 'FREE';
}

/** Whole days left in the trial (0 when expired/absent). */
export function trialDaysLeft(trialEndsAt?: Date | null): number {
  if (!trialEndsAt) return 0;
  const ms = trialEndsAt.getTime() - Date.now();
  if (ms <= 0) return 0;
  return Math.ceil(ms / (24 * 60 * 60 * 1000));
}

/**
 * Start the 7-day trial on first login if it has never been started and the
 * user isn't already on a paid plan. Called from requireAuth so it covers
 * every auth path.
 */
export async function ensureTrial(userId: string, user: TierFields): Promise<TierFields> {
  if (normalizeTier(user.tier) !== 'FREE') return user;
  if (user.trialStartsAt) return user; // trial already started (may have expired)

  const now = new Date();
  const ends = new Date(now.getTime() + TRIAL_DAYS * 24 * 60 * 60 * 1000);
  await prisma.user.update({
    where: { id: userId },
    data: { trialStartsAt: now, trialEndsAt: ends },
  });
  return { ...user, trialStartsAt: now, trialEndsAt: ends };
}

const TIER_NAMES: Record<PlanTier, string> = { FREE: 'Free', PRO: 'Pro', MAX: 'Max' };

/**
 * Require at least `min` ('PRO' or 'MAX'). Max includes Pro, Pro includes
 * the trial. A Free user gets a 403 naming the plan they need.
 */
export function requireTier(min: 'PRO' | 'MAX') {
  return async (c: Context, next: Next) => {
    const user = c.get('user');
    const effective = computeEffectiveTier(user);
    if (!tierAtLeast(effective, min)) {
      const needed = TIER_NAMES[min];
      return c.json({
        error: user.trialEndsAt
          ? `Your free trial has ended. This feature requires a ${needed} subscription.`
          : `This feature requires a ${needed} subscription.`,
        requiredTier: min,
        upgradeUrl: '/pricing',
      }, 403);
    }
    await next();
  };
}

export const requirePro = requireTier('PRO');
export const requireMax = requireTier('MAX');

/**
 * True when the user has stored their own provider API key (BYOK) and it is
 * enabled. Mirrors the condition `loadAIConfig` uses to prefer the user's own
 * key over the server-managed fallback, so a "yes" here means AI calls will
 * actually succeed with their key.
 */
export async function hasOwnAIKey(userId: string): Promise<boolean> {
  const settings = await prisma.aISettings.findUnique({
    where: { userId },
    select: { encryptedApiKey: true, enabled: true },
  });
  return !!(settings?.enabled && settings.encryptedApiKey);
}

/**
 * Gate + monthly quota for AI action endpoints.
 *
 * Every plan gets AI: Free 20 actions/month, Pro 1,000, Max 5,000. One action
 * is one call to a thinking endpoint (tutor, summary, flashcards, Q&A…).
 * Voice has its own daily budgets (see routes/ai.ts), so a spoken answer
 * does not eat the monthly action allowance.
 *
 * A student using their own provider key (BYOK) is not counted — they pay
 * their provider directly, and the plan quota is about our key.
 */
export async function requireAI(c: Context, next: Next) {
  const user = c.get('user');
  if (await hasOwnAIKey(user.id)) { await next(); return; }

  const tier = computeEffectiveTier(user);
  const limits = limitsFor(tier);
  const quota = consumeMonthlyQuota('ai', user.id, limits.aiActionsPerMonth);

  c.header('X-AI-Quota-Limit', String(limits.aiActionsPerMonth));
  c.header('X-AI-Quota-Remaining', String(quota.remaining));

  if (!quota.allowed) {
    return c.json({
      error: tier === 'FREE'
        ? `You have used all ${limits.aiActionsPerMonth} AI actions on the Free plan this month. Upgrade to Pro for more.`
        : `You have used all ${limits.aiActionsPerMonth} AI actions this month on the ${TIER_NAMES[tier]} plan.`,
      code: 'ai_quota',
      tier,
      limit: limits.aiActionsPerMonth,
      used: monthlyUsed('ai', user.id),
      resetAtMs: quota.resetAtMs,
      upgradeUrl: '/pricing',
    }, 429);
  }

  await next();
}

/**
 * Enforce the Free plan's item limit (50 total notes + contacts + flashcards).
 * Pro and Max are unlimited. Call at the start of POST routes that create items.
 */
export async function enforceFreeItemLimit(c: Context, userId: string) {
  const user = c.get('user');
  const limit = limitsFor(user.effectiveTier ?? user.tier).items;
  if (limit === null) return null;

  const [notes, contacts, flashcards] = await Promise.all([
    prisma.note.count({ where: { userId } }),
    prisma.contact.count({ where: { userId } }),
    prisma.flashcard.count({ where: { userId } }),
  ]);
  const total = notes + contacts + flashcards;
  if (total >= limit) {
    return c.json({
      error: `Free plan limit: ${limit} items. You have ${total}. Upgrade to Pro for unlimited.`,
      upgradeUrl: '/pricing',
      currentCount: total,
      limit,
    }, 403);
  }
  return null; // allowed
}
