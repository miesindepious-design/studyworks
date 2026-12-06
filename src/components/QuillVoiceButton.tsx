/**
 * QuillVoice — the microphone, always listening.
 *
 * "Quill" wakes Copilot around the app and the tutor on the AI Tutor page.
 * "Hi Tutor" is tutor-only, so the two never answer over each other.
 *
 * The button in the corner shows what the microphone is doing. Clicking it
 * opens the Copilot panel, which is the same knowledge the voice uses.
 */
import { useEffect, useRef, useState } from 'react';

import { IconMic, IconSparkles } from './icons';
import { useQuillVoice, type WakeTarget } from '../hooks/useQuillVoice';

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

  const busy = voice.status === 'thinking';
  const activeClass = voice.activeTarget === 'assistant'
    ? ' copilot-active'
    : voice.activeTarget === 'tutor'
      ? ' tutor-active'
      : '';
  const activeLabel = voice.activeTarget === 'assistant'
    ? 'Copilot is listening'
    : voice.activeTarget === 'tutor'
      ? 'AI Tutor is listening'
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
          {voice.transcript && (
            <p className="quill-voice-transcript">&ldquo;{voice.transcript}&rdquo;</p>
          )}
          {!voice.speechAvailable && (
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
        className={`quill-voice-mic${voice.status === 'listening' || voice.status === 'heard' ? ' on' : ''}${busy ? ' busy' : ''}${activeClass}`}
        onClick={() => setShowOptions(on => !on)}
        title={activeLabel}
        aria-label={activeLabel}
        data-active-assistant={voice.activeTarget || undefined}
      >
        <IconMic size={18} />
      </button>
    </div>
  );
}
