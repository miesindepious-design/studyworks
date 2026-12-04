/**
 * QuillVoiceButton — the microphone that opens Quill.
 *
 * Click it and speak. Switch the wake word on and the app listens while it
 * is open, so "hey Quill" is enough.
 *
 * The button is always there, in the corner, so the student never has to
 * hunt for it.
 */
import { useCallback, useEffect, useRef, useState } from 'react';

import { IconMic, IconSparkles } from './icons';
import { useQuillVoice } from '../hooks/useQuillVoice';

interface QuillVoiceButtonProps {
  /** Called with what the student said. */
  onQuestion: (text: string) => void;
  /** Called when the wake word is heard. */
  onWake?: () => void;
  /** Open Quill (used by the wake word). */
  onOpen?: () => void;
}

export default function QuillVoiceButton({ onQuestion, onWake, onOpen }: QuillVoiceButtonProps) {
  const [listening, setListening] = useState(false);
  const [showOptions, setShowOptions] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  const handleQuestion = useCallback((text: string) => {
    onQuestion(text);
  }, [onQuestion]);

  const voice = useQuillVoice({
    active: listening,
    onQuestion: handleQuestion,
    onWake: () => { onWake?.(); onOpen?.(); },
    onStop: () => setListening(false),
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

  const busy = voice.status === 'thinking';

  return (
    <div className="quill-voice" ref={wrapRef}>
      {showOptions && (
        <div className="quill-voice-options">
          <label className="quill-voice-option">
            <input
              type="checkbox"
              checked={voice.wakeWordOn}
              onChange={voice.toggleWakeWord}
            />
            <span>
              <strong>Wake word</strong>
              <em>Say &ldquo;hey Quill&rdquo; while the app is open</em>
            </span>
          </label>
          {voice.wakeWordOn && !voice.speechAvailable && (
            <p className="quill-voice-note">
              This browser cannot listen in the background — use the microphone button instead.
            </p>
          )}
          {voice.transcript && (
            <p className="quill-voice-transcript">&ldquo;{voice.transcript}&rdquo;</p>
          )}
        </div>
      )}

      <button
        type="button"
        className={`quill-voice-mic${listening ? ' on' : ''}${busy ? ' busy' : ''}`}
        onClick={() => setListening(on => !on)}
        onDoubleClick={() => setShowOptions(on => !on)}
        title={listening ? 'Stop listening' : 'Talk to Quill'}
        aria-label={listening ? 'Stop listening' : 'Talk to Quill'}
      >
        {listening ? <span className="quill-voice-stop" aria-hidden="true" /> : <IconMic size={18} />}
      </button>

      <button
        type="button"
        className={`quill-voice-options-btn${showOptions ? ' on' : ''}`}
        onClick={() => setShowOptions(on => !on)}
        title="Voice options"
        aria-label="Voice options"
      >
        <IconSparkles size={13} />
      </button>
    </div>
  );
}
