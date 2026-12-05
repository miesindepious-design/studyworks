/**
 * useQuillVoice — the hands-free assistant.
 *
 * The wake word is always on while the app is open:
 *   - "hey Quill"   → the assistant (the Copilot's knowledge): navigate the
 *                     app, run a task, or answer a question.
 *   - "tutor Quill" → the tutor starts listening. Any other sound is
 *                     ignored and the tutor carries on working.
 *
 * Two ways of hearing:
 *   - The browser's own speech recognition, where it exists.
 *   - Otherwise short recordings are sent to the server, which transcribes
 *     them. That is the path the desktop app takes.
 */
import { useCallback, useEffect, useRef, useState } from 'react';

export type QuillVoiceStatus = 'off' | 'starting' | 'listening' | 'heard' | 'thinking' | 'speaking' | 'unavailable';

/** What a wake phrase asks for. */
export type WakeTarget = 'assistant' | 'tutor';

export interface QuillVoiceOptions {
  /** Called with what the student said, after a wake word. */
  onCommand: (text: string, target: WakeTarget) => void;
  /** Called when the wake word is heard, before the words after it. */
  onWake?: (target: WakeTarget) => void;
  /** The tutor is speaking — the wake word should interrupt it. */
  onInterrupt?: (target: WakeTarget) => void;
  /** The microphone is off (the student closed it). */
  onStop?: () => void;
}

/** The phrases that wake the app up. The tutor has its own. */
const WAKE_PHRASES: { phrase: string; target: WakeTarget }[] = [
  { phrase: 'tutor quill', target: 'tutor' },
  { phrase: 'hey quill', target: 'assistant' },
  { phrase: 'hey, quill', target: 'assistant' },
  { phrase: 'ok quill', target: 'assistant' },
  { phrase: 'okay quill', target: 'assistant' },
  { phrase: 'quill', target: 'assistant' },
];

/**
 * Which wake phrase was said, if any.
 *
 * "tutor quill" is checked first: it contains "quill", and the tutor must
 * win.
 */
export function detectWake(text: string): WakeTarget | null {
  const t = normalise(text);
  if (!t) return null;
  for (const w of WAKE_PHRASES) {
    if (t.includes(w.phrase)) return w.target;
  }
  return null;
}

/** The words after the wake phrase — what the student actually asked. */
export function stripWake(text: string): string {
  const t = normalise(text);
  for (const w of WAKE_PHRASES) {
    const i = t.indexOf(w.phrase);
    if (i >= 0) return t.slice(i + w.phrase.length).trim();
  }
  return t;
}

function normalise(text: string): string {
  return text.toLowerCase().replace(/[^a-z\s]/g, ' ').replace(/\s+/g, ' ').trim();
}

export function useQuillVoice({ onCommand, onWake, onInterrupt, onStop }: QuillVoiceOptions) {
  const [status, setStatus] = useState<QuillVoiceStatus>('off');
  const [transcript, setTranscript] = useState('');
  const [speechAvailable, setSpeechAvailable] = useState(true);
  /** Set while a wake word has been heard and the next words are the ask. */
  const armedRef = useRef<WakeTarget | null>(null);

  const recognitionRef = useRef<any>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<number | null>(null);
  const commandRef = useRef(onCommand);
  const wakeRef = useRef(onWake);
  const interruptRef = useRef(onInterrupt);
  const stopRef = useRef(onStop);

  commandRef.current = onCommand;
  wakeRef.current = onWake;
  interruptRef.current = onInterrupt;
  stopRef.current = onStop;

  const stopRecognition = useCallback(() => {
    const r = recognitionRef.current;
    recognitionRef.current = null;
    if (r) {
      // An intentional stop fires onend too. Detach the natural-pause
      // restart first, or stopping the mic would immediately start it again.
      r.onend = null;
      try { r.stop(); } catch {}
    }
  }, []);

  /** Stop every listening path, including the desktop recorder fallback. */
  const stopListening = useCallback(() => {
    stopRecognition();
    if (timerRef.current) { window.clearInterval(timerRef.current); timerRef.current = null; }
    const recorder = recorderRef.current;
    recorderRef.current = null;
    if (recorder) {
      recorder.onstop = null;
      try { recorder.stop(); } catch {}
    }
    streamRef.current?.getTracks().forEach(track => track.stop());
    streamRef.current = null;
  }, [stopRecognition]);

  /**
   * What to do with a phrase the microphone heard.
   *
   * A wake phrase arms the assistant; the words after it are the ask.
   * Anything else is ignored — that is what "ignore the surrounding
   * sounds and just continue working" means.
   */
  const handleHeard = useCallback((text: string) => {
    const clean = text.trim();
    if (!clean) return;

    const armed = armedRef.current;
    if (armed) {
      armedRef.current = null;
      const ask = stripWake(clean) || clean;
      setStatus('thinking');
      commandRef.current(ask, armed);
      return;
    }

    const wake = detectWake(clean);
    if (wake) {
      setTranscript('');
      // Saying "tutor Quill" while the tutor is talking interrupts it.
      interruptRef.current?.(wake);
      wakeRef.current?.(wake);

      // The command can come in the same breath as the wake word — "hey
      // Quill, open my notes" — or in the next one. Both have to work, and
      // the words that came with the wake word must not be thrown away.
      const rest = stripWake(clean);
      if (rest) {
        armedRef.current = null;
        setStatus('thinking');
        commandRef.current(rest, wake);
        return;
      }

      armedRef.current = wake;
      setStatus('heard');
    }
  }, []);

  const startRecognition = useCallback((onText: (text: string) => void) => {
    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SR) return false;
    if (recognitionRef.current) stopRecognition();
    const recognition = new SR();
    recognitionRef.current = recognition;
    recognition.lang = 'en-US';
    recognition.interimResults = true;
    recognition.continuous = true;
    recognition.onresult = (event: any) => {
      let interim = '';
      let finalText = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const t = event.results[i][0].transcript;
        if (event.results[i].isFinal) finalText += t;
        else interim += t;
      }
      if (interim) setTranscript(interim);
      if (finalText.trim()) { setTranscript(finalText.trim()); onText(finalText.trim()); }
    };
    recognition.onerror = (event: any) => {
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        setSpeechAvailable(false);
        setStatus('unavailable');
      }
    };
    recognition.onend = () => {
      recognitionRef.current = null;
      // Chrome ends the session after a pause. The wake word has to start
      // it again, or the app would go deaf after one sentence.
      try { startRecognition(onText); } catch {}
    };
    try { recognition.start(); return true; } catch { return false; }
  }, [stopRecognition]);

  // ── the server's transcription, for browsers without speech recognition ─
  const transcribeOnServer = useCallback(async (blob: Blob): Promise<string> => {
    const { transcribeAudio } = await import('../api/ai');
    return transcribeAudio(blob);
  }, []);

  /**
   * The always-on fallback: record short chunks and ask the server what
   * they said. Only chunks with sound in them are sent, so a quiet room
   * costs nothing.
   */
  const startChunkedListening = useCallback(async () => {
    if (!navigator?.mediaDevices?.getUserMedia) {
      setStatus('unavailable');
      return;
    }
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    streamRef.current = stream;
    const recorder = new MediaRecorder(stream);
    recorderRef.current = recorder;

    recorder.ondataavailable = async (e: any) => {
      if (!e.data?.size) return;
      const blob = new Blob([e.data], { type: recorder.mimeType || 'audio/webm' });
      if (blob.size < 1200) return;
      try {
        const text = await transcribeOnServer(blob);
        if (text.trim()) handleHeard(text.trim());
      } catch { /* a failed chunk is not worth stopping for */ }
    };
    recorder.onstop = () => {
      // Keep going only while this is still the active recorder. A deliberate
      // stop clears recorderRef before calling stop(), so it cannot restart.
      if (recorderRef.current === recorder) {
        try { recorder.start(); } catch {}
      }
    };
    recorder.start();
    timerRef.current = window.setInterval(() => {
      if (recorder.state === 'recording') { try { recorder.stop(); } catch {} }
    }, 3000);
  }, [handleHeard, transcribeOnServer]);

  // ── always on, for as long as the app is open ──────────────────────────
  useEffect(() => {
    let cancelled = false;

    const begin = async () => {
      setStatus('starting');
      const ok = startRecognition(handleHeard);
      if (!ok) {
        setSpeechAvailable(false);
        // The browser cannot listen in the background, so the app falls
        // back to recording chunks and asking the server.
        try {
          if (!cancelled) await startChunkedListening();
          if (!cancelled) setStatus('listening');
        } catch {
          if (!cancelled) setStatus('unavailable');
        }
      } else {
        setStatus('listening');
      }
    };

    begin();

    return () => {
      cancelled = true;
      stopListening();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Say something out loud. */
  const speak = useCallback((text: string) => {
    if (!text) return;
    try {
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.rate = 1.03;
      utterance.lang = 'en-US';
      window.speechSynthesis.speak(utterance);
    } catch { /* no speech synthesis here */ }
  }, []);

  return {
    status,
    transcript,
    speechAvailable,
    /** True when the app is listening for the wake word. */
    alwaysOn: true,
    speak,
    stop: () => { stopListening(); setStatus('off'); stopRef.current?.(); },
  };
}
