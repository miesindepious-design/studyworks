/**
 * MiaVoice — the microphone, always listening.
 *
 * One assistant, one name. Saying "Mia" reaches her from anywhere in the app;
 * tutor mode is not a different assistant but a different way of listening,
 * and it says so in violet.
 *
 * The button in the corner shows what the microphone is doing. The colour
 * answers one question — what is it doing right now? — so it is derived in
 * exactly one place (micTone) instead of from a handful of booleans that
 * could disagree with each other.
 */
import { useEffect, useRef, useState } from 'react';

import { IconLock, IconMic, IconSparkles } from './icons';
import { useMiaVoice, type MiaVoiceStatus } from '../hooks/useMiaVoice';

/**
 * What the button should look like.
 *
 * - idle         the mic is on, waiting for her name (brand accent)
 * - caught       she has just been addressed, or is speaking (teal)
 * - tutor        tutor mode is transcribing the room (violet)
 * - unavailable  the mic cannot hear; shown in red with a slash
 */
export type MicTone = 'idle' | 'caught' | 'tutor' | 'unavailable';

export function micTone(
  status: MiaVoiceStatus,
  state: { catching: boolean; addressed: boolean; tutorMode: boolean },
): MicTone {
  if (status === 'unavailable') return 'unavailable';
  // Nothing is listening, so she cannot be. This is what used to leave the
  // button teal after the microphone had already stopped working.
  if (status === 'off' || status === 'starting') return 'idle';
  if (state.catching || state.addressed || status === 'speaking') return 'caught';
  if (state.tutorMode) return 'tutor';
  return 'idle';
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

  const voice = useMiaVoice({ onCommand, onWake, onInterrupt, onUtterance, tutorMode });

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
  });

  /**
   * The detector has matched the name but the transcript has not agreed yet.
   * Shown as the caught colour, pulsing faster, so the student sees the catch
   * immediately instead of a second later.
   */
  const catching = Boolean(voice.catching) && !voice.addressed;
  const listening = voice.status === 'listening' || voice.status === 'heard';

  const activeLabel = tone === 'unavailable'
    ? (voice.error || 'Voice is not listening')
    : catching
      ? 'Heard her name — checking'
      : voice.status === 'speaking'
        ? 'Mia is answering'
        : voice.addressed
          ? 'Mia is listening'
          : tutorMode
            ? 'Tutor mode — listening to the room'
            : voice.status === 'starting'
              ? 'Starting the microphone'
              : voice.status === 'off'
                ? 'Voice is off'
                : 'Mia — say her name';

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
              checked={tutorMode}
              onChange={e => onTutorModeChange(e.target.checked)}
            />
            <span>
              <strong>Tutor mode</strong>
              <em>
                Listen to the room and answer only what is about your subject.
                Costs a transcription and a short request per sentence.
              </em>
            </span>
          </label>

          <p className="mia-voice-note">
            {tutorMode
              ? 'Tutor mode is on. She hears each sentence, decides whether it is about your work, and answers out loud only when it is. Say her name to get her attention directly.'
              : 'Say “Mia” anywhere in the app to ask something or give a command.'}
          </p>

          {/* Said where the microphone is turned on, not buried in a policy.
              Both halves matter: the wake word really is local, and the rest
              really does leave the device. */}
          <p className="mia-voice-note mia-voice-disclosure">
            <IconLock size={12} /> Hearing her name runs on this device. Once she
            is listening, the recording is sent away to be turned into text — to
            your browser&rsquo;s speech service where it has one, otherwise to
            Gemini with your own key. Audio is not stored.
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
        onClick={() => setShowOptions(on => !on)}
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
