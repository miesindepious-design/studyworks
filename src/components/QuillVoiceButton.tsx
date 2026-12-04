/**
 * QuillVoice — the microphone, always listening.
 *
 * The wake word is on for as long as the app is open:
 *   - "hey Quill"   → the assistant: navigate the app, run a task, or ask
 *                     a question.
 *   - "tutor Quill" → the tutor starts listening.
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
  /** Called when the wake word is heard. */
  onWake?: (target: WakeTarget) => void;
  /** The tutor is speaking — the wake word should interrupt it. */
  onInterrupt?: (target: WakeTarget) => void;
  /** Open the Copilot panel (the voice's knowledge, in writing). */
  onOpenPanel?: () => void;
}

export default function QuillVoiceButton({ onCommand, onWake, onInterrupt, onOpenPanel }: QuillVoiceButtonProps) {
  const [showOptions, setShowOptions] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  const voice = useQuillVoice({ onCommand, onWake, onInterrupt });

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
          <p className="quill-voice-option-title">
            <IconSparkles size={13} /> Always listening
          </p>
          <p className="quill-voice-note">
            Say <strong>hey Quill</strong> to open the assistant, or <strong>tutor Quill</strong> to make the
            tutor listen. Anything else is ignored.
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
        className={`quill-voice-mic${voice.status === 'listening' || voice.status === 'heard' ? ' on' : ''}${busy ? ' busy' : ''}`}
        onClick={() => setShowOptions(on => !on)}
        title="Voice assistant — always listening"
        aria-label="Voice assistant — always listening"
      >
        <IconMic size={18} />
      </button>
    </div>
  );
}
