import { useState, useEffect, useCallback } from 'react';

import { IconKey, IconSparkles } from './icons';
import type { ProductProfile } from '../config/product';
import { WELCOME_STEPS } from '../config/welcome';
import type { View } from '../config/nav';
import { fetchAISettings } from '../api/ai';
import AIKeySetup from './AIKeySetup';

interface OnboardingProps {
  onComplete: () => void;
  product?: ProductProfile;
  onLoadStarterPack?: () => void;
  /** Refresh the AI config after the user connects their key. */
  onAISaved?: () => void;
  /**
   * 'firstRun' is the account's first time here: the tour, then the AI key.
   * 'tour' is the tour on its own — taken again from Settings, with no
   * account setup to do.
   */
  mode?: 'firstRun' | 'tour';
  /** Called with the sidebar entry the current step is about. */
  onHighlight?: (view: View | undefined) => void;
}

export default function Onboarding({
  onComplete, product, onLoadStarterPack, onAISaved, mode = 'firstRun', onHighlight,
}: OnboardingProps) {
  const name     = product?.name ?? 'StudyWorks';
  const [step, setStep] = useState(0);
  const isTour   = mode === 'tour';

  // Final phase: the registration-time "connect your AI key" step. Every new
  // user is prompted for their Google AI Studio API key here — even those who
  // skipped the marketing carousel.
  const [aiPhase, setAiPhase]   = useState(false);
  // The server already holds a key for this account (e.g. signing in on a
  // second device) — then the key step is not needed.
  const [aiDone, setAiDone]     = useState(false);

  useEffect(() => {
    fetchAISettings().then(s => {
      if (s && (s.hasOwnKey || s.serverManaged)) setAiDone(true);
    }).catch(() => {});
  }, []);

  // The tour itself — one screen per group of features.
  const STEPS = WELCOME_STEPS;

  const current = STEPS[step];
  const isLast  = step === STEPS.length - 1;

  const finish = useCallback(() => { onComplete(); }, [onComplete]);

  /**
   * Move to the AI key step — or straight out when no key step is needed.
   * The tour on its own (taken again from Settings) never asks for a key:
   * the account already has one, or has decided not to.
   */
  const enterAiPhase = useCallback(() => {
    if (isTour || aiDone) { finish(); return; }
    setAiPhase(true);
  }, [aiDone, finish, isTour]);

  const advance = useCallback(() => {
    if (aiPhase) return;             // the key step is button-driven
    if (isLast) { enterAiPhase(); return; }
    setStep(s => s + 1);
  }, [aiPhase, isLast, enterAiPhase]);

  /** Back — the tour can be read in either direction. */
  const back = useCallback(() => {
    if (aiPhase) return;
    setStep(s => Math.max(0, s - 1));
  }, [aiPhase]);

  // "Skip" on the tour still lands on the AI key step — every new user is
  // prompted for their API key, they just skip the tour.
  const skip = useCallback(() => {
    if (aiPhase) { finish(); return; }
    enterAiPhase();
  }, [aiPhase, finish, enterAiPhase]);

  // Point the sidebar at whatever this step is about.
  useEffect(() => {
    onHighlight?.(current.view);
  }, [current.view, onHighlight]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const typing = !!t && ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName);
      if (aiPhase) {
        if (e.key === 'Escape' && !typing) { e.preventDefault(); finish(); }
        return; // no arrow/space navigation while the form is on screen
      }
      if (e.key === 'ArrowRight' || e.key === ' ') { if (!typing) { e.preventDefault(); advance(); } }
      if (e.key === 'ArrowLeft') { if (!typing) { e.preventDefault(); back(); } }
      if (e.key === 'Escape') { e.preventDefault(); skip(); }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [advance, back, skip, finish, aiPhase]);

  const handleKeySaved = useCallback(() => {
    onAISaved?.();
    finish();
  }, [onAISaved, finish]);

  // ── AI key step ──────────────────────────────────────────────────────────
  if (aiPhase) {
    return (
      <div className="modal-backdrop">
      <div className="modal-panel" style={{
        maxWidth: '600px', width: '100%', position: 'relative',
        maxHeight: '90vh', overflowY: 'auto',   // the key step is tall — let it scroll, never clip
      }}>
        <div style={{ padding: '1.5rem 1.75rem 1.25rem', textAlign: 'center' }}>
        <div style={{
          fontSize: '2.75rem', marginBottom: '0.75rem',
          animation: 'pop 0.5s ease both', display: 'inline-block',
          alignSelf: 'center', pointerEvents: 'none',
        }}><IconKey size={15} /></div>

          <div style={{ marginBottom: '1.25rem' }}>
            {/* The key is the last step of the tour, so the bar is full. */}
            <div className="sw-tour-bar" style={{ marginBottom: '0.625rem' }}>
              <span className="sw-tour-bar-fill" style={{ width: '100%' }} />
            </div>
            <p className="text-xs text-muted">Last step · connect your AI</p>
          </div>

          <h2 style={{
            fontSize: '1.5rem', fontWeight: 800, marginBottom: '0.5rem',
            letterSpacing: '-0.02em', textAlign: 'center',
          }}>
            Connect your AI
          </h2>
          <p className="text-muted" style={{ textAlign: 'center', marginBottom: '1.5rem', fontSize: '0.9375rem' }}>
            One free key gives you every AI feature in {name}.
          </p>

          <AIKeySetup onSaved={handleKeySaved} onSkip={finish} />

          <button
            className="btn btn-ghost btn-sm"
            onClick={() => { onLoadStarterPack?.(); finish(); }}
            style={{ width: '100%', marginTop: '1rem' }}
          >
            <IconSparkles size={15} /> Skip & load exam-prep starter pack
          </button>
        </div>
      </div>
    </div>
    );
  }

  // ── The tour ──────────────────────────────────────────────────────────────
  return (
    <div className="modal-backdrop sw-tour-backdrop">
      <div className="modal-panel sw-tour-panel" style={{ maxWidth: '560px', textAlign: 'center', position: 'relative' }}>

        <button
          className="btn btn-ghost btn-sm sw-tour-close"
          onClick={skip}
          aria-label={isTour ? 'Close the tour' : 'Skip the tour'}
          title={isTour ? 'Close the tour' : 'Skip the tour'}
        >
          {isTour ? 'Close' : 'Skip'}
        </button>

        <div style={{
          marginBottom: '1rem',
          animation: 'pop 0.5s ease both',
          display: 'inline-block',
          alignSelf: 'center',
          pointerEvents: 'none',
          color: 'var(--accent)',
        }}>
          <current.icon size={48} strokeWidth={1.4} />
        </div>

        <div style={{ marginBottom: '1.25rem' }}>
          <div className="sw-tour-bar" role="presentation">
            <span className="sw-tour-bar-fill" style={{ width: `${((step + 1) / STEPS.length) * 100}%` }} />
          </div>
          <p className="text-xs text-muted" style={{ marginTop: '0.5rem' }}>
            Step {step + 1} of {STEPS.length}
          </p>
        </div>

        <h2 className="sw-tour-title" style={{ animation: 'slideUp 0.3s ease both' }}>
          {current.title}
        </h2>
        <p className="sw-tour-body" style={{ animation: 'slideUp 0.3s 0.05s ease both' }}>
          {current.body}
        </p>

        {current.where && (
          <p className="sw-tour-where" style={{ animation: 'slideUp 0.3s 0.08s ease both' }}>
            {current.where}
          </p>
        )}
        {current.note && (
          <p className="sw-tour-note" style={{ animation: 'slideUp 0.3s 0.1s ease both' }}>
            {current.note}
          </p>
        )}

        <div className="grid" style={{
          gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))',
          gap: '0.5rem', margin: '1.25rem 0',
          animation: 'slideUp 0.3s 0.12s ease both',
        }}>
          {current.chips.map(f => (
            <div
              key={f.label}
              className="stat-card"
              style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-start', gap: '0.5rem', padding: '0.625rem 0.75rem' }}
            >
              <f.icon size={16} />
              <span className="text-xs" style={{ fontWeight: 600, color: 'var(--text-2)', lineHeight: 1.3, textAlign: 'left' }}>
                {f.label}
              </span>
            </div>
          ))}
        </div>

        <div className="sw-tour-foot">
          <button
            className="btn btn-ghost btn-sm"
            onClick={back}
            disabled={step === 0}
            style={{ animation: 'slideUp 0.3s 0.15s ease both' }}
          >
            Back
          </button>
          <button
            className="btn btn-primary btn-lg"
            style={{ flex: 1, animation: 'slideUp 0.3s 0.15s ease both' }}
            onClick={advance}
          >
            {isLast ? (isTour ? 'Finish' : 'Continue') : 'Next'}
          </button>
        </div>

        <p className="text-xs text-muted" style={{ marginTop: '0.75rem', animation: 'slideUp 0.3s 0.2s ease both' }}>
          Press <kbd style={{ padding: '0.1rem 0.4rem', background: 'var(--surface-2)', border: '1px solid var(--border)', borderRadius: 'var(--radius-sm)', fontFamily: 'inherit', fontSize: '0.8rem' }}>&rarr;</kbd> or <kbd style={{ padding: '0.1rem 0.4rem', background: 'var(--surface-2)', border: '1px solid var(--border)', borderRadius: 'var(--radius-sm)', fontFamily: 'inherit', fontSize: '0.8rem' }}>Space</kbd> to continue &middot; <kbd style={{ padding: '0.1rem 0.3rem', background: 'var(--surface-2)', border: '1px solid var(--border)', borderRadius: 'var(--radius-sm)', fontFamily: 'inherit', fontSize: '0.8rem' }}>Esc</kbd> to skip
        </p>

        {isLast && onLoadStarterPack && (
          <button
            className="btn btn-ghost btn-sm"
            style={{ width: '100%', marginTop: '0.75rem', animation: 'slideUp 0.3s 0.25s ease both' }}
            onClick={() => { onLoadStarterPack(); skip(); }}
          >
            <IconSparkles size={15} /> Load exam-prep starter pack
          </button>
        )}
      </div>
    </div>
  );
}
