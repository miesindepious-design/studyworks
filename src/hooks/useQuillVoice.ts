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
  /**
   * Why the microphone is not working, in words the student can act on.
   *
   * An always-on microphone that has stopped hearing is worse than one that
   * is switched off: the student keeps talking to it. Every failure therefore
   * leaves a reason behind, and the button shows it.
   */
  const [error, setError] = useState<string | null>(null);
  /** Set while a wake word has been heard and the next words are the ask. */
  const armedRef = useRef<WakeTarget | null>(null);
  /** True once the server path owns the microphone, so it is never started twice. */
  const fallbackRef = useRef(false);
  /** Consecutive transcription failures — one bad clip is not a broken mic. */
  const failedRef = useRef(0);

  const recognitionRef = useRef<any>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<number | null>(null);
  const commandRef = useRef(onCommand);
  const tutorActiveRef = useRef(tutorActive);
  const wakeRef = useRef(onWake);
  const interruptRef = useRef(onInterrupt);
  const stopRef = useRef(onStop);
  /** The server fallback, reachable from the recognition error handler. */
  const startFallbackRef = useRef<(() => Promise<boolean>) | null>(null);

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
    fallbackRef.current = false;
    failedRef.current = 0;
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
      // Hearing a wake word means the microphone works; any older complaint
      // about it is no longer true.
      setError(null);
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
      const reason = String(event?.error || '');
      // A refused microphone cannot be worked around: the server path records
      // through the same permission. Say so and stop pretending to listen.
      if (reason === 'not-allowed' || reason === 'service-not-allowed') {
        setSpeechAvailable(false);
        setStatus('unavailable');
        setError('Microphone access is blocked. Allow the microphone for this app, then reload.');
        return;
      }
      // Chrome's recogniser is a network service. When it cannot reach it —
      // a blocked or filtered connection, a corporate proxy — it reports
      // "network" and then ends. The old code ignored that and restarted
      // forever, so the app stayed deaf while still showing "listening".
      if (reason === 'network' || reason === 'audio-capture' || reason === 'aborted') {
        setSpeechAvailable(false);
        setError(reason === 'audio-capture'
          ? 'No microphone was found. Plug one in, then reload.'
          : 'The browser\u2019s speech service is unreachable. Listening through the server instead.');
        const fallback = startFallbackRef.current;
        // Stop the recogniser first so its onend cannot start it again.
        stopRecognition();
        if (fallback) void fallback();
        return;
      }
    };
    recognition.onend = () => {
      recognitionRef.current = null;
      // The server path has taken over; do not fight it for the microphone.
      if (fallbackRef.current) return;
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
  const startChunkedListening = useCallback(async (): Promise<boolean> => {
    if (fallbackRef.current) return true;
    if (!navigator?.mediaDevices?.getUserMedia) {
      setStatus('unavailable');
      setError('This app cannot reach a microphone. Voice needs a browser or the desktop app with a microphone attached.');
      return false;
    }
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (e: any) {
      setStatus('unavailable');
      setError(e?.name === 'NotAllowedError'
        ? 'Microphone access is blocked. Allow the microphone for this app, then reload.'
        : 'No microphone was found. Plug one in, then reload.');
      return false;
    }
    fallbackRef.current = true;
    streamRef.current = stream;
    const recorder = new MediaRecorder(stream);
    recorderRef.current = recorder;

    recorder.ondataavailable = async (e: any) => {
      if (!e.data?.size) return;
      const blob = new Blob([e.data], { type: recorder.mimeType || 'audio/webm' });
      if (blob.size < 1200) return;
      try {
        const text = await transcribeOnServer(blob);
        failedRef.current = 0;
        if (text.trim()) handleHeard(text.trim());
      } catch (err: any) {
        // One lost clip is nothing. A run of them means the path is dead, and
        // staying quiet about it is what made this look like a broken wake
        // word rather than a broken connection.
        failedRef.current += 1;
        if (failedRef.current < 3) return;
        setStatus('unavailable');
        setError(err?.message || 'The microphone cannot reach the voice service.');
        stopListening();
      }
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
    return true;
  }, [handleHeard, stopListening, transcribeOnServer]);

  // The recognition error handler needs a way into the fallback, but the two
  // callbacks depend on each other. A ref breaks the cycle.
  startFallbackRef.current = startChunkedListening;

  /** Open whichever listening path this environment supports. */
  const startListening = useCallback(async () => {
    setStatus('starting');
    setError(null);
    const ok = startRecognition(handleHeard);
    if (!ok) {
      setSpeechAvailable(false);
      // The browser cannot listen in the background, so the app falls
      // back to recording chunks and asking the server. The fallback sets
      // its own "unavailable" state on failure — do not paint over it.
      const started = await startChunkedListening();
      if (started) setStatus('listening');
    } else {
      setStatus('listening');
    }
  }, [handleHeard, startChunkedListening, startRecognition]);

  // ── always on, for as long as the app is open ──────────────────────────
  useEffect(() => {
    void startListening();
    return () => stopListening();
  }, [startListening, stopListening]);

  /**
   * Try again after a failure.
   *
   * A key that was reconnected, or a microphone that has just been allowed,
   * should not need a reload: the whole app would have to start over to get
   * its ears back.
   */
  const retry = useCallback(async () => {
    stopListening();
    await startListening();
  }, [startListening, stopListening]);

  // A microphone that is not listening cannot have an assistant listening
  // through it. Clearing the target keeps the button's colour honest.
  useEffect(() => {
    if (status === 'unavailable' || status === 'off') setActiveTarget(null);
  }, [status]);

  /** Say something out loud with the shared natural voice. */
  const speak = useCallback((text: string) => {
    speakText(text);
  }, []);

  return {
    status,
    transcript,
    speechAvailable,
    /** Why the microphone is not hearing, when it is not. */
    error,
    /** Which assistant is currently selected by a wake word. */
    activeTarget,
    /** True when the app is listening for the wake word. */
    alwaysOn: true,
    speak,
    /** Start listening again after a failure, without a reload. */
    retry,
    stop: () => {
      stopListening();
      setStatus('off');
      setActiveTarget(null);
      setError(null);
      stopRef.current?.();
    },
  };
}
