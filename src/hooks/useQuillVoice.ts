/**
 * useQuillVoice — the hands-free assistant.
 *
 * "Quill" is scoped to the page: it wakes Copilot around the app and the
 * tutor on the AI Tutor page. "Hi Tutor" only works on the AI Tutor page.
 * This keeps the two assistants from answering over each other.
 *
 * Two ways of hearing:
 *   - The browser's own speech recognition, where it exists.
 *   - Otherwise short recordings are sent to the server, which transcribes
 *     them. That is the path the desktop app takes.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { speakText } from '../utils/speak';

export type QuillVoiceStatus = 'off' | 'starting' | 'listening' | 'heard' | 'thinking' | 'speaking' | 'unavailable';

/** What a wake phrase asks for. */
export type WakeTarget = 'assistant' | 'tutor';

export interface QuillVoiceOptions {
  /** Called with what the student said, after a wake word. */
  onCommand: (text: string, target: WakeTarget) => void;
  /** Whether the AI Tutor page is currently on screen. */
  tutorActive?: boolean;
  /** Called on a wake word. hasCommand is true for a same-breath request. */
  onWake?: (target: WakeTarget, hasCommand: boolean) => void;
  /** The tutor is speaking — the wake word should interrupt it. */
  onInterrupt?: (target: WakeTarget) => void;
  /** The microphone is off (the student closed it). */
  onStop?: () => void;
}

/** Exact wake phrases. Copilot works anywhere; the tutor stays on its page. */
const COPILOT_PHRASE = 'hi quill';
const TUTOR_PHRASE = 'hi tutor';

function wakePhrase(text: string, tutorActive: boolean): string | null {
  const t = normalise(text);
  // The assistant must be addressed at the start of the utterance. Merely
  // talking about a wake phrase must not open the microphone to an assistant.
  if (t === COPILOT_PHRASE || t.startsWith(COPILOT_PHRASE + ' ')) return COPILOT_PHRASE;
  if (tutorActive && (t === TUTOR_PHRASE || t.startsWith(TUTOR_PHRASE + ' '))) return TUTOR_PHRASE;
  return null;
}

/** Which assistant should answer. */
export function detectWake(text: string, tutorActive = false): WakeTarget | null {
  const phrase = wakePhrase(text, tutorActive);
  if (!phrase) return null;
  return phrase === TUTOR_PHRASE ? 'tutor' : 'assistant';
}

/** The words after the wake phrase — what the student actually asked. */
export function stripWake(text: string, tutorActive = false): string {
  const source = text.trim();
  const phrase = wakePhrase(source, tutorActive);
  if (!phrase) return source;
  // Match the wake phrase for extraction only. Return the student's original
  // wording so digits, punctuation, accents and mathematical notation survive.
  const matcher = new RegExp(`^\\s*${phrase.split(' ').join('[\\s,;:.!?-]+')}\\b[\\s,;:.!?-]*`, 'i');
  return source.replace(matcher, '').trim();
}

function normalise(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
}

export function useQuillVoice({ onCommand, tutorActive = false, onWake, onInterrupt, onStop }: QuillVoiceOptions) {
  const [status, setStatus] = useState<QuillVoiceStatus>('off');
  const [transcript, setTranscript] = useState('');
  /** Which assistant the microphone is currently routed to. */
  const [activeTarget, setActiveTarget] = useState<WakeTarget | null>(null);
  const [speechAvailable, setSpeechAvailable] = useState(true);
  /** Set while a wake word has been heard and the next words are the ask. */
  const armedRef = useRef<WakeTarget | null>(null);

  const recognitionRef = useRef<any>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<number | null>(null);
  const commandRef = useRef(onCommand);
  const tutorActiveRef = useRef(tutorActive);
  const wakeRef = useRef(onWake);
  const interruptRef = useRef(onInterrupt);
  const stopRef = useRef(onStop);

  commandRef.current = onCommand;
  tutorActiveRef.current = tutorActive;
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
    // Do not transcribe our own greeting back in as the student's question.
    if (normalise(clean).includes('how can i help you')) return;

    const armed = armedRef.current;
    if (armed) {
      // A new wake phrase always switches assistants. Only ordinary speech is
      // treated as the request for the assistant that was armed.
      const newWake = detectWake(clean, tutorActiveRef.current);
      if (!newWake) {
        armedRef.current = null;
        // Leaving the tutor page disarms the tutor instead of letting it reply
        // over Copilot elsewhere in the app.
        if (armed === 'tutor' && !tutorActiveRef.current) return;
        const ask = stripWake(clean, tutorActiveRef.current) || clean;
        // The answer owns its progress UI; the mic stays ready for another wake word.
        setStatus('listening');
        commandRef.current(ask, armed);
        return;
      }
      armedRef.current = null;
    }

    const active = tutorActiveRef.current;
    const wake = detectWake(clean, active);
    if (wake) {
      setTranscript('');
      setActiveTarget(wake);
      const rest = stripWake(clean, active);
      interruptRef.current?.(wake);
      wakeRef.current?.(wake, Boolean(rest));

      // The command can come in the same breath as the wake word — "Quill,
      // open my notes" — or in the next one. Both have to work.
      if (rest) {
        armedRef.current = null;
        // The answer owns its progress UI; the mic stays ready for another wake word.
        setStatus('listening');
        commandRef.current(rest, wake);
        return;
      }

      armedRef.current = wake;
      setStatus('heard');
    }
  }, []);

  // Leaving the Tutor page clears the tutor route and its colour. Copilot
  // stays available anywhere in the app.
  useEffect(() => {
    if (!tutorActive) {
      if (armedRef.current === 'tutor') armedRef.current = null;
      setActiveTarget(target => target === 'tutor' ? null : target);
    }
  }, [tutorActive]);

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

  /** Say something out loud with the shared natural voice. */
  const speak = useCallback((text: string) => {
    speakText(text);
  }, []);

  return {
    status,
    transcript,
    speechAvailable,
    /** Which assistant is currently selected by a wake word. */
    activeTarget,
    /** True when the app is listening for the wake word. */
    alwaysOn: true,
    speak,
    stop: () => { stopListening(); setStatus('off'); setActiveTarget(null); stopRef.current?.(); },
  };
}
