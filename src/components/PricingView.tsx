/**
 * PricingView — shows Free / Pro / Max cards.
 *
 * The prices are in naira and the payment is taken by Paystack, a Nigerian
 * provider: card, bank transfer or USSD, settled in naira. The student
 * leaves for Paystack's page to pay and comes back to a verified plan.
 *
 * What each plan includes lives in `config/plans.ts` — the same table the
 * rest of the app reads to gate features, so the card and the product can
 * never disagree. Every line listed here is a feature that exists today.
 *
 * If the server has not been given a Paystack key, the upgrade buttons say
 * so instead of failing.
 */

import { useState, useEffect, useMemo } from 'react';
import { createPaystackCheckout, formatNaira, getPrices, verifyPaystackPayment, type NairaPrices } from '../api/billing';
import {
  DEFAULT_PRICES, PLAN_FEATURES, PLAN_INCLUDES, PLAN_TAGLINES,
  normalizeTier, type PaidTier, type Tier,
} from '../config/plans';

import { IconBriefcase, IconCap, IconCheck, IconCrown, IconGem, IconParty, IconStar } from '../components/icons';
type Billing = 'monthly' | 'yearly';
type UserType = 'student' | 'regular';

interface PricingViewProps {
  currentTier: Tier | string;
  onCheckoutResult: (result: 'success' | 'cancel') => void;
  addToast: (message: string, type?: 'success' | 'error' | 'info') => void;
}

interface TierPrices {
  studentMonthly: number;
  studentYearly: number;
  monthly: number;
  yearly: number;
}

const PAID_TIERS: PaidTier[] = ['pro', 'max'];

export default function PricingView({ currentTier, onCheckoutResult, addToast }: PricingViewProps) {
  const [billing, setBilling]     = useState<Billing>('monthly');
  const [userType, setUserType]   = useState<UserType>('student');
  const [checkoutTier, setCheckoutTier] = useState<PaidTier | null>(null);
  const [prices, setPrices]       = useState<NairaPrices | null>(null);
  const current = normalizeTier(currentTier);

  // The prices, in naira. The server owns them.
  useEffect(() => {
    getPrices()
      .then(setPrices)
      .catch(err => {
        console.warn('[Pricing] Failed to load prices:', err);
        setPrices(null);
      });
  }, []);

  // Fall back to the documented defaults when the price list has not arrived
  // (or an older server does not send the Max fields yet).
  const table = useMemo<Record<PaidTier, TierPrices>>(() => ({
    pro: {
      studentMonthly: prices?.studentMonthly ?? DEFAULT_PRICES.pro.studentMonthly,
      studentYearly:  prices?.studentYearly  ?? DEFAULT_PRICES.pro.studentYearly,
      monthly:        prices?.monthly        ?? DEFAULT_PRICES.pro.monthly,
      yearly:         prices?.yearly         ?? DEFAULT_PRICES.pro.yearly,
    },
    max: {
      studentMonthly: prices?.maxStudentMonthly ?? DEFAULT_PRICES.max.studentMonthly,
      studentYearly:  prices?.maxStudentYearly  ?? DEFAULT_PRICES.max.studentYearly,
      monthly:        prices?.maxMonthly        ?? DEFAULT_PRICES.max.monthly,
      yearly:         prices?.maxYearly         ?? DEFAULT_PRICES.max.yearly,
    },
  }), [prices]);

  const priceFor = (tier: PaidTier, which: Billing, audience: UserType): number => {
    const t = table[tier];
    if (which === 'monthly') return audience === 'student' ? t.studentMonthly : t.monthly;
    return audience === 'student' ? t.studentYearly : t.yearly;
  };

  const discountFor = (tier: PaidTier): number => {
    const t = table[tier];
    const monthly = userType === 'student' ? t.studentMonthly : t.monthly;
    const yearly = userType === 'student' ? t.studentYearly : t.yearly;
    if (!monthly || !yearly) return 0;
    return Math.max(0, Math.round((1 - yearly / (monthly * 12)) * 100));
  };

  // The top toggle advertises the Pro saving; each paid card shows its own.
  const yearlyDiscount = discountFor('pro');

  const handleUpgrade = async (tier: PaidTier) => {
    if (!prices) {
      addToast('Loading payment options…', 'info');
      return;
    }
    if (!prices.configured) {
      addToast('Payments are not switched on yet. Set PAYSTACK_SECRET_KEY in server .env.', 'error');
      return;
    }
    setCheckoutTier(tier);
    try {
      const url = await createPaystackCheckout(billing, userType === 'student', tier);
      window.location.href = url;
    } catch (err: any) {
      addToast(`Could not start the payment: ${err.message}`, 'error');
      setCheckoutTier(null);
    }
  };

  // True once the server says payments are switched on. Until the fetch
  // comes back, treat it as unknown and show a loading state.
  const paymentsConfigured = prices ? prices.configured : null;

  return (
    <div style={{ maxWidth: 1120, margin: '0 auto' }}>
      {/* Header */}
      <div className="page-header" style={{ flexDirection: 'column', alignItems: 'center', textAlign: 'center', marginBottom: '1.5rem' }}>
        <div>
          <span className="sw-label">Account</span>
          <h2>Simple, honest pricing</h2>
          <p className="text-sm text-muted">Start free, upgrade when you're ready.</p>
        </div>
      </div>

      {/* Billing + audience toggles */}
      <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap', marginBottom: '2rem' }}>
        <div className="sw-tabs">
          {(['monthly', 'yearly'] as const).map(b => (
            <button
              key={b}
              className={`sw-tab${billing === b ? ' active' : ''}`}
              onClick={() => setBilling(b)}
            >
              {b === 'monthly' ? 'Monthly' : <>Yearly {yearlyDiscount > 0 && <span style={{ color: 'var(--success)', fontWeight: 700, fontSize: '0.75rem' }}>−{yearlyDiscount}%</span>}</>}
            </button>
          ))}
        </div>
        <div style={{ display: 'inline-flex', background: 'var(--surface-2)', borderRadius: 'var(--radius)', padding: '3px', gap: '2px' }}>
          {(['student', 'regular'] as const).map(u => (
            <button
              key={u}
              type="button"
              onClick={() => setUserType(u)}
              aria-label={u === 'student' ? 'Student pricing' : 'Regular pricing'}
              aria-pressed={userType === u}
              title={u === 'student' ? 'Student pricing' : 'Regular pricing'}
              style={{ padding: '0.25rem 0.7rem', borderRadius: 'var(--radius-sm)', border: 'none', fontSize: '0.75rem', fontWeight: 600, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '0.3rem', background: userType === u ? 'var(--accent)' : 'transparent', color: userType === u ? '#fff' : 'var(--text-3)', transition: 'all var(--transition)' }}
            >
              {u === 'student' ? <><IconCap size={15} /> Student</> : <><IconBriefcase size={15} /> Regular</>}
            </button>
          ))}
        </div>
      </div>

      {/* Plan cards */}
      <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(300px, 100%), 1fr))', marginBottom: '3rem', alignItems: 'start' }}>

        {/* Free card */}
        <div className="card" style={{ border: current === 'free' ? '2px solid var(--accent)' : '1px solid var(--border)' }}>
          {current === 'free' && (
            <span className="tag primary" style={{ marginBottom: '0.75rem', display: 'inline-flex' }}>Current plan</span>
          )}
          <h3 style={{ fontSize: '1.25rem', fontWeight: 800, marginBottom: '0.25rem' }}>Free</h3>
          <p className="text-sm text-muted" style={{ marginBottom: '1.25rem', minHeight: '2.5em' }}>{PLAN_TAGLINES.free}</p>

          <div style={{ marginBottom: '1.5rem' }}>
            <span style={{ fontSize: '2.5rem', fontWeight: 900 }}>{formatNaira(0)}</span>
            <span className="text-muted"> / forever</span>
          </div>

          <p className="text-xs" style={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--text-3)', marginBottom: '0.75rem' }}>What you get</p>
          <ul style={{ listStyle: 'none', padding: 0, marginBottom: '1.5rem', display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
            {PLAN_FEATURES.free.map(f => (
              <li key={f} className="text-sm" style={{ display: 'flex', gap: '0.5rem', alignItems: 'flex-start' }}>
                <span style={{ color: 'var(--success)', flexShrink: 0 }}><IconCheck size={15} /></span>{f}
              </li>
            ))}
          </ul>

          {current === 'free' ? (
            <button className="btn btn-secondary w-full" style={{ width: '100%' }} disabled>Current plan</button>
          ) : (
            <p className="text-sm text-muted" style={{ margin: 0 }}>
              Your {current === 'max' ? 'Max' : 'Pro'} plan includes everything in Free.
            </p>
          )}
        </div>

        {/* Paid cards: Pro and Max */}
        {PAID_TIERS.map(tier => {
          const isPro = tier === 'pro';
          const isCurrent = current === tier;
          const included = current === 'max' && isPro; // Max includes Pro
          const discount = discountFor(tier);
          const price = formatNaira(priceFor(tier, billing, userType));
          const priceSub = billing === 'monthly' ? '/month' : '/year';
          const title = isPro ? 'Pro' : 'Max';
          const features = PLAN_FEATURES[tier];
          return (
            <div
              key={tier}
              className={`card${isPro ? ' elevated' : ''}`}
              style={{
                border: isCurrent || isPro ? '2px solid var(--accent)' : '2px solid var(--border)',
                position: 'relative',
                overflow: 'visible',
              }}
            >
              {/* Pill */}
              <div style={{
                position: 'absolute', top: '-13px', left: '50%', transform: 'translateX(-50%)',
                background: isPro ? 'var(--sw-accent)' : 'var(--sw-accent-ink)',
                color: isPro ? 'var(--sw-accent-ink)' : 'var(--sw-accent)',
                padding: '3px 12px', borderRadius: 'var(--sw-r-full)', fontSize: '0.6875rem', fontWeight: 700,
                whiteSpace: 'nowrap', zIndex: 2, display: 'inline-flex', alignItems: 'center', gap: '0.25rem',
                boxShadow: '0 2px 8px -2px color-mix(in srgb, var(--sw-accent) 55%, transparent)',
              }}>
                {isPro ? <><IconStar size={13} /> Recommended</> : <><IconCrown size={13} /> Best for groups</>}
              </div>

              {isCurrent && (
                <span className="tag primary" style={{ marginBottom: '0.75rem', display: 'inline-flex' }}>Current plan</span>
              )}

              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.25rem' }}>
                <h3 style={{ fontSize: '1.25rem', fontWeight: 800, display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}>
                  {isPro ? <IconGem size={15} /> : <IconCrown size={15} />}{title}
                </h3>
                {billing === 'yearly' && discount > 0 && (
                  <span style={{ color: 'var(--success)', fontWeight: 700, fontSize: '0.75rem' }}><IconParty size={14} /> −{discount}%</span>
                )}
              </div>
              <p className="text-sm text-muted" style={{ marginBottom: '1.25rem', minHeight: '2.5em' }}>{PLAN_TAGLINES[tier]}</p>

              <div style={{ marginBottom: '1.5rem' }}>
                <span style={{ fontSize: '2.5rem', fontWeight: 900 }}>{price}</span>
                <span className="text-muted">{priceSub}</span>
              </div>

              <p className="text-xs" style={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--text-3)', marginBottom: '0.75rem' }}>
                {PLAN_INCLUDES[tier]}
              </p>
              <ul style={{ listStyle: 'none', padding: 0, marginBottom: '1.75rem', display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                {features.map(f => (
                  <li key={f} className="text-sm" style={{ display: 'flex', gap: '0.5rem', alignItems: 'flex-start' }}>
                    <span style={{ color: 'var(--success)', flexShrink: 0 }}><IconCheck size={15} /></span>{f}
                  </li>
                ))}
              </ul>

              {isCurrent ? (
                <button className="btn btn-primary" style={{ width: '100%' }} disabled>Current plan</button>
              ) : included ? (
                <button className="btn btn-secondary" style={{ width: '100%' }} disabled>Included in Max</button>
              ) : paymentsConfigured === false ? (
                <>
                  <button className="btn btn-primary" style={{ width: '100%' }} disabled>Upgrade to {title} →</button>
                  <p className="text-xs text-muted" style={{ textAlign: 'center', marginTop: '0.5rem' }}>
                    Payments are not switched on yet. Set <code>PAYSTACK_SECRET_KEY</code> in <code>server/.env</code>.
                  </p>
                </>
              ) : (
                <button
                  className={`btn ${isPro ? 'btn-primary btn-lg' : 'btn-primary'}`}
                  style={{ width: '100%' }}
                  onClick={() => handleUpgrade(tier)}
                  disabled={checkoutTier !== null || paymentsConfigured === null}
                >
                  {checkoutTier === tier ? 'Redirecting…' : paymentsConfigured === null ? 'Loading…' : isPro ? 'Upgrade to Pro →' : 'Go Max →'}
                </button>
              )}
            </div>
          );
        })}
      </div>

      {/* Payment result (success/cancel) — only visible briefly after the payment page */}
      <CheckoutResultHandler onResult={onCheckoutResult} />

      <p className="text-xs text-muted" style={{ textAlign: 'center', marginTop: '-1.5rem' }}>
        Prices in naira. Student prices apply to verified students. Cancel anytime.
      </p>
    </div>
  );
}

/**
 * Watches the URL for ?checkout=success|cancel and invokes `onResult` once,
 * then strips the param from the URL so refreshes don't re-fire it.
 * The payment provider redirects here; the parent (App.tsx) uses the
 * signal to re-pull sync so the new tier from the webhook is reflected.
 */
function CheckoutResultHandler({ onResult }: { onResult: (r: 'success' | 'cancel') => void }) {
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const result = params.get('checkout');
    if (result === 'success' || result === 'cancel') {
      const reference = params.get('reference');
      // A naira payment comes back with its reference. Check it really was
      // paid before telling the student it worked.
      if (result === 'success' && reference) {
        verifyPaystackPayment(reference)
          .then(v => onResult(v.ok ? 'success' : 'cancel'))
          .catch(() => onResult('cancel'));
      } else {
        onResult(result);
      }
      // Clean the URL without reloading
      window.history.replaceState({}, '', window.location.pathname);
    }
  }, [onResult]);
  return null;
}
