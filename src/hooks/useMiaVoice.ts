/**
 * useMiaVoice — the microphone.
 *
 * There is one assistant. She is called Mia, and she is the same assistant on
 * every page: the thing that used to be "Copilot" here and "the tutor" there
 * was never two products, it was one assistant with two front doors. Saying
 * her name anywhere reaches her.
 *
 * Two ways of listening:
 *
 *   wake word     the on-device model hears "Mia" and the transcript confirms
 *                 it. Cheap: nothing is sent anywhere until the name is heard.
 *   tutor mode    she transcribes the room, sentence by sentence, and decides
 *                 for herself whether a sentence deserves an answer. Expensive
 *                 per sentence, which is why it is a switch and not a default.
 *
 * Only one of them runs at a time. Tutor mode already transcribes everything,
 * so leaving the wake model running underneath would score the same audio
 * twice and let "Mia" be answered by both paths.
 *
 * Neither runs until `enabled` is true. Voice is off by default — see
 * hooks/useVoiceSettings — because opening a microphone on mount asks for
 * permission before the student has used anything and leaves a model scoring
 * every room in the world.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { speakText } from '../utils/speak';
import { isSpeaking as modelIsSpeaking } from '../audio/tts';
import { encodeWav } from '../audio/wav';
import { createWakeDetector, wakeWordSupported, type WakeWordDetector } from '../audio/wakeWord';
import { detectWake, matchWake, stripWake } from '../utils/wakePhrases';
import { trimToSpeech } from '../audio/wakeMath';
import { UtteranceSegmenter } from '../audio/segmenter';
import { readVoiceFailure } from '../utils/voiceErrors';
import { preloadWhisper, transcribeLocally } from '../audio/whisperLocal';

// Re-exported so every caller and test keeps one import site for the words.
export { detectWake, stripWake };

export type MiaVoiceStatus =
  | 'off' | 'starting' | 'listening' | 'heard' | 'thinking' | 'speaking'
  /** The provider asked to be left alone; the microphone is on but silent. */
  | 'waiting'
  | 'unavailable';

export interface MiaVoiceOptions {
  /** Called with what the student said, after addressing Mia. */
  onCommand: (text: string) => void;
  /** Mia was addressed. hasCommand is true for a same-breath request. */
  onWake?: (hasCommand: boolean) => void;
  /** A wake word arrived — cut off whatever Mia is saying. */
  onInterrupt?: () => void;
  /** The microphone is off (the student closed it). */
  onStop?: () => void;
  /**
   * Tutor mode heard a sentence. Return what Mia should say out loud, or
   * null/'' to stay quiet.
   *
   * The decision lives with the caller because only the caller knows what the
   * student is studying and what has already been said.
   */
  onUtterance?: (
    text: string,
    addressed?: boolean,
  ) => Promise<string | null | void> | string | null | void;
  /** Tutor mode: transcribe the room and decide, sentence by sentence. */
  tutorMode?: boolean;
  /**
   * Whether the microphone is allowed to run at all.
   *
   * Off unless the student turned it on — see hooks/useVoiceSettings. This is
   * a hard gate, not a hint: nothing opens a device, a model or a socket
   * while it is false, and flipping it starts or stops the whole pipeline.
   */
  enabled?: boolean;
}

/**
 * Lowercase words only, for comparing what was heard with what we said.
 * The wake words themselves live in utils/wakePhrases, which tolerates the
 * spellings a transcriber produces; this is only used for the echo check.
 */
function normalise(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
}

/** A sentence this short carries no question worth a call. */
const MIN_AMBIENT_WORDS = 3;

export function useMiaVoice({
  onCommand, onWake, onInterrupt, onStop, onUtterance, tutorMode = false, enabled = false,
}: MiaVoiceOptions) {
  const [status, setStatus] = useState<MiaVoiceStatus>('off');
  const [transcript, setTranscript] = useState('');
  /**
   * The last thing the transcriber wrote, kept even after a wake word clears
   * the transcript.
   *
   * "The microphone lit up and nothing happened" is unfalsifiable without
   * this: the student cannot see that the transcriber wrote "Hey Mya", or
   * "Hey me a", or nothing at all. With it, the panel can say what was heard
   * and the difference is obvious.
   */
  const [lastHeard, setLastHeard] = useState('');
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
  const [catching, setCatching] = useState(false);
  /** Set for a moment after she has been addressed, so the colour changes. */
  const [addressed, setAddressed] = useState(false);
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
  const armedRef = useRef(false);
  /** True once the server path owns the microphone, so it is never started twice. */
  const fallbackRef = useRef(false);
  /** Consecutive transcription failures — one bad clip is not a broken mic. */
  const failedRef = useRef(0);
  /**
   * Silence this long before transcribing again, in epoch milliseconds.
   *
   * Set when the provider asks to be left alone. Tutor mode transcribes
   * every sentence, so without a floor here a throttled key is asked again
   * a second later, refused again, and the third refusal switches the
   * microphone off — which is how a busy minute ended the study session.
   */
  const cooldownUntilRef = useRef(0);

  const recognitionRef = useRef<any>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<number | null>(null);
  /** True while the recorder loop owns the microphone. */
  const chunkRef = useRef(false);
  /** The on-device wake word, when the models loaded. */
  const detectorRef = useRef<WakeWordDetector | null>(null);
  /** Tutor mode's sentence cutter. */
  const segmenterRef = useRef<UtteranceSegmenter | null>(null);
  /** True while an ambient sentence is being transcribed and answered. */
  const busyRef = useRef(false);
  /** The deadline for hearing the question after a bare wake word. */
  const askTimerRef = useRef<number | null>(null);
  /** How long the button's colour stays on after the name is heard. */
  const releaseTimerRef = useRef<number | null>(null);
  const commandRef = useRef(onCommand);
  const tutorModeRef = useRef(tutorMode);
  const wakeRef = useRef(onWake);
  const interruptRef = useRef(onInterrupt);
  const stopRef = useRef(onStop);
  const utteranceRef = useRef(onUtterance);
  /** The server fallback, reachable from the recognition error handler. */
  const startFallbackRef = useRef<(() => Promise<boolean>) | null>(null);

  commandRef.current = onCommand;
  tutorModeRef.current = tutorMode;
  wakeRef.current = onWake;
  interruptRef.current = onInterrupt;
  stopRef.current = onStop;
  utteranceRef.current = onUtterance;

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
   * alone. Used when the question after a wake word has been heard.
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

  /** Stop tutor mode's sentence cutter. */
  const stopSegmenter = useCallback(() => {
    const segmenter = segmenterRef.current;
    segmenterRef.current = null;
    if (segmenter) {
      try { segmenter.close(); } catch {}
    }
  }, []);

  /** Stop every listening path, including the desktop recorder fallback. */
  const stopListening = useCallback(() => {
    stopRecognition();
    stopChunkLoop();
    stopDetector();
    stopSegmenter();
    if (releaseTimerRef.current) { window.clearTimeout(releaseTimerRef.current); releaseTimerRef.current = null; }
    fallbackRef.current = false;
    failedRef.current = 0;
    // A cooldown belongs to a listening session. Switching the microphone off
    // and on again is the student asking for a fresh start, so the next
    // sentence is attempted rather than dropped.
    cooldownUntilRef.current = 0;
    busyRef.current = false;
    streamRef.current?.getTracks().forEach(track => track.stop());
    streamRef.current = null;
    setCatching(false);
    setAddressed(false);
  }, [stopChunkLoop, stopDetector, stopRecognition, stopSegmenter]);

  /**
   * Show that Mia heard her name.
   *
   * The colour has to be a *change* every time or it stops carrying
   * information: once a wake word had been caught the button used to stay
   * teal for the rest of the session, so the next wake word produced no
   * visible reaction at all. It is therefore released shortly after.
   */
  const holdAddressed = useCallback(() => {
    if (releaseTimerRef.current) { window.clearTimeout(releaseTimerRef.current); releaseTimerRef.current = null; }
    setAddressed(true);
  }, []);

  /** Let the colour land, then go back to neutral. */
  const releaseAddressed = useCallback((holdMs = 1_400) => {
    if (releaseTimerRef.current) window.clearTimeout(releaseTimerRef.current);
    releaseTimerRef.current = window.setTimeout(() => {
      releaseTimerRef.current = null;
      setAddressed(false);
    }, holdMs);
  }, []);

  /**
   * What to do with a phrase the microphone heard.
   *
   * A wake word arms Mia; the words after it are the ask. Anything else is
   * ignored — that is what "ignore the surrounding sounds and just continue
   * working" means.
   */
  const handleHeard = useCallback((text: string) => {
    const clean = text.trim();
    if (!clean) return;
    // Do not transcribe our own greeting back in as the student's question.
    if (normalise(clean).includes('how can i help you')) return;

    if (armedRef.current) {
      armedRef.current = false;
      // A new wake phrase is a new request; ordinary speech is the ask for the
      // assistant that was armed.
      if (!detectWake(clean, tutorModeRef.current)) {
        const ask = stripWake(clean, tutorModeRef.current) || clean;
        setStatus('listening');
        commandRef.current(ask);
        releaseAddressed();
        return;
      }
    }

    if (detectWake(clean, tutorModeRef.current)) {
      // Hearing her name means the microphone works; any older complaint
      // about it is no longer true.
      setError(null);
      setTranscript('');
      holdAddressed();
      const rest = stripWake(clean, tutorModeRef.current);
      interruptRef.current?.();
      wakeRef.current?.(Boolean(rest));

      // The request can come in the same breath — "Mia, open my notes" — or in
      // the next one. Both have to work.
      if (rest) {
        armedRef.current = false;
        setStatus('listening');
        commandRef.current(rest);
        releaseAddressed();
        return;
      }

      armedRef.current = true;
      setStatus('heard');
    }
  }, [holdAddressed, releaseAddressed]);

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
   * Transcribe one utterance: here if the model is loaded, on the server if
   * it is not.
   *
   * The order matters. Local first means a loaded model costs nothing and
   * cannot be rate-limited; falling back to the server means a missing model,
   * a failed download or a runtime that will not start costs exactly what the
   * app cost before this existed — nothing more.
   */
  const transcribe = useCallback(async (samples: Float32Array): Promise<string> => {
    const local = await transcribeLocally(samples);
    if (local !== null) return local;
    return transcribeOnServer(encodeWav(samples));
  }, [transcribeOnServer]);

  /** True while the provider has asked to be left alone. */
  const coolingDown = useCallback(() => Date.now() < cooldownUntilRef.current, []);

  /**
   * Decide what a failed transcription means, and do the least damaging
   * thing about it.
   *
   * A throttle is not a fault: the key is fine and the only mistake would be
   * to ask again immediately. So it costs nothing but a pause — the strike
   * counter is cleared, the status says so, and listening resumes by itself
   * when the provider's own delay has passed.
   *
   * A refused key is the opposite: no amount of waiting will help, so the
   * microphone stops and leaves a reason behind. Anything else gets three
   * tries before it is treated as the second case.
   */
  const noteVoiceFailure = useCallback((err: unknown, where: 'wake' | 'tutor') => {
    const failure = readVoiceFailure(err);

    if (failure.kind === 'auth') {
      setStatus('unavailable');
      setError(failure.message);
      stopListening();
      return;
    }

    cooldownUntilRef.current = Date.now() + failure.retryAfterMs;

    if (failure.kind === 'rate-limit') {
      failedRef.current = 0;
      setError(null);
      setStatus('waiting');
      window.setTimeout(() => {
        setStatus(current => (current === 'waiting' ? 'listening' : current));
      }, failure.retryAfterMs);
      return;
    }

    failedRef.current += 1;
    if (failedRef.current < 3) return;
    setStatus('unavailable');
    setError(
      failure.message ||
        (where === 'tutor'
          ? 'Tutor mode cannot reach the voice service.'
          : 'The microphone cannot reach the voice service.'),
    );
    stopListening();
  }, [stopListening]);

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
        // Echo cancellation is what keeps Mia's own voice out of the
        // microphone. Without it she can hear her reply and answer herself.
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
   * it is still the last resort for a build whose models will not load.
   */
  const startChunkedListening = useCallback(async (
    existing?: MediaStream,
    options: { untilDisarmed?: boolean } = {},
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
      try {
        const text = await transcribeOnServer(blob);
        failedRef.current = 0;
        const heard = text.trim();
        // What the transcriber heard, on screen, so a missed wake word can be
        // diagnosed instead of guessed at.
        if (heard) setTranscript(heard);
        if (heard) setLastHeard(heard);
        if (heard) handleHeard(heard);
        // A bare wake word arms Mia and nothing else. Once the question has
        // been taken, stop paying for clips.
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

    // Waiting for the question must not last for ever: a bare "Mia" and then
    // silence should go back to costing nothing — and the button should stop
    // claiming she is listening when nobody said anything.
    if (options.untilDisarmed) {
      askTimerRef.current = window.setTimeout(() => {
        armedRef.current = false;
        stopChunkLoop();
        setStatus(current => (current === 'heard' ? 'listening' : current));
        releaseAddressed(0);
      }, 15_000);
    }
    return true;
  }, [handleHeard, openStream, releaseAddressed, stopChunkLoop, stopListening, transcribeOnServer]);

  /** Where the detector sends a wake, resolved late so it is never stale. */
  const captureRef = useRef<() => Promise<void>>(async () => {});

  /**
   * Start listening for her name on the device.
   *
   * Returns false when the models cannot load, so the caller can fall back to
   * transcribing — a missing model costs the saving, not the feature.
   */
  const startDetector = useCallback(async (stream: MediaStream): Promise<boolean> => {
    if (detectorRef.current) return true;
    if (!wakeWordSupported()) return false;
    try {
      const detector = await createWakeDetector({
        onWake: () => { void captureRef.current(); },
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
   * Her name was heard locally. Send the audio that contains it, then listen
   * for the question if it did not come in the same breath.
   */
  const captureFromWake = useCallback(async () => {
    const detector = detectorRef.current;
    if (!detector) return;
    // Tutor mode is already transcribing; let that path answer.
    if (chunkRef.current || segmenterRef.current) return;
    // Her name was heard, but the provider is still asking for quiet. Asking
    // it to transcribe now would be refused and counted against the
    // microphone, so the button says what it is waiting for instead.
    if (coolingDown()) { setStatus('waiting'); return; }

    // The model has just matched the name, which is the moment the student
    // wants to see. The transcript will take a second or two to agree; the
    // colour must not wait for it.
    setCatching(true);

    // The name is at the end of the buffer and the rest is room tone.
    // Trimming to the voiced part is what makes the transcript start with the
    // name rather than with a second of silence.
    const samples = trimToSpeech(detector.tail(3));
    // The name is in the buffer; clearing it stops the same "Mia" firing
    // again once the refractory window expires.
    detector.reset();

    try {
      const text = await transcribe(samples);
      failedRef.current = 0;
      const heard = text.trim();
      setTranscript(heard);
      if (heard) setLastHeard(heard);
      if (heard) handleHeard(heard);
      if (armedRef.current) {
        await startChunkedListening(streamRef.current ?? undefined, { untilDisarmed: true });
      }
    } catch (err) {
      noteVoiceFailure(err, 'wake');
    } finally {
      // Confirmed or declined, the "catching" state is over. If the words did
      // not address her the button falls back to neutral, which is itself the
      // answer: that sound was not her name.
      setCatching(false);
    }
  }, [coolingDown, handleHeard, noteVoiceFailure, startChunkedListening, transcribe]);

  captureRef.current = captureFromWake;

  /**
   * Transcribe one finished sentence, then let the caller decide.
   */
  const handleUtterance = useCallback(async (samples: Float32Array) => {
    // She is talking. Anything the microphone catches now is either her own
    // voice or somebody talking over her, and both are better dropped. The
    // model voice plays through Web Audio, so `speechSynthesis.speaking` never
    // reports it — without the second check her answer is transcribed and
    // asked back to her.
    if (busyRef.current) return;
    if (typeof window !== 'undefined' && window.speechSynthesis?.speaking) return;
    if (modelIsSpeaking()) return;
    // The provider asked for quiet. A sentence heard now is dropped rather
    // than queued: it is already stale by the time the wait is over, and
    // asking again is what kept the limit tripped.
    if (coolingDown()) return;

    busyRef.current = true;
    try {
      const text = (await transcribe(trimToSpeech(samples))).trim();
      failedRef.current = 0;
      if (!text) return;
      setTranscript(text);
      setLastHeard(text);

      // Her name on its own is the student turning to her: "Mia" and then
      // whatever they are about to say. She is already listening, so the only
      // useful thing to do is say so — waiting for a request nobody has made
      // yet is how the name ends up feeling broken. No request is spent.
      const addressed = matchWake(text, true);
      if (addressed && !addressed.rest) {
        holdAddressed();
        releaseAddressed(2_000);
        setStatus('speaking');
        speakText('Yes?');
        window.setTimeout(() => setStatus(s => (s === 'speaking' ? 'listening' : s)), 1_500);
        return;
      }

      // Filler is not worth a call. Being named is evidence enough on its own,
      // so the floor only applies to sentences that never address her —
      // "Mia, help" is short and is still a request.
      if (!addressed && text.split(/\s+/).filter(Boolean).length < MIN_AMBIENT_WORDS) return;

      // Whether the student named her decides how the sentence is answered:
      // a direct question deserves the tutor, a remark in the room deserves
      // the copilot's ear. The caller decides that, so the answer goes with
      // the flag.
      const reply = await utteranceRef.current?.(text, addressed !== null);
      if (typeof reply === 'string' && reply.trim()) {
        // The student addressed her by name inside the sentence — show it.
        if (addressed) { holdAddressed(); releaseAddressed(2_000); }
        setStatus('speaking');
        speakText(reply.trim());
        // Roughly the length of the reply, so the button is not claiming to
        // listen while she is still talking.
        const hold = Math.min(20_000, 1_200 + reply.length * 55);
        window.setTimeout(() => setStatus(s => (s === 'speaking' ? 'listening' : s)), hold);
      }
    } catch (err) {
      noteVoiceFailure(err, 'tutor');
    } finally {
      busyRef.current = false;
    }
  }, [coolingDown, holdAddressed, noteVoiceFailure, releaseAddressed, transcribe]);

  /**
   * Tutor mode: listen to the room and answer what deserves it.
   *
   * The sentence boundary comes from the audio (see segmenter.ts), not from a
   * timer, because a sentence cut in half produces an answer to half a
   * question. Each finished sentence is transcribed, and the caller decides
   * whether it was about the subject at hand — that decision needs the
   * conversation, which the microphone does not have.
   */
  const startTutorMode = useCallback(async (stream: MediaStream): Promise<boolean> => {
    if (segmenterRef.current) return true;
    const segmenter = new UtteranceSegmenter({
      onUtterance: (samples) => { void handleUtterance(samples); },
    });
    segmenter.attach(stream);
    segmenterRef.current = segmenter;
    return true;
  }, [handleUtterance]);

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

    if (tutorModeRef.current) return startTutorMode(stream);
    if (await startDetector(stream)) return true;
    // No models, no detector — fall back to the path that always worked.
    return startChunkedListening(stream);
  }, [openStream, startChunkedListening, startDetector, startTutorMode]);

  // The recognition error handler needs a way into the fallback, but the two
  // callbacks depend on each other. A ref breaks the cycle.
  startFallbackRef.current = startServerPath;

  /** Open whichever listening path this environment supports. */
  const startListening = useCallback(async () => {
    setStatus('starting');
    setError(null);

    // Start loading the speech model now, so the download overlaps with the
    // student reading the page instead of with the first sentence they say.
    // Sentences said before it finishes go to the server, as before.
    preloadWhisper();

    // Tutor mode needs the raw audio, which speech recognition does not give
    // us — it hands over text and nothing else. So tutor mode always takes
    // the server path, even where a recogniser exists.
    if (tutorModeRef.current) {
      if (await startServerPath()) setStatus('listening');
      return;
    }

    if (startRecognition(handleHeard)) {
      setStatus('listening');
      return;
    }

    // The desktop app has no speech recognition, so it has to listen itself.
    setSpeechAvailable(false);
    if (await startServerPath()) setStatus('listening');
  }, [handleHeard, startRecognition, startServerPath]);

  // ── on only while the student says so ──────────────────────────────────
  // This used to run on mount for everybody, which asked for the microphone
  // before the student had used anything, opened the browser's speech service
  // for people who never speak, and left the wake model scoring every room in
  // the world. Now nothing is opened until `enabled` is true, and turning it
  // off closes the device again rather than leaving it idle-but-open.
  useEffect(() => {
    if (!enabled) {
      stopListening();
      setStatus('off');
      return;
    }
    void startListening();
    return () => stopListening();
  }, [enabled, startListening, stopListening]);

  /**
   * Turning tutor mode on or off swaps the whole listening strategy.
   *
   * One path runs at a time. The wake model is pointless while every sentence
   * is already being transcribed, and the browser's recogniser cannot hand
   * over the raw audio tutor mode needs — so the swap is a teardown and a
   * fresh start rather than two things running side by side.
   */
  const startedRef = useRef(false);
  useEffect(() => {
    if (!startedRef.current) { startedRef.current = true; return; }
    // The microphone is off; the effect above owns starting it. Restarting
    // here would open the device for someone who never turned voice on, just
    // because they happened to toggle tutor mode.
    if (!enabled) return;
    stopListening();
    void startListening();
  }, [enabled, tutorMode, startListening, stopListening]);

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
  // through it. Clearing the colour keeps the button honest.
  useEffect(() => {
    if (status === 'unavailable' || status === 'off') { setAddressed(false); setCatching(false); }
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
    /** True for a moment after her name was heard. */
    addressed,
    /** The wake word just caught, before the transcript has confirmed it. */
    catching,
    /** True when the microphone is allowed to run and is not shut down. */
    alwaysOn: enabled && status !== 'off',
    speak,
    /** Start listening again after a failure, without a reload. */
    retry,
    stop: () => {
      stopListening();
      setStatus('off');
      setAddressed(false);
      setError(null);
      stopRef.current?.();
    },
  };
}
