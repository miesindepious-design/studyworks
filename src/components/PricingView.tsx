/**
 * PricingView — shows Free / Pro cards.
 *
 * The prices are in naira and the payment is taken by Paystack, a Nigerian
 * provider: card, bank transfer or USSD, settled in naira. The student
 * leaves for Paystack's page to pay and comes back to a verified plan.
 *
 * If the server has not been given a Paystack key, the upgrade button says
 * so instead of failing.
 */

import { useState, useEffect } from 'react';
import { createPaystackCheckout, formatNaira, getPrices, verifyPaystackPayment, type NairaPrices } from '../api/billing';

import { IconArrowRight, IconBriefcase, IconCap, IconCheck, IconCompass, IconGem, IconParty, IconStar } from '../components/icons';
type Tier = 'free' | 'pro';
type Billing = 'monthly' | 'yearly';
type UserType = 'student' | 'regular';

interface PricingViewProps {
  currentTier: Tier;
  onCheckoutResult: (result: 'success' | 'cancel') => void;
  addToast: (message: string, type?: 'success' | 'error' | 'info') => void;
}

const FREE_FEATURES = [
  '50 items total (notes + contacts + flashcards)',
  '20 AI summaries / month',
  '1 personal note per item (200 chars)',
  '3 highlights per item',
  '1 default folder',
  'Basic text search',
  'JSON export',
  '100 MB browser storage',
  'Community support',
];

const FREE_MISSING = [
  'File uploads',
  'Browser extension',
  'Email-to-save',
];

const PRO_FEATURES = [
  { label: 'Unlimited items',                         built: true  },
  { label: 'Unlimited AI summaries & flashcards',     built: true  },
  { label: 'Unlimited personal notes (rich text)',    built: true  },
  { label: 'Unlimited highlights',                    built: true  },
  { label: 'Unlimited folders + smart folders',       built: true  },
  { label: 'File uploads — PDF, images, audio',       built: true  },
  { label: 'Auto-generate flashcards from notes',     built: true  },
  { label: 'Auto-generate practice questions',        built: true  },
  { label: 'Spaced repetition (SM-2 algorithm)',      built: true  },
  { label: 'Smart Q&A — "Ask your brain"',            built: true  },
  { label: 'Related notes auto-detection',            built: true  },
  { label: 'Saved searches',                          built: true  },
  { label: 'Semantic search (AI re-ranking)',         built: true  },
  { label: 'Custom AI prompts',                       built: true  },
  { label: 'Weekly AI study insights',                built: true  },
  { label: 'Note-to-note linking ([[Title]] syntax)', built: true  },
  { label: 'Export JSON + PDF',                       built: true  },
  { label: 'Bulk delete notes, cards & contacts',     built: true  },
  { label: 'Flashcard statistics dashboard',          built: true  },
  { label: 'Browser notifications + reminders',       built: true  },
  { label: 'Offline support (PWA)',                   built: true  },
  { label: 'Browser extension',                       built: false },
  { label: 'Email-to-save',                           built: false },
  { label: 'Save Twitter / YouTube',                  built: false },
  { label: 'Share folders with others',               built: false },
  { label: 'Cloud sync',                              built: false },
  { label: 'Email support (48 h)',                    built: false },
];

const ROADMAP = [
  {
    phase: 'Phase 1',
    subtitle: 'While in school · 0–6 months',
    color: 'var(--accent)',
    items: ['All current features shipped', 'Target: 50 paying users', '~₦380,000 / mo MRR', 'Reddit, campus clubs, word of mouth'],
  },
  {
    phase: 'Phase 2',
    subtitle: 'Post-graduation · 6–24 months',
    color: 'var(--accent-2)',
    items: ['Browser extension', 'Mobile app (iOS & Android)', 'Notion, Google Drive, Twitter integrations', 'Target: 200–500 users', '₦2.4m–9m MRR'],
  },
];

export default function PricingView({ currentTier, onCheckoutResult, addToast }: PricingViewProps) {
  const [billing, setBilling]   = useState<Billing>('monthly');
  const [userType, setUserType] = useState<UserType>('student');
  const [checkoutLoading, setCheckoutLoading] = useState(false);
  const [prices, setPrices] = useState<NairaPrices | null>(null);

  // The prices, in naira. The server owns them.
  useEffect(() => {
    getPrices()
      .then(setPrices)
      .catch(err => {
        console.warn('[Pricing] Failed to load prices:', err);
        setPrices(null);
      });
  }, []);

  const price = prices
    ? formatNaira(
        billing === 'monthly'
          ? (userType === 'student' ? prices.studentMonthly : prices.monthly)
          : (userType === 'student' ? prices.studentYearly : prices.yearly),
      )
    : '—';
  const priceSub = billing === 'monthly' ? '/month' : '/year';

  // The saving is purchase information, so derive it from the prices that
  // came back from the server rather than advertising a fixed percentage.
  const monthlyForAudience = userType === 'student' ? prices?.studentMonthly : prices?.monthly;
  const yearlyForAudience = userType === 'student' ? prices?.studentYearly : prices?.yearly;
  const yearlyDiscount = monthlyForAudience && yearlyForAudience
    ? Math.max(0, Math.round((1 - yearlyForAudience / (monthlyForAudience * 12)) * 100))
    : 0;

  const handleUpgrade = async () => {
    if (!prices) {
      addToast('Loading payment options…', 'info');
      return;
    }
    if (!prices.configured) {
      addToast('Payments are not switched on yet. Set PAYSTACK_SECRET_KEY in server .env.', 'error');
      return;
    }
    setCheckoutLoading(true);
    try {
      const url = await createPaystackCheckout(billing, userType === 'student');
      window.location.href = url;
    } catch (err: any) {
      addToast(`Could not start the payment: ${err.message}`, 'error');
      setCheckoutLoading(false);
    }
  };

  // True once the server says payments are switched on. Until the fetch
  // comes back, treat it as unknown and show a loading state.
  const paymentsConfigured = prices ? prices.configured : null;

  return (
    <div style={{ maxWidth: 980, margin: '0 auto' }}>
      {/* Header */}
      <div className="page-header" style={{ flexDirection: 'column', alignItems: 'center', textAlign: 'center', marginBottom: '1.5rem' }}>
        <div>
          <span className="sw-label">Account</span>
          <h2>Simple, honest pricing</h2>
          <p className="text-sm text-muted">Start free, upgrade when you're ready.</p>
        </div>
      </div>

      {/* Billing toggle */}
      <div style={{ display: 'flex', justifyContent: 'center', marginBottom: '2rem' }}>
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
      </div>

      {/* Plan cards */}
      <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(min(340px, 100%), 1fr))', marginBottom: '3rem', alignItems: 'start' }}>

        {/* Free card */}
        <div className="card" style={{ border: currentTier === 'free' ? '2px solid var(--accent)' : '1px solid var(--border)' }}>
          {currentTier === 'free' && (
            <span className="tag primary" style={{ marginBottom: '0.75rem', display: 'inline-flex' }}>Current plan</span>
          )}
          <h3 style={{ fontSize: '1.25rem', fontWeight: 800, marginBottom: '0.25rem' }}>Free</h3>
          <p className="text-sm text-muted" style={{ marginBottom: '1.25rem' }}>Free with usage limits, Pro without them</p>

          <div style={{ marginBottom: '1.5rem' }}>
            <span style={{ fontSize: '2.5rem', fontWeight: 900 }}>{formatNaira(0)}</span>
            <span className="text-muted"> / forever</span>
          </div>

          <p className="text-xs" style={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--text-3)', marginBottom: '0.75rem' }}>What you get</p>
          <ul style={{ listStyle: 'none', padding: 0, marginBottom: '0.75rem', display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
            {FREE_FEATURES.map(f => (
              <li key={f} className="text-sm" style={{ display: 'flex', gap: '0.5rem', alignItems: 'flex-start' }}>
                <span style={{ color: 'var(--success)', flexShrink: 0 }}></span>{f}
              </li>
            ))}
          </ul>
          <ul style={{ listStyle: 'none', padding: 0, marginBottom: '1.5rem', display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
            {FREE_MISSING.map(f => (
              <li key={f} className="text-sm text-muted" style={{ display: 'flex', gap: '0.5rem', alignItems: 'flex-start' }}>
                <span style={{ flexShrink: 0 }}></span>{f}
              </li>
            ))}
          </ul>

          {currentTier === 'free' ? (
            <button className="btn btn-secondary w-full" style={{ width: '100%' }} disabled>Current Plan</button>
          ) : (
            <p className="text-sm text-muted" style={{ margin: 0 }}>
              Pro is active on your account. Billing is handled by your payment provider.
            </p>
          )}
        </div>

        {/* Pro card */}
        <div className="card elevated" style={{ border: '2px solid var(--accent)', position: 'relative', overflow: 'visible' }}>
          {/* Recommended pill */}
          <div style={{ position: 'absolute', top: '-13px', left: '50%', transform: 'translateX(-50%)', background: 'var(--sw-accent)', color: 'var(--sw-accent-ink)', padding: '3px 12px', borderRadius: 'var(--sw-r-full)', fontSize: '0.6875rem', fontWeight: 700, whiteSpace: 'nowrap', zIndex: 2, boxShadow: '0 2px 8px -2px color-mix(in srgb, var(--sw-accent) 55%, transparent)' }}>
           <IconStar size={15} /> Recommended
          </div>
          {currentTier === 'pro' && (
            <span className="tag primary" style={{ marginBottom: '0.75rem', display: 'inline-flex' }}>Current plan</span>
          )}

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.25rem' }}>
            <h3 style={{ fontSize: '1.25rem', fontWeight: 800 }}><IconGem size={15} />Pro</h3>
            {/* Student / Regular toggle */}
            <div style={{ display: 'inline-flex', background: 'var(--surface-2)', borderRadius: 'var(--radius)', padding: '3px', gap: '2px' }}>
              {(['student', 'regular'] as const).map(u => (
                <button
                  key={u}
                  type="button"
                  onClick={() => setUserType(u)}
                  aria-label={u === 'student' ? 'Student pricing' : 'Regular pricing'}
                  aria-pressed={userType === u}
                  title={u === 'student' ? 'Student pricing' : 'Regular pricing'}
                  style={{ padding: '0.2rem 0.6rem', borderRadius: 'var(--radius-sm)', border: 'none', fontSize: '0.75rem', fontWeight: 600, cursor: 'pointer', background: userType === u ? 'var(--accent)' : 'transparent', color: userType === u ? '#fff' : 'var(--text-3)', transition: 'all var(--transition)' }}
                >
                  {u === 'student' ? <IconCap size={15} /> : <IconBriefcase size={15} />}
                </button>
              ))}
            </div>
          </div>
          <p className="text-sm text-muted" style={{ marginBottom: '1.25rem' }}>Everything serious learners need to master their knowledge</p>

          <div style={{ marginBottom: billing === 'yearly' ? '0.25rem' : '1.5rem' }}>
            <span style={{ fontSize: '2.5rem', fontWeight: 900 }}>{price}</span>
            <span className="text-muted">{priceSub}</span>
          </div>
          {billing === 'yearly' && yearlyDiscount > 0 && <p style={{ color: 'var(--success)', fontWeight: 700, fontSize: '0.8125rem', marginBottom: '1.25rem' }}><IconParty size={15} />Save {yearlyDiscount}% vs monthly</p>}

          <p className="text-xs" style={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--text-3)', marginBottom: '0.75rem' }}>Everything in Free, plus</p>
          <ul style={{ listStyle: 'none', padding: 0, marginBottom: '1.75rem', display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
            {PRO_FEATURES.filter(f => f.built).map(f => (
              <li key={f.label} className="text-sm" style={{ display: 'flex', gap: '0.5rem', alignItems: 'flex-start' }}>
                <span style={{ color: 'var(--success)', flexShrink: 0 }}><IconCheck size={15} /></span>{f.label}
              </li>
            ))}
          </ul>
          <p className="text-xs" style={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--text-3)', marginBottom: '0.625rem' }}>Coming soon</p>
          <ul style={{ listStyle: 'none', padding: 0, marginBottom: '1.75rem', display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
            {PRO_FEATURES.filter(f => !f.built).map(f => (
              <li key={f.label} className="text-sm text-muted" style={{ display: 'flex', gap: '0.5rem', alignItems: 'flex-start' }}>
                <span style={{ flexShrink: 0 }}><IconArrowRight size={15} /></span>{f.label}
              </li>
            ))}
          </ul>

          {currentTier === 'pro' ? (
            <button className="btn btn-primary" style={{ width: '100%' }} disabled>Current Plan</button>
          ) : paymentsConfigured === false ? (
            <>
              <button className="btn btn-primary" style={{ width: '100%' }} disabled>Upgrade to Pro →</button>
              <p className="text-xs text-muted" style={{ textAlign: 'center', marginTop: '0.5rem' }}>
                Payments are not switched on yet. Set <code>PAYSTACK_SECRET_KEY</code> in <code>server/.env</code>.
              </p>
            </>
          ) : (
            <button
              className="btn btn-primary btn-lg"
              style={{ width: '100%' }}
              onClick={handleUpgrade}
              disabled={checkoutLoading || paymentsConfigured === null}
            >
              {checkoutLoading ? 'Redirecting…' : paymentsConfigured === null ? 'Loading…' : 'Upgrade to Pro →'}
            </button>
          )}
        </div>
      </div>

      {/* Payment result (success/cancel) — only visible briefly after the payment page */}
      <CheckoutResultHandler onResult={onCheckoutResult} />

      {/* Roadmap */}
      <div>
        <h2 style={{ fontSize: '1.5rem', fontWeight: 800, marginBottom: '1.5rem', textAlign: 'center' }}><IconCompass size={20} /> Roadmap</h2>
        <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(min(340px, 100%), 1fr))' }}>
          {ROADMAP.map(r => (
            <div key={r.phase} className="card" style={{ borderTop: `3px solid ${r.color}` }}>
              <div style={{ marginBottom: '1rem' }}>
                <h3 style={{ fontWeight: 800, color: r.color }}>{r.phase}</h3>
                <p className="text-sm text-muted">{r.subtitle}</p>
              </div>
              <ul style={{ listStyle: 'none', padding: 0, display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                {r.items.map(item => <li key={item} className="text-sm">{item}</li>)}
              </ul>
            </div>
          ))}
        </div>
      </div>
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
