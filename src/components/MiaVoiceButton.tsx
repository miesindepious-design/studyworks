/**
 * MiaVoice — the microphone, on when you ask for it.
 *
 * One assistant, one name. Voice is off until the student turns it on, and
 * then saying "Mia" reaches her from anywhere in the app; tutor mode is not a
 * different assistant but a different way of listening, and it says so in
 * violet.
 *
 * The button in the corner shows what the microphone is doing. The colour
 * answers one question — what is it doing right now? — so it is derived in
 * exactly one place (micTone) instead of from a handful of booleans that
 * could disagree with each other.
 */
import { useEffect, useRef, useState } from 'react';

import { IconLock, IconMic, IconSparkles } from './icons';
import { useMiaVoice, type MiaVoiceStatus } from '../hooks/useMiaVoice';
import { useVoiceSettings } from '../hooks/useVoiceSettings';

/**
 * What the button should look like.
 *
 * - off          voice has not been turned on (muted, no colour)
 * - idle         the mic is on, waiting for her name (brand accent)
 * - caught       she has just been addressed, or is speaking (teal)
 * - tutor        tutor mode is transcribing the room (violet)
 * - unavailable  the mic cannot hear; shown in red with a slash
 */
export type MicTone = 'off' | 'idle' | 'caught' | 'tutor' | 'unavailable';

export function micTone(
  status: MiaVoiceStatus,
  state: { catching: boolean; addressed: boolean; tutorMode: boolean; enabled?: boolean },
): MicTone {
  // Checked first: an unavailable microphone the student never turned on is
  // not a problem to report, it is just off.
  if (state.enabled === false) return 'off';
  if (status === 'unavailable') return 'unavailable';
  // Nothing is listening, so she cannot be. This is what used to leave the
  // button teal after the microphone had already stopped working.
  if (status === 'off' || status === 'starting') return 'idle';
  // Waiting out a throttle is not a fault and not tutor mode: the microphone
  // is on, but nothing is being heard on purpose, so it must not pulse.
  if (status === 'waiting') return 'idle';
  if (state.catching || state.addressed || status === 'speaking') return 'caught';
  if (state.tutorMode) return 'tutor';
  return 'idle';
}

/**
 * What the button says, in the same priority order as its colour.
 *
 * Written as a function rather than a nested ternary because the chain is
 * long enough that the indentation was becoming the bug: adding one case
 * left the remaining branches lined up under the wrong `?`.
 */
export function micLabel(
  status: MiaVoiceStatus,
  state: {
    catching: boolean;
    addressed: boolean;
    tutorMode: boolean;
    enabled: boolean;
    error?: string | null;
  },
): string {
  if (!state.enabled) return 'Voice is off — turn it on';
  if (status === 'unavailable') return state.error || 'Voice is not listening';
  if (state.catching) return 'Heard her name — checking';
  if (status === 'waiting') return 'Rate limited — waiting a moment';
  if (status === 'speaking') return 'Mia is answering';
  if (state.addressed) return 'Mia is listening';
  if (state.tutorMode) return 'Tutor mode — listening to the room';
  if (status === 'starting') return 'Starting the microphone';
  if (status === 'off') return 'Voice is off';
  return 'Mia — say her name';
}

interface MiaVoiceButtonProps {
  /** Called with what the student said, after addressing Mia. */
  onCommand: (text: string) => void;
  /** Called when her name is heard. */
  onWake?: (hasCommand: boolean) => void;
  /** Her name arrived — cut off whatever she is saying. */
  onInterrupt?: () => void;
  /** Open the assistant panel (her knowledge, in writing). */
  onOpenPanel?: () => void;
  /** Tutor mode heard a sentence; return what to say, or null to stay quiet. */
  onUtterance?: (text: string) => Promise<string | null | void> | string | null | void;
  /** Tutor mode: transcribe the room and answer what deserves it. */
  tutorMode: boolean;
  onTutorModeChange: (on: boolean) => void;
}

export default function MiaVoiceButton({
  onCommand, onWake, onInterrupt, onOpenPanel, onUtterance, tutorMode, onTutorModeChange,
}: MiaVoiceButtonProps) {
  const [showOptions, setShowOptions] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  const { settings: voiceSettings, setEnabled } = useVoiceSettings();
  const enabled = voiceSettings.enabled;

  const voice = useMiaVoice({
    onCommand, onWake, onInterrupt, onUtterance, tutorMode, enabled,
  });

  // Clicking away closes the little options panel.
  useEffect(() => {
    if (!showOptions) return;
    const onDown = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setShowOptions(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [showOptions]);

  const tone = micTone(voice.status, {
    catching: voice.catching,
    addressed: voice.addressed,
    tutorMode,
    enabled,
  });

  /**
   * The detector has matched the name but the transcript has not agreed yet.
   * Shown as the caught colour, pulsing faster, so the student sees the catch
   * immediately instead of a second later.
   */
  const catching = Boolean(voice.catching) && !voice.addressed;
  const listening = voice.status === 'listening' || voice.status === 'heard';

  const activeLabel = micLabel(voice.status, {
    catching,
    addressed: voice.addressed,
    tutorMode,
    enabled,
    error: voice.error,
  });

  return (
    <div className="mia-voice" ref={wrapRef}>
      {showOptions && (
        <div className="mia-voice-options">
          <p className="mia-voice-option-title">
            <IconSparkles size={13} /> Mia
          </p>

          <label className="mia-voice-option">
            <input
              type="checkbox"
              checked={enabled}
              onChange={e => setEnabled(e.target.checked)}
            />
            <span>
              <strong>Voice</strong>
              <em>
                Listen for her name while the app is open. Off until you turn it
                on, and remembered on this device.
              </em>
            </span>
          </label>

          <label className={`mia-voice-option${enabled ? '' : ' is-disabled'}`}>
            <input
              type="checkbox"
              checked={tutorMode}
              disabled={!enabled}
              onChange={e => onTutorModeChange(e.target.checked)}
            />
            <span>
              <strong>Tutor mode</strong>
              <em>
                {enabled
                  ? 'Listen to the room and answer only what is about your subject. Costs nothing once the speech model is on this device.'
                  : 'Turn voice on first — tutor mode listens through the microphone.'}
              </em>
            </span>
          </label>

          <p className="mia-voice-note">
            {!enabled
              ? 'Voice is off. Nothing is listening and no audio leaves this device until you turn it on.'
              : tutorMode
                ? 'Tutor mode is on. She hears each sentence, decides whether it is about your work, and answers out loud only when it is. Say her name to get her attention directly.'
                : 'Say “Mia” anywhere in the app to ask something or give a command.'}
          </p>

          {/* Said where the microphone is turned on, not buried in a policy.
              Both halves matter, and the first half is now the larger one:
              hearing her name AND turning speech into text both happen on
              this device. The one that leaves is the fallback, and it is
              named as such rather than described as the norm.

              Her voice is the exception, and it is said plainly: the words
              she reads aloud are rendered by Gemini. The microphone's audio
              never leaves this device, but her answers do — a distinction a
              student is entitled to know before they switch this on. */}
          <p className="mia-voice-note mia-voice-disclosure">
            <IconLock size={12} /> Hearing her name runs on this device, and so
            does turning speech into text once the speech model has downloaded —
            about 40 MB, once, and then it works offline. Until it is ready, the
            recording is sent to Gemini with your own key instead. Audio is not
            stored either way. Her spoken voice is the one part that leaves:
            the answer text is sent to Gemini to be read aloud, and if that
            fails the voice built into your computer reads it instead.
          </p>

          {tone === 'unavailable' && (
            <>
              <p className="mia-voice-problem">{activeLabel}</p>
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
            <p className="mia-voice-transcript">&ldquo;{voice.transcript}&rdquo;</p>
          )}

          {/* What the transcriber actually wrote. This is the difference
              between "the wake word does not work" and "it heard Hey Mya". */}
          {voice.lastHeard && voice.lastHeard !== voice.transcript && (
            <p className="mia-voice-note">
              Last heard: &ldquo;{voice.lastHeard}&rdquo;
            </p>
          )}

          {tone !== 'unavailable' && !voice.speechAvailable && !tutorMode && (
            <p className="mia-voice-note">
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
        className={`mia-voice-mic tone-${tone}${listening ? ' on' : ''}${catching ? ' catching' : ''}`}
        onClick={() => {
          // Turning it on is the click when it is off — a student who presses
          // the microphone wants the microphone, not a panel about one.
          if (!enabled) { setEnabled(true); setShowOptions(true); return; }
          setShowOptions(on => !on);
        }}
        title={activeLabel}
        aria-label={activeLabel}
        data-tone={tone}
        data-catching={catching ? 'true' : undefined}
        data-tutor-mode={tutorMode ? 'true' : undefined}
      >
        <IconMic size={18} />
      </button>
    </div>
  );
}
