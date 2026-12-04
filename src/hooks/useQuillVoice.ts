/**
 * useQuillVoice — talking to Quill without touching the keyboard.
 *
 * Two ways in:
 *   1. The wake word. With it switched on, the app listens while it is open
 *      and opens Quill when it hears "hey Quill".
 *   2. The microphone button. Click it and speak.
 *
 * Two ways of hearing:
 *   - The browser's own speech recognition, where it exists.
 *   - Otherwise the recording is sent to the server, which transcribes it.
 *     That is the path the desktop app takes.
 */
import { useCallback, useEffect, useRef, useState } from 'react';

export type QuillVoiceStatus = 'off' | 'starting' | 'listening' | 'heard' | 'thinking' | 'speaking' | 'unavailable';

export interface QuillVoiceOptions {
  /** Called with what the student said. */
  onQuestion: (text: string) => void;
  /** Called when the wake word is heard. */
  onWake?: () => void;
  /** Turn the microphone on (the student clicked the button). */
  active: boolean;
  /** Called when the microphone is released. */
  onStop?: () => void;
}

/** Words that mean "Quill, I'm here". */
const WAKE_WORDS = ['hey quill', 'hey, quill', 'ok quill', 'okay quill', 'quill'];

function containsWakeWord(text: string): boolean {
  const t = text.toLowerCase().replace(/[^a-z\s]/g, ' ').replace(/\s+/g, ' ').trim();
  return WAKE_WORDS.some(w => t.includes(w));
}

export function useQuillVoice({ onQuestion, onWake, active, onStop }: QuillVoiceOptions) {
  const [status, setStatus] = useState<QuillVoiceStatus>('off');
  const [transcript, setTranscript] = useState('');
  const [wakeWordOn, setWakeWordOn] = useState(false);
  const [speechAvailable, setSpeechAvailable] = useState(true);

  const recognitionRef = useRef<any>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const wakeRef = useRef(onWake);
  const questionRef = useRef(onQuestion);
  const stopRef = useRef(onStop);
  const listeningRef = useRef(false);

  wakeRef.current = onWake;
  questionRef.current = onQuestion;
  stopRef.current = onStop;

  // ── the browser's own speech recognition ────────────────────────────────
  const stopRecognition = useCallback(() => {
    const r = recognitionRef.current;
    recognitionRef.current = null;
    if (r) { try { r.stop(); } catch {} }
  }, []);

  const startRecognition = useCallback((continuous: boolean, onText: (text: string, final: boolean) => void) => {
    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SR) return false;
    if (recognitionRef.current) { try { recognitionRef.current.stop(); } catch {} }
    const recognition = new SR();
    recognitionRef.current = recognition;
    recognition.lang = 'en-US';
    recognition.interimResults = true;
    recognition.continuous = continuous;
    recognition.onresult = (event: any) => {
      let interim = '';
      let finalText = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const t = event.results[i][0].transcript;
        if (event.results[i].isFinal) finalText += t;
        else interim += t;
      }
      if (interim) setTranscript(interim);
      if (finalText.trim()) { setTranscript(finalText.trim()); onText(finalText.trim(), true); }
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
      if (wakeWordOn && !listeningRef.current) {
        try { startRecognition(true, onText); } catch {}
      }
    };
    try { recognition.start(); return true; } catch { return false; }
  }, [wakeWordOn]);

  // ── the server's transcription, for browsers without speech recognition ─
  const transcribeOnServer = useCallback(async (blob: Blob): Promise<string> => {
    const { transcribeAudio } = await import('../api/ai');
    return transcribeAudio(blob);
  }, []);

  const startRecording = useCallback(async () => {
    if (!navigator?.mediaDevices?.getUserMedia) {
      setStatus('unavailable');
      return;
    }
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const recorder = new MediaRecorder(stream);
    recorderRef.current = recorder;
    chunksRef.current = [];
    recorder.ondataavailable = (e: any) => { if (e.data?.size) chunksRef.current.push(e.data); };
    recorder.onstop = async () => {
      stream.getTracks().forEach(t => t.stop());
      const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' });
      chunksRef.current = [];
      if (blob.size < 1000) { setStatus('off'); stopRef.current?.(); return; }
      setStatus('thinking');
      try {
        const text = await transcribeOnServer(blob);
        setTranscript(text);
        if (text.trim()) questionRef.current(text.trim());
      } catch {
        setStatus('unavailable');
      }
      setStatus('off');
      stopRef.current?.();
    };
    recorder.start();
  }, [transcribeOnServer]);

  // ── the microphone button ───────────────────────────────────────────────
  useEffect(() => {
    if (!active) {
      stopRecognition();
      setStatus(wakeWordOn ? 'listening' : 'off');
      return;
    }
    setStatus('listening');
    const ok = startRecognition(false, (text) => {
      setStatus('thinking');
      questionRef.current(text);
    });
    if (!ok) {
      // No speech recognition here — record and let the server do it.
      startRecording().catch(() => setStatus('unavailable'));
    }
    return () => { stopRecognition(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  // ── the wake word ───────────────────────────────────────────────────────
  useEffect(() => {
    if (!wakeWordOn) {
      stopRecognition();
      return;
    }
    setStatus('listening');
    const ok = startRecognition(true, (text, final) => {
      if (!final) return;
      if (containsWakeWord(text)) {
        setTranscript('');
        wakeRef.current?.();
      }
    });
    if (!ok) {
      setSpeechAvailable(false);
      setStatus('unavailable');
    }
    return () => { stopRecognition(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wakeWordOn]);

  const toggleWakeWord = useCallback(() => {
    setWakeWordOn(on => !on);
  }, []);

  return {
    status,
    transcript,
    wakeWordOn,
    speechAvailable,
    toggleWakeWord,
    stop: () => { stopRecognition(); setStatus(wakeWordOn ? 'listening' : 'off'); },
  };
}
