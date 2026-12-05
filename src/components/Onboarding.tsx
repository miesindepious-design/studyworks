import { useState, useEffect, useCallback, useRef } from 'react';

import { IconArrowRight, IconKey, IconSparkles } from './icons';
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
  /** Opens a view — used when the student clicks the feature being explained. */
  onNavigate?: (view: View) => void;
}

export default function Onboarding({
  onComplete, product, onLoadStarterPack, onAISaved, mode = 'firstRun', onHighlight, onNavigate,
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


  // ── The spotlight ──────────────────────────────────────────────────────────
  //
  // The tour darkens the whole screen and cuts a hole over the feature it is
  // talking about, so that feature is the only thing that is lit. The hole is
  // measured from the real element, so it stays put when the window changes
  // size and the sidebar collapses.
  const [spot, setSpot] = useState<{ top: number; left: number; width: number; height: number } | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);

  const measure = useCallback(() => {
    const view = current.view;
    if (!view) { setSpot(null); return; }
    const el = document.querySelector<HTMLElement>(`[data-tour-target="${view}"]`);
    if (!el) { setSpot(null); return; }
    let r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) { setSpot(null); return; }
    // A nav entry near the bottom of a phone can be outside the viewport.
    // Bring it into view before measuring the hole, rather than pointing at
    // empty space below the screen.
    if (r.bottom < 0 || r.top > window.innerHeight || r.right < 0 || r.left > window.innerWidth) {
      el.scrollIntoView({ block: 'center', inline: 'nearest' });
      r = el.getBoundingClientRect();
    }
    // A little breathing room around the thing being explained.
    const pad = 6;
    setSpot({
      top: r.top - pad,
      left: r.left - pad,
      width: r.width + pad * 2,
      height: r.height + pad * 2,
    });
  }, [current.view]);

  useEffect(() => {
    measure();
    const onResize = () => measure();
    window.addEventListener('resize', onResize);
    window.addEventListener('scroll', onResize, true);
    // The sidebar can animate or the data can settle a frame later.
    const t = setTimeout(measure, 60);
    const raf = requestAnimationFrame(measure);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('scroll', onResize, true);
      clearTimeout(t);
      cancelAnimationFrame(raf);
    };
  }, [measure, step]);

  /** Clicking the lit feature opens it, and the tour moves on. */
  const openFeature = useCallback(() => {
    if (!current.view) return;
    onNavigate?.(current.view);
    advance();
  }, [advance, current.view, onNavigate]);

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
  //
  // A stage: the app behind is darkened, the feature being explained is lit
  // through a hole, and the card sits next to that hole. Clicking the lit
  // feature opens it and moves the tour on — the tour is a thing you use, not
  // a thing you watch.
  const cardStyle = (() => {
    if (!spot) return undefined;
    const gap = 20;
    const cardWidth = Math.min(380, window.innerWidth - 32);
    const cardHeight = 320;
    // On a phone the card docks to the bottom and scrolls internally. Its
    // actual height varies with wrapped text, so a fixed top cannot be safe.
    if (window.innerWidth < 700) {
      return {
        left: 16,
        bottom: 16,
        width: cardWidth,
        maxHeight: window.innerHeight - 32,
        overflowY: 'auto' as const,
      };
    }
    // Beside the hole when there is room, otherwise below it. Always keep the
    // card itself on screen, including on a narrow phone.
    const right = spot.left + spot.width + gap;
    const fitsRight = right + cardWidth <= window.innerWidth - 16;
    const rawLeft = fitsRight ? right : Math.max(16, spot.left - cardWidth - gap);
    const left = Math.max(16, Math.min(rawLeft, window.innerWidth - cardWidth - 16));
    let top = spot.top + spot.height / 2 - cardHeight / 2;
    top = Math.max(16, Math.min(top, window.innerHeight - cardHeight - 16));
    return { left, top, width: cardWidth };
  })();

  const Icon = current.icon;

  return (
    <div className="tour-stage" ref={stageRef}>
      {/* The hole. Its spread shadow darkens everything else on the screen. */}
      {spot && (
        <button
          type="button"
          className="tour-hole"
          style={{ top: spot.top, left: spot.left, width: spot.width, height: spot.height }}
          onClick={openFeature}
          aria-label={current.view ? `Open ${current.title}` : undefined}
          title={current.view ? 'Click to open it' : undefined}
        />
      )}
      {!spot && (
        <div className="tour-scrim" onClick={skip} aria-hidden="true" />
      )}

      {/* The card. */}
      <div className="tour-card" style={cardStyle}>
        <div className="tour-card-top">
          <span className="tour-count">
            {step + 1} of {STEPS.length}
          </span>
          <button
            type="button"
            className="tour-close"
            onClick={skip}
            aria-label={isTour ? 'Close the tour' : 'Skip the tour'}
            title={isTour ? 'Close the tour' : 'Skip the tour'}
          >
            {isTour ? 'Close' : 'Skip'}
          </button>
        </div>

        <div className="sw-tour-bar" role="presentation">
          <span className="sw-tour-bar-fill" style={{ width: `${((step + 1) / STEPS.length) * 100}%` }} />
        </div>

        <div className="tour-icon" aria-hidden="true"><Icon size={20} /></div>

        <h2 className="sw-tour-title">{current.title}</h2>
        <p className="sw-tour-body">{current.body}</p>

        {current.where && <p className="sw-tour-where">{current.where}</p>}
        {current.note && <p className="sw-tour-note">{current.note}</p>}

        <div className="tour-chips">
          {current.chips.map(f => (
            <span className="tour-chip" key={f.label}>
              <f.icon size={13} />
              {f.label}
            </span>
          ))}
        </div>

        <div className="sw-tour-foot">
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={back}
            disabled={step === 0}
          >
            Back
          </button>
          {current.view && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={openFeature}
            >
              Open it
            </button>
          )}
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={advance}
          >
            {isLast ? (isTour ? 'Finish' : 'Continue') : 'Next'}
            {!isLast && <IconArrowRight size={13} />}
          </button>
        </div>

        <p className="tour-hint">
          {current.view
            ? 'Click the lit feature to open it, or press the arrow keys.'
            : 'Press the arrow keys to move, or Esc to skip.'}
        </p>

        {isLast && onLoadStarterPack && (
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            style={{ width: '100%', marginTop: '0.5rem' }}
            onClick={() => { onLoadStarterPack(); skip(); }}
          >
            <IconSparkles size={15} /> Load exam-prep starter pack
          </button>
        )}
      </div>
    </div>
  );
}
