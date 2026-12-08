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
import { encodeWav } from '../audio/wav';
import { createWakeDetector, wakeWordSupported, type WakeWordDetector } from '../audio/wakeWord';
import { detectWake, stripWake, type WakeTarget } from '../utils/wakePhrases';
import { trimToSpeech } from '../audio/wakeMath';

// Re-exported so every caller and test keeps one import site for the words.
export { detectWake, stripWake };
export type { WakeTarget };

export type QuillVoiceStatus = 'off' | 'starting' | 'listening' | 'heard' | 'thinking' | 'speaking' | 'unavailable';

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

/**
 * Lowercase words only, for comparing what was heard with what we said.
 * The wake words themselves live in utils/wakePhrases, which tolerates the
 * spellings a transcriber produces; this is only used for the echo check.
 */
function normalise(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
}

export function useQuillVoice({ onCommand, tutorActive = false, onWake, onInterrupt, onStop }: QuillVoiceOptions) {
  const [status, setStatus] = useState<QuillVoiceStatus>('off');
  const [transcript, setTranscript] = useState('');
  /**
   * The last thing the transcriber wrote, kept even after a wake word clears
   * the transcript.
   *
   * "The microphone lit up and nothing happened" is unfalsifiable without
   * this: the student cannot see that the transcriber wrote "High Quill", or
   * "Hi Will", or nothing at all. With it, the panel can say what was heard
   * and the difference is obvious.
   */
  const [lastHeard, setLastHeard] = useState('');
  /** Which assistant the microphone is currently routed to. */
  const [activeTarget, setActiveTarget] = useState<WakeTarget | null>(null);
  /**
   * The wake word the detector has just matched, before the transcript has
   * agreed.
   *
   * The model fires in milliseconds; the transcription takes a second or two.
   * Deriving the colour only from the transcript meant the button lit up long
   * after the student had stopped looking at it, so a caught wake word and a
   * missed one looked identical for as long as that took. This is the
   * "I think I heard it" state, and it is what makes the colour feedback
   * immediate.
   */
  const [cue, setCue] = useState<WakeTarget | null>(null);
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
  /** True while the recorder loop owns the microphone. */
  const chunkRef = useRef(false);
  /** The on-device wake word, when the models loaded. */
  const detectorRef = useRef<WakeWordDetector | null>(null);
  /** The Tutor page's level meter — measures loudness, never runs the model. */
  const gateRef = useRef<WakeWordDetector | null>(null);
  /** The deadline for hearing the question after a bare wake word. */
  const askTimerRef = useRef<number | null>(null);
  /** How long the assistant's colour stays on after its command is taken. */
  const releaseTimerRef = useRef<number | null>(null);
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

  /**
   * Stop the recorder loop, leaving the microphone stream and the detector
   * alone. Used when the question after a wake word has been heard, and when
   * the student leaves the Tutor page.
   */
  const stopChunkLoop = useCallback(() => {
    chunkRef.current = false;
    if (timerRef.current) { window.clearInterval(timerRef.current); timerRef.current = null; }
    if (askTimerRef.current) { window.clearTimeout(askTimerRef.current); askTimerRef.current = null; }
    const recorder = recorderRef.current;
    recorderRef.current = null;
    if (recorder) {
      recorder.onstop = null;
      try { recorder.stop(); } catch {}
    }
  }, []);

  /** Stop the on-device detector and release its audio graph. */
  const stopDetector = useCallback(() => {
    const detector = detectorRef.current;
    detectorRef.current = null;
    if (detector) {
      try { detector.close(); } catch {}
    }
  }, []);

  /** Stop the Tutor page's level meter. */
  const stopGate = useCallback(() => {
    const gate = gateRef.current;
    gateRef.current = null;
    if (gate) {
      try { gate.close(); } catch {}
    }
  }, []);

  /** Stop every listening path, including the desktop recorder fallback. */
  const stopListening = useCallback(() => {
    stopRecognition();
    stopChunkLoop();
    stopDetector();
    stopGate();
    if (releaseTimerRef.current) { window.clearTimeout(releaseTimerRef.current); releaseTimerRef.current = null; }
    fallbackRef.current = false;
    failedRef.current = 0;
    streamRef.current?.getTracks().forEach(track => track.stop());
    streamRef.current = null;
    setCue(null);
  }, [stopChunkLoop, stopDetector, stopGate, stopRecognition]);

  /**
   * Show which assistant holds the microphone.
   *
   * The colour has to be a *change* every time or it stops carrying
   * information: once a wake word had been caught the button used to stay teal
   * for the rest of the session, so the next wake word produced no visible
   * reaction at all. The target is therefore released after the command has
   * been taken, and the microphone returns to neutral until the next catch.
   */
  const holdTarget = useCallback((target: WakeTarget) => {
    if (releaseTimerRef.current) { window.clearTimeout(releaseTimerRef.current); releaseTimerRef.current = null; }
    setActiveTarget(target);
  }, []);

  /** Let the colour land, then go back to neutral. */
  const releaseTarget = useCallback((holdMs = 1_400) => {
    if (releaseTimerRef.current) window.clearTimeout(releaseTimerRef.current);
    releaseTimerRef.current = window.setTimeout(() => {
      releaseTimerRef.current = null;
      setActiveTarget(null);
    }, holdMs);
  }, []);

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
        releaseTarget();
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
      holdTarget(wake);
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
        releaseTarget();
        return;
      }

      armedRef.current = wake;
      setStatus('heard');
    }
  }, [holdTarget, releaseTarget]);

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

  /** Open the microphone once; every listening path shares the one stream. */
  const openStream = useCallback(async (): Promise<MediaStream | null> => {
    if (streamRef.current) return streamRef.current;
    if (!navigator?.mediaDevices?.getUserMedia) {
      setStatus('unavailable');
      setError('This app cannot reach a microphone. Voice needs a browser or the desktop app with a microphone attached.');
      return null;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        // Echo cancellation is what keeps the assistant's own voice out of the
        // microphone. Without it the detector can hear a reply and wake the
        // assistant that is reading it.
        audio: { echoCancellation: true },
      });
      streamRef.current = stream;
      return stream;
    } catch (e: any) {
      setStatus('unavailable');
      setError(e?.name === 'NotAllowedError'
        ? 'Microphone access is blocked. Allow the microphone for this app, then reload.'
        : 'No microphone was found. Plug one in, then reload.');
      return null;
    }
  }, []);

  /**
   * The transcribing fallback: record short chunks and ask the server what
   * they said.
   *
   * This is what the app did all the time before the on-device detector, and
   * it is still what the Tutor page uses — there is no acoustic model for
   * "Hi Tutor", so that phrase can only be found in a transcript.
   */
  const startChunkedListening = useCallback(async (
    existing?: MediaStream,
    options: { untilDisarmed?: boolean; gate?: () => boolean } = {},
  ): Promise<boolean> => {
    if (chunkRef.current) return true;
    const stream = existing ?? streamRef.current ?? await openStream();
    if (!stream) return false;

    fallbackRef.current = true;
    chunkRef.current = true;
    const recorder = new MediaRecorder(stream);
    recorderRef.current = recorder;

    recorder.ondataavailable = async (e: any) => {
      if (!e.data?.size) return;
      const blob = new Blob([e.data], { type: recorder.mimeType || 'audio/webm' });
      if (blob.size < 1200) return;
      // A room nobody spoke in produces a clip too. Sending it buys a
      // transcript that says nothing, which is the cost this whole change
      // exists to remove — so ask the level meter first.
      if (options.gate && !options.gate()) return;
      try {
        const text = await transcribeOnServer(blob);
        failedRef.current = 0;
        const heard = text.trim();
        // What the transcriber heard, on screen, so a missed wake word can be
        // diagnosed instead of guessed at.
        if (heard) setTranscript(heard);
        if (heard) setLastHeard(heard);
        if (heard) handleHeard(heard);
        // A bare wake word arms the assistant and nothing else. Once the
        // question has been taken, stop paying for clips.
        if (options.untilDisarmed && !armedRef.current) stopChunkLoop();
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

    // Waiting for the question must not last for ever: a bare "Hi Quill" and
    // then silence should go back to costing nothing — and the button should
    // stop claiming an assistant is listening when nobody said anything.
    if (options.untilDisarmed) {
      askTimerRef.current = window.setTimeout(() => {
        armedRef.current = null;
        stopChunkLoop();
        setStatus(current => (current === 'heard' ? 'listening' : current));
        releaseTarget(0);
      }, 15_000);
    }
    return true;
  }, [handleHeard, openStream, releaseTarget, stopChunkLoop, stopListening, transcribeOnServer]);

  /** Where the detector sends a wake, resolved late so it is never stale. */
  const captureRef = useRef<(target: WakeTarget) => Promise<void>>(async () => {});

  /**
   * Start listening locally.
   *
   * Returns false when the models cannot load, so the caller can fall back to
   * transcribing — a missing model costs the saving, not the feature.
   *
   * The target decides *which* model: Copilot's phrase everywhere, the tutor's
   * phrase on its own page. Both are the same network with a different head.
   */
  const startDetector = useCallback(async (
    stream: MediaStream,
    target: WakeTarget = 'assistant',
  ): Promise<boolean> => {
    if (detectorRef.current) return true;
    if (!wakeWordSupported()) return false;
    try {
      const detector = await createWakeDetector({
        model: target === 'tutor' ? 'tutor' : undefined,
        onWake: () => { void captureRef.current(target); },
      });
      detector.attach(stream);
      detectorRef.current = detector;
      return true;
    } catch (err) {
      console.warn('[voice] on-device wake word unavailable, transcribing instead:', err);
      return false;
    }
  }, []);

  /**
   * A wake word was heard locally. Send the audio that contains it, then
   * listen for the question if it did not come in the same breath.
   */
  const captureFromWake = useCallback(async (target: WakeTarget = 'assistant') => {
    const detector = detectorRef.current;
    if (!detector) return;
    // The Tutor page is already transcribing; let that path answer.
    if (chunkRef.current) return;

    // The model has just matched the phrase, which is the moment the student
    // wants to see. The transcript will take a second or two to agree; the
    // colour must not wait for it. Which colour is decided by which model
    // fired, not by what the transcriber later writes.
    setCue(target);

    // The phrase is at the end of the buffer and the rest is room tone.
    // Trimming to the voiced part is what makes the transcript start with the
    // wake word rather than with a second of silence.
    const wav = encodeWav(trimToSpeech(detector.tail(3)));
    // The phrase is in the buffer; clearing it stops the same "Hi Quill"
    // firing again once the refractory window expires.
    detector.reset();

    try {
      const text = await transcribeOnServer(wav);
      failedRef.current = 0;
      const heard = text.trim();
      // Show what was heard. Without this, "the microphone lit up and nothing
      // happened" cannot be checked by anybody: the student cannot see that
      // the transcriber wrote "High Quill" instead of "Hi Quill".
      setTranscript(heard);
      if (heard) setLastHeard(heard);
      if (heard) handleHeard(heard);
      if (armedRef.current) {
        await startChunkedListening(streamRef.current ?? undefined, { untilDisarmed: true });
      }
    } catch (err: any) {
      failedRef.current += 1;
      if (failedRef.current < 3) return;
      setStatus('unavailable');
      setError(err?.message || 'The microphone cannot reach the voice service.');
      stopListening();
    } finally {
      // Confirmed or declined, the "catching" state is over. If the words did
      // not address an assistant the button falls back to neutral, which is
      // itself the answer: that sound was not the wake word.
      setCue(null);
    }
  }, [handleHeard, startChunkedListening, stopListening, transcribeOnServer]);

  /**
   * The Tutor page without its own model: transcribe, but only what somebody
   * spoke into.
   *
   * This is the fallback for a build whose tutor model is missing. It does not
   * follow that the page should transcribe an empty room, which is what it
   * used to do — a clip every three seconds, all night. The level meter
   * answers one question, "was there a voice just now?", and the recorder only
   * pays when the answer is yes.
   */
  const startTutorListening = useCallback(async (stream: MediaStream): Promise<boolean> => {
    if (!gateRef.current && wakeWordSupported()) {
      try {
        const gate = await createWakeDetector({ gateOnly: true });
        gate.attach(stream);
        gateRef.current = gate;
      } catch (err) {
        console.warn('[voice] no level meter, the tutor page will transcribe everything:', err);
      }
    }
    const gate = gateRef.current;
    return startChunkedListening(stream, gate
      ? { gate: () => gate.heardSpeechWithin(3_500) }
      : {});
  }, [startChunkedListening]);

  captureRef.current = captureFromWake;

  /**
   * The Tutor page: its own wake word, heard on the device.
   *
   * The tutor used to exist only as a transcript, so this page paid for a
   * transcription every time anybody spoke. With a model of its own it behaves
   * exactly like Copilot does everywhere else — free to listen, one call only
   * after "Hi Tutor" is actually heard.
   */
  const startTutorPath = useCallback(async (stream: MediaStream): Promise<boolean> => {
    if (await startDetector(stream, 'tutor')) return true;
    // No tutor model in this build — fall back to reading transcripts.
    return startTutorListening(stream);
  }, [startDetector, startTutorListening]);

  /**
   * The path that listens without speech recognition: the detector where it
   * can run, transcribing where it cannot.
   *
   * Both the "no recogniser here" case and the "recogniser exists but is
   * broken" case must come through here. Sending the broken case straight to
   * the recorder is how the desktop app ended up transcribing everything.
   */
  const startServerPath = useCallback(async (): Promise<boolean> => {
    const stream = await openStream();
    // openStream has already said why it failed, and set the status.
    if (!stream) return false;
    fallbackRef.current = true;

    // The page decides which phrase is being listened for, so the two
    // assistants never answer over each other.
    if (tutorActiveRef.current) return startTutorPath(stream);
    if (await startDetector(stream, 'assistant')) return true;
    // No models, no detector — fall back to the path that always worked.
    return startChunkedListening(stream);
  }, [openStream, startChunkedListening, startDetector, startTutorPath]);

  // The recognition error handler needs a way into the fallback, but the two
  // callbacks depend on each other. A ref breaks the cycle.
  startFallbackRef.current = startServerPath;

  /** Open whichever listening path this environment supports. */
  const startListening = useCallback(async () => {
    setStatus('starting');
    setError(null);

    if (startRecognition(handleHeard)) {
      setStatus('listening');
      return;
    }

    // The desktop app has no speech recognition, so it has to listen itself.
    setSpeechAvailable(false);
    if (await startServerPath()) setStatus('listening');
  }, [handleHeard, startRecognition, startServerPath]);

  // ── always on, for as long as the app is open ──────────────────────────
  useEffect(() => {
    void startListening();
    return () => stopListening();
  }, [startListening, stopListening]);

  /**
   * Moving between the Tutor page and the rest of the app changes which phrase
   * the microphone is listening for. One detector runs at a time: two would
   * score the same audio twice for nothing, and the page already decides which
   * assistant may answer.
   */
  useEffect(() => {
    if (!fallbackRef.current || recognitionRef.current) return;
    const stream = streamRef.current;
    if (!stream) return;
    if (tutorActive) {
      stopChunkLoop();
      stopDetector();
      void startTutorPath(stream);
    } else {
      stopChunkLoop();
      stopGate();
      // The tutor model has to go: it only knows "Hi Tutor", and leaving it
      // running would keep that phrase answering off its own page.
      stopDetector();
      void startDetector(stream, 'assistant');
    }
  }, [tutorActive, startDetector, startTutorPath, stopChunkLoop, stopDetector, stopGate]);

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
    if (status === 'unavailable' || status === 'off') { setActiveTarget(null); setCue(null); }
  }, [status]);

  /** Say something out loud with the shared natural voice. */
  const speak = useCallback((text: string) => {
    speakText(text);
  }, []);

  return {
    status,
    transcript,
    /** The last transcript, kept for diagnosis even after a wake clears it. */
    lastHeard,
    speechAvailable,
    /** Why the microphone is not hearing, when it is not. */
    error,
    /** Which assistant is currently selected by a wake word. */
    activeTarget,
    /** The wake word just caught, before the transcript has confirmed it. */
    cue,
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
