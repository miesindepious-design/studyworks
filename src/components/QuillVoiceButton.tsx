/**
 * QuillVoice — the microphone, always listening.
 *
 * "Quill" wakes Copilot around the app and the tutor on the AI Tutor page.
 * "Hi Tutor" is tutor-only, so the two never answer over each other.
 *
 * The button in the corner shows what the microphone is doing. The colour
 * answers one question — which assistant is listening? — so it is derived in
 * exactly one place (micTone) instead of from a handful of booleans that
 * could disagree with each other.
 */
import { useEffect, useRef, useState } from 'react';

import { IconMic, IconSparkles } from './icons';
import { useQuillVoice, type QuillVoiceStatus, type WakeTarget } from '../hooks/useQuillVoice';

/**
 * What the button should look like.
 *
 * - idle         no assistant chosen; the mic is on, in the brand accent
 * - copilot      Copilot holds the microphone (teal)
 * - tutor        the AI Tutor holds it (violet)
 * - unavailable  the mic cannot hear; shown in red with a slash
 */
export type MicTone = 'idle' | 'copilot' | 'tutor' | 'unavailable';

export function micTone(status: QuillVoiceStatus, target: WakeTarget | null): MicTone {
  if (status === 'unavailable') return 'unavailable';
  // Nothing is listening, so no assistant can be. This is what used to leave
  // the button teal after the microphone had already stopped working.
  if (status === 'off' || status === 'starting') return 'idle';
  if (target === 'assistant') return 'copilot';
  if (target === 'tutor') return 'tutor';
  return 'idle';
}

interface QuillVoiceButtonProps {
  /** Called with what the student said, after a wake word. */
  onCommand: (text: string, target: WakeTarget) => void;
  /** True only while the AI Tutor page is on screen. */
  tutorActive?: boolean;
  /** Called when the wake word is heard. */
  onWake?: (target: WakeTarget, hasCommand: boolean) => void;
  /** The tutor is speaking — the wake word should interrupt it. */
  onInterrupt?: (target: WakeTarget) => void;
  /** Open the Copilot panel (the voice's knowledge, in writing). */
  onOpenPanel?: () => void;
}

export default function QuillVoiceButton({ onCommand, tutorActive = false, onWake, onInterrupt, onOpenPanel }: QuillVoiceButtonProps) {
  const [showOptions, setShowOptions] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  const voice = useQuillVoice({ onCommand, tutorActive, onWake, onInterrupt });

  // Clicking away closes the little options panel.
  useEffect(() => {
    if (!showOptions) return;
    const onDown = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setShowOptions(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [showOptions]);

  const tone = micTone(voice.status, voice.activeTarget ?? voice.cue ?? null);
  /**
   * The detector has matched the phrase but the transcript has not agreed yet.
   * Shown as the assistant's colour, pulsing faster, so the student sees the
   * catch immediately instead of a second later.
   */
  const catching = Boolean(voice.cue) && !voice.activeTarget;
  const listening = voice.status === 'listening' || voice.status === 'heard';

  const activeLabel = tone === 'unavailable'
    ? (voice.error || 'Voice is not listening')
    : catching
      ? 'Heard the wake word — checking'
      : tone === 'copilot'
        ? 'Copilot is listening'
        : tone === 'tutor'
          ? 'AI Tutor is listening'
          : voice.status === 'starting'
            ? 'Starting the microphone'
            : voice.status === 'off'
              ? 'Voice assistant is off'
              : 'Voice assistant — always listening';

  return (
    <div className="quill-voice" ref={wrapRef}>
      {showOptions && (
        <div className="quill-voice-options">
          <p className="quill-voice-option-title">
            <IconSparkles size={13} /> Always listening
          </p>
          <p className="quill-voice-note">
            Say <strong>Hi Quill</strong> for Copilot anywhere in the app. On the AI Tutor page,
            say <strong>Hi Tutor</strong> and the tutor will answer instead.
          </p>

          {tone === 'unavailable' && (
            <>
              <p className="quill-voice-problem">{activeLabel}</p>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                style={{ width: '100%', marginTop: '0.5rem' }}
                onClick={() => { void voice.retry?.(); }}
              >
                Try the microphone again
              </button>
            </>
          )}

          {voice.transcript && (
            <p className="quill-voice-transcript">&ldquo;{voice.transcript}&rdquo;</p>
          )}

          {/* What the transcriber actually wrote. This is the difference
              between "the wake word does not work" and "it heard High Quill". */}
          {voice.lastHeard && voice.lastHeard !== voice.transcript && (
            <p className="quill-voice-note">
              Last heard: &ldquo;{voice.lastHeard}&rdquo;
            </p>
          )}

          {tone !== 'unavailable' && !voice.speechAvailable && (
            <p className="quill-voice-note">
              This browser listens through the server, so it takes a moment to catch a word.
            </p>
          )}

          <button
            type="button"
            className="btn btn-secondary btn-sm"
            style={{ width: '100%', marginTop: '0.5rem' }}
            onClick={() => { setShowOptions(false); onOpenPanel?.(); }}
          >
            Open the assistant
          </button>
        </div>
      )}

      <button
        type="button"
        className={`quill-voice-mic tone-${tone}${listening ? ' on' : ''}${catching ? ' catching' : ''}`}
        onClick={() => setShowOptions(on => !on)}
        title={activeLabel}
        aria-label={activeLabel}
        data-tone={tone}
        data-catching={catching ? 'true' : undefined}
        data-active-assistant={voice.activeTarget || undefined}
      >
        <IconMic size={18} />
      </button>
    </div>
  );
}
