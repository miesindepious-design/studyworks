/**
 * /api/paystack — payments in Naira.
 *
 * Paystack is a Nigerian payment provider. It takes cards, bank transfers
 * and USSD, settles in naira, and is PCI-DSS compliant — which is what a
 * student app in Nigeria needs, because most of its users do not have a
 * card that works with an overseas provider.
 *
 * The flow:
 *   1. POST /checkout      → starts a transaction, returns the hosted URL
 *   2. The student pays on Paystack's page (card, transfer or USSD)
 *   3. GET  /verify        → checks the transaction really was paid
 *   4. POST /webhook       → Paystack tells us when a payment lands
 *
 * The plan is set when the payment is verified. The webhook is the safety
 * net for the case where the student closes the tab before coming back.
 *
 * Two paid plans: Pro and Max. Both have a student price and a regular
 * price, and a monthly or yearly term. The server owns the amounts; the
 * client only shows what /prices returns.
 */
import { Hono } from 'hono';
import { z } from 'zod';
import { zValidator } from '@hono/zod-validator';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { requireAuth } from '../lib/session.js';
import { prisma } from '../lib/prisma.js';

const FRONTEND_URL = process.env.FRONTEND_URL || 'http://localhost:5173';
const PAYSTACK_BASE = 'https://api.paystack.co';

export const paystackRouter = new Hono();

export type PlanKind = 'pro' | 'max';

export function isPaystackConfigured(): boolean {
  return !!process.env.PAYSTACK_SECRET_KEY;
}

function paystackSecret(): string {
  return process.env.PAYSTACK_SECRET_KEY || '';
}

/** The prices, in naira. The server owns them; the client only shows them. */
export function priceFor(plan: 'monthly' | 'yearly', student: boolean, tier: PlanKind = 'pro'): number {
  const env = process.env;
  if (tier === 'max') {
    if (student) {
      if (plan === 'monthly') {
        return Number(
          env.PAYSTACK_STUDENT_MAX_MONTHLY_AMOUNT ?? env.PAYSTACK_MAX_STUDENT_MONTHLY_AMOUNT ?? 4500,
        );
      }
      return Number(
        env.PAYSTACK_STUDENT_MAX_YEARLY_AMOUNT ?? env.PAYSTACK_MAX_STUDENT_YEARLY_AMOUNT ?? 45000,
      );
    }
    if (plan === 'monthly') return Number(env.PAYSTACK_MAX_MONTHLY_AMOUNT ?? 6000);
    return Number(env.PAYSTACK_MAX_YEARLY_AMOUNT ?? 60000);
  }
  if (student) {
    if (plan === 'monthly') return Number(env.PAYSTACK_STUDENT_MONTHLY_AMOUNT ?? 2000);
    return Number(env.PAYSTACK_STUDENT_YEARLY_AMOUNT ?? 20000);
  }
  if (plan === 'monthly') return Number(env.PAYSTACK_PRO_MONTHLY_AMOUNT ?? 3000);
  return Number(env.PAYSTACK_PRO_YEARLY_AMOUNT ?? 25000);
}

/** How long the plan runs for, in months. */
function monthsFor(plan: 'monthly' | 'yearly'): number {
  return plan === 'monthly' ? 1 : 12;
}

function planKind(value: unknown): PlanKind {
  return value === 'max' ? 'max' : 'pro';
}

// ── GET /api/paystack/prices ──────────────────────────────────────────────────
paystackRouter.get('/prices', c => {
  return c.json({
    currency: 'NGN',
    configured: isPaystackConfigured(),
    // Pro
    monthly: priceFor('monthly', false, 'pro'),
    yearly: priceFor('yearly', false, 'pro'),
    studentMonthly: priceFor('monthly', true, 'pro'),
    studentYearly: priceFor('yearly', true, 'pro'),
    // Max
    maxMonthly: priceFor('monthly', false, 'max'),
    maxYearly: priceFor('yearly', false, 'max'),
    maxStudentMonthly: priceFor('monthly', true, 'max'),
    maxStudentYearly: priceFor('yearly', true, 'max'),
  });
});

// ── POST /api/paystack/checkout ───────────────────────────────────────────────
paystackRouter.post('/checkout', requireAuth, zValidator('json', z.object({
  plan:    z.enum(['monthly', 'yearly']),
  student: z.boolean().optional(),
  tier:    z.enum(['pro', 'max']).default('pro'),
})), async c => {
  if (!isPaystackConfigured()) {
    return c.json({ error: 'Payments are not configured on this server yet.' }, 503);
  }

  const user = c.get('user');
  const { plan, student, tier } = c.req.valid('json');

  const dbUser = await prisma.user.findUnique({
    where:  { id: user.id },
    select: { email: true, name: true },
  });

  const amount = priceFor(plan, !!student, tier);
  // Paystack takes kobo.
  const reference = `sw_${Date.now()}_${tier}_${user.id.slice(0, 8)}`.replace(/[^A-Za-z0-9_]/g, '');

  try {
    const res = await fetch(`${PAYSTACK_BASE}/transaction/initialize`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${paystackSecret()}`,
      },
      body: JSON.stringify({
        email: dbUser?.email,
        amount: amount * 100,
        currency: 'NGN',
        reference,
        callback_url: `${FRONTEND_URL}/?checkout=success&reference=${reference}`,
        channels: ['card', 'bank', 'ussd', 'bank_transfer'],
        metadata: {
          userId: user.id,
          plan,
          tier,
          student: student ? 'yes' : 'no',
          custom_fields: [
            { display_name: 'Name', variable_name: 'name', value: dbUser?.name ?? '' },
          ],
        },
      }),
    });

    const data: any = await res.json().catch(() => ({}));
    if (!res.ok || !data?.status || !data?.data?.authorization_url) {
      console.error('[Paystack] initialize failed:', data);
      return c.json({ error: data?.message || 'Could not start the payment.' }, 502);
    }

    return c.json({
      url: data.data.authorization_url,
      reference: data.data.reference,
      amount,
      tier,
    });
  } catch (e) {
    console.error('[Paystack] initialize error:', e);
    return c.json({ error: 'Could not reach the payment provider.' }, 502);
  }
});

// ── GET /api/paystack/verify ──────────────────────────────────────────────────
//
// The student comes back from Paystack's page. Check the transaction really
// was paid, and only then give them the plan.
paystackRouter.get('/verify', requireAuth, zValidator('query', z.object({
  reference: z.string().min(1),
})), async c => {
  if (!isPaystackConfigured()) {
    return c.json({ error: 'Payments are not configured on this server yet.' }, 503);
  }

  const user = c.get('user');
  const { reference } = c.req.valid('query');

  try {
    const res = await fetch(`${PAYSTACK_BASE}/transaction/verify/${encodeURIComponent(reference)}`, {
      headers: { Authorization: `Bearer ${paystackSecret()}` },
    });
    const data: any = await res.json().catch(() => ({}));
    const status = data?.data?.status;
    const amount = Number(data?.data?.amount ?? 0) / 100;
    const metadata = data?.data?.metadata ?? {};
    const plan = metadata.plan === 'yearly' ? 'yearly' : 'monthly';
    const tier = planKind(metadata.tier);

    if (status !== 'success') {
      return c.json({ ok: false, status: status || 'unknown', amount });
    }

    // The transaction must belong to this account.
    if (metadata.userId && metadata.userId !== user.id) {
      return c.json({ error: 'That payment belongs to another account.' }, 403);
    }

    await grantPlan(user.id, tier, plan);

    return c.json({ ok: true, status, amount, plan, tier });
  } catch (e) {
    console.error('[Paystack] verify error:', e);
    return c.json({ error: 'Could not check the payment.' }, 502);
  }
});

/** Give the account the plan it paid for. */
async function grantPlan(userId: string, tier: PlanKind, plan: 'monthly' | 'yearly') {
  const months = monthsFor(plan);
  const periodEnd = new Date();
  periodEnd.setMonth(periodEnd.getMonth() + months);
  await prisma.user.update({
    where: { id: userId },
    data: {
      tier: tier === 'max' ? 'MAX' : 'PRO',
      stripePriceId: `paystack:${tier}:${plan}`,
      stripeCurrentPeriodEnd: periodEnd,
    },
  });
}

// ── POST /api/paystack/webhook ────────────────────────────────────────────────
//
// Paystack tells us when a payment lands. The body is signed with the
// secret key: HMAC-SHA512 over the raw body, compared in constant time.
paystackRouter.post('/webhook', async c => {
  if (!isPaystackConfigured()) {
    return c.json({ error: 'Payments are not configured on this server yet.' }, 503);
  }

  const rawBody = await c.req.text();
  const signature = c.req.header('x-paystack-signature');
  const secret = paystackSecret();

  if (signature) {
    const expected = createHmac('sha512', secret).update(rawBody).digest('hex');
    const a = Buffer.from(expected, 'utf8');
    const b = Buffer.from(signature, 'utf8');
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      console.error('[Paystack webhook] signature mismatch');
      return c.json({ error: 'Invalid signature' }, 401);
    }
  }

  let event: any;
  try { event = JSON.parse(rawBody); } catch { return c.json({ error: 'Bad payload' }, 400); }

  if (event?.event === 'charge.success') {
    const data = event.data ?? {};
    const userId = data?.metadata?.userId;
    const plan = data?.metadata?.plan === 'yearly' ? 'yearly' : 'monthly';
    const tier = planKind(data?.metadata?.tier);
    if (userId) {
      try {
        await grantPlan(userId, tier, plan);
      } catch (e) {
        console.error('[Paystack webhook] could not grant the plan:', e);
      }
    }
  }

  return c.json({ received: true });
});
