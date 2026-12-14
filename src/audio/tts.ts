/**
 * tts.ts — Mia's voice, rendered by the model rather than the operating system.
 *
 * Why this exists: `speechSynthesis` can only use the voices the machine has
 * installed. A stock Windows machine has the legacy SAPI set — Hazel, Zira,
 * George — and nothing else, because the good neural voices are an optional
 * download almost nobody makes. So the app was reading a tutor's explanation
 * of fractions in a 2006-era formant synthesiser, and no amount of voice
 * selection in the browser could fix it: the voice was not there to pick.
 *
 * Three things shape this:
 *
 *   Playback is streamed, one sentence at a time. The next sentence is asked
 *   for before the current one has finished. Waiting for a whole answer to be
 *   rendered before starting would make her feel slower than the robotic
 *   voice she replaced, which is the one regression nobody would accept in
 *   exchange for sounding better.
 *
 *   One sentence per request, always. Rendering two or three sentences in one
 *   request makes them *contiguous* — which looks like a fix for the pause
 *   between sentences — but it also makes the model read them as one
 *   utterance, and they run into each other instead of being spoken as
 *   separate lines. That is a different voice, not a faster one, and the
 *   student chose this voice. v0.2.39 shipped the grouped version by mistake
 *   and was reverted in v0.2.40. The gap is handled by asking earlier
 *   (`REQUESTS_AHEAD`) and by how much silence goes *between* lines
 *   (`pauseAfter`), neither of which can change a single sample.
 *
 *   Nothing here is allowed to throw into the caller. A missing key, a
 *   throttle, no network, an audio device that will not start — every one
 *   returns false so the caller falls back to the browser voice it was using
 *   before. A worse voice is a disappointment; silence is a bug.
 *
 *   Repeated lines are remembered. The greeting is the same sentence every
 *   time the wake word fires, and speech is billed per audio token. Speaking
 *   "Hi Sam. Mia here. How can I help you?" for the hundredth time should not
 *   cost the hundredth time.
 */
import { speakAudio } from '../api/ai';
import { pauseAfter } from './pacing';

/** One decoded line, kept so a repeated sentence costs nothing. */
interface CachedLine {
  pcm: ArrayBuffer;
  sampleRate: number;
}

/**
 * What the caller wants to hear.
 *
 * `voice` is a Gemini voice name; omitting it lets the server use its default,
 * which is what happens until a student changes it.
 *
 * `rate` is a playback multiplier, not a render instruction — it is applied to
 * the decoded samples on this side, because the speech API has no numeric rate
 * parameter. See `miaVoices.ts` for what that costs in pitch.
 */
export interface SpeechOptions {
  voice?: string;
  rate?: number;
}

/** How many distinct lines to remember. A session's worth of greetings. */
const CACHE_LIMIT = 24;

/**
 * How many sentences to ask for ahead of the one being spoken.
 *
 * This is the only latency knob that cannot change her voice: it moves *when*
 * a sentence is requested, never what is requested or how it is rendered. One
 * ahead was the original behaviour, and a short sentence can be asked for and
 * spoken before its render returns — which is the pause the student heard.
 * Two ahead gives the render a whole extra sentence of playback to hide in.
 *
 * Kept at two rather than more: every sentence in the window is a concurrent
 * request, and a throttled key that refuses them turns a pause into silence.
 */
const REQUESTS_AHEAD = 2;

let context: AudioContext | null = null;
let generation = 0;
const playing = new Set<AudioBufferSourceNode>();
const cache = new Map<string, CachedLine>();

/**
 * How long to wait for the audio context to start before giving up on it.
 *
 * Short on purpose: this sits between the student asking something and her
 * answering, so waiting is worse than speaking in the fallback voice.
 */
const RESUME_DEADLINE_MS = 400;

/**
 * How long to wait for a rendered sentence.
 *
 * The first one is tighter than the rest. A cold serverless function can take
 * several seconds, and by then the student has been staring at silence — the
 * browser voice answering promptly is the better trade. Later sentences are
 * already covered by the one playing, so they can afford to wait.
 *
 * The later deadline is sized against the longest line the splitter will hand
 * over (`MODEL_CHUNK_MAX`): rendering costs roughly what there is to say, so a
 * deadline that suited a 260-character line is too tight once a line can be
 * 360. Missing this deadline does not degrade — it drops the line and the
 * answer stops there, which is far worse than waiting a few more seconds.
 */
const FIRST_LINE_DEADLINE_MS = 4_000;
const LINE_DEADLINE_MS = 11_000;

/**
 * Resolve with the promise's value, or null if it takes too long.
 *
 * Exists because `AudioContext.resume()` **does not settle** when the page has
 * never been interacted with: it stays pending until a gesture arrives, which
 * may be never. Awaiting it unconditionally is what silenced the app in
 * v0.2.37 — the await never returned, so the caller never fell back, and the
 * microphone looked broken.
 */
function withDeadline<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  return new Promise<T | null>((resolve) => {
    const timer = setTimeout(() => resolve(null), ms);
    promise.then(
      (value) => { clearTimeout(timer); resolve(value); },
      () => { clearTimeout(timer); resolve(null); },
    );
  });
}

/**
 * Whether the context can actually be heard.
 *
 * A function rather than an inline comparison because `resume()` changes the
 * state asynchronously: TypeScript narrows `ctx.state` at the first check and
 * then insists the second one is impossible, which is the whole point here.
 */
function isRunning(ctx: AudioContext): boolean {
  return (ctx.state as AudioContextState) === 'running';
}

/** The shared output context, or null where audio is unavailable. */
function audioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor = window.AudioContext
    ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!context || context.state === 'closed') {
    try { context = new Ctor(); } catch { return null; }
  }
  return context;
}

/**
 * Start the audio context on the first real interaction, so it is already
 * running by the time she has something to say.
 *
 * A page cannot start audio until it has been interacted with, and a
 * microphone event is not an interaction. Without this, the first greeting
 * after a fresh launch would either wait for a click that may never come or
 * be spoken in the fallback voice. The desktop build additionally passes
 * `--autoplay-policy=no-user-gesture-required` to the webview, which is what
 * makes a voice-first app work without touching anything; this covers the
 * browser build and any platform where that argument is ignored.
 */
export function installAudioUnlock(): () => void {
  if (typeof window === 'undefined') return () => {};

  const events = ['pointerdown', 'keydown', 'touchstart'] as const;

  const stop = () => {
    for (const name of events) window.removeEventListener(name, unlock, true);
  };

  function unlock() {
    const ctx = audioContext();
    if (!ctx) { stop(); return; }
    if (ctx.state === 'running') { stop(); return; }
    // Called from inside the gesture, so this one does settle.
    void ctx.resume().then(() => {
      if (context?.state === 'running') stop();
    }).catch(() => stop());
  }

  for (const name of events) window.addEventListener(name, unlock, true);
  return stop;
}

/** Turn the API's little-endian 16-bit PCM into something playable. */
function toAudioBuffer(ctx: AudioContext, line: CachedLine): AudioBuffer | null {
  const samples = line.pcm.byteLength >> 1;
  if (!samples) return null;
  try {
    const buffer = ctx.createBuffer(1, samples, line.sampleRate);
    const channel = buffer.getChannelData(0);
    const view = new DataView(line.pcm);
    for (let i = 0; i < samples; i += 1) {
      channel[i] = view.getInt16(i * 2, true) / 32_768;
    }
    return buffer;
  } catch {
    return null;
  }
}

function remember(text: string, line: CachedLine): void {
  // Cheap FIFO: the oldest line is the least likely to be said again.
  if (cache.size >= CACHE_LIMIT) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(text, line);
}
/** Stop everything immediately. Called when a new reply interrupts this one. */
export function stopModelSpeech(): void {
  generation += 1;
  for (const source of playing) {
    try { source.stop(); } catch { /* already finished */ }
  }
  playing.clear();
}

/**
 * Whether anything of hers is audible, or about to be.
 *
 * The microphone needs this. In tutor mode she is listening while she talks,
 * and a sentence of her own answer coming back through the microphone is
 * transcribed as the student's next question — a loop that sounds like a
 * conversation with somebody who is not in the room. `speechSynthesis.speaking`
 * covers the browser voice; this covers the model voice, which plays through
 * Web Audio and therefore never touches that flag.
 */
export function isSpeaking(): boolean {
  return playing.size > 0;
}

/** Test seam: forget the cache and any audio context. */
export function resetModelSpeechForTests(): void {
  stopModelSpeech();
  cache.clear();
  context = null;
}

/**
 * Speak these sentences with the model.
 *
 * Returns false only if **nothing** was spoken — which is the signal to fall
 * back to the browser voice. Once the first sentence is audible a later
 * failure returns true: the student has already heard Mia start, and
 * restarting the whole answer in a different voice would be worse than
 * letting it stop.
 */
export async function speakWithModel(
  chunks: string[],
  options: SpeechOptions = {},
): Promise<boolean> {
  const ctx = audioContext();
  if (!ctx || !chunks.length) return false;

  const mine = generation;
  const voice = options.voice;
  // A rate below 1 would be slower than the model spoke, which nothing asks
  // for; a wild value would be a bug in the caller rather than a preference.
  const rate = Number.isFinite(options.rate) && options.rate! > 0
    ? Math.min(1.5, Math.max(0.5, options.rate!))
    : 1;

  // The context has to be *running*, not merely asked to run. A suspended
  // context accepts scheduled sources without complaint and plays them to
  // nowhere, so treating "resume was called" as success produced silence that
  // the caller believed had been spoken. Bounded, because resume() never
  // settles without a user gesture — that hang is what broke the last release.
  if (!isRunning(ctx)) {
    await withDeadline(ctx.resume(), RESUME_DEADLINE_MS);
    if (!isRunning(ctx)) return false;
  }

  let started = false;
  /** Where the next sentence should begin, on the context's clock. */
  let nextStart = 0;

  const line = async (text: string): Promise<CachedLine | null> => {
    // The voice is part of the key. Cached audio is a *performance*, and the
    // same sentence in a different voice is a different performance — keyed on
    // the text alone, changing the voice would replay the previous one and the
    // new choice would look broken.
    const key = `${voice ?? ''}\u0000${text}`;
    const hit = cache.get(key);
    if (hit) return hit;
    try {
      const spoken = await speakAudio(text, voice);
      const value: CachedLine = { pcm: spoken.pcm, sampleRate: spoken.sampleRate };
      remember(key, value);
      return value;
    } catch {
      // Throttled, refused, offline, or no key: all of them mean "use the
      // voice that needs nothing".
      return null;
    }
  };

  /**
   * One request per sentence, started once and awaited once.
   *
   * The request is for `chunks[i]` exactly — a single sentence, on its own.
   * Nothing here joins sentences together, because that is what changed the
   * voice in v0.2.39.
   */
  const requests = new Map<number, Promise<CachedLine | null>>();
  const request = (i: number): Promise<CachedLine | null> => {
    if (i >= chunks.length) return Promise.resolve(null);
    let p = requests.get(i);
    if (!p) {
      p = line(chunks[i]);
      requests.set(i, p);
    }
    return p;
  };

  // Fill the window before anything is awaited, so the renders overlap the
  // playback instead of queueing behind it.
  for (let i = 0; i <= REQUESTS_AHEAD; i += 1) request(i);

  for (let i = 0; i < chunks.length; i += 1) {
    // Bounded for the same reason as the resume above: a request that never
    // answers must not be able to leave her silent while the caller waits.
    const current = await withDeadline(
      request(i),
      i === 0 ? FIRST_LINE_DEADLINE_MS : LINE_DEADLINE_MS,
    );
    if (mine !== generation) return true;
    if (!current) return started;

    // Keep the window full: this sentence is playing while later ones render.
    request(i + REQUESTS_AHEAD);

    const buffer = toAudioBuffer(ctx, current);
    if (buffer) {
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(ctx.destination);

      // Pace is applied here, at playback, because the speech API has no rate
      // parameter. Setting it before `start()` is required: a rate set after
      // the source has begun still applies, but the first moments are already
      // out and the line changes speed mid-word.
      if (rate !== 1) source.playbackRate.value = rate;

      // The ideal moment is the end of the previous sentence, plus a beat that
      // suits how that sentence ended. If the audio arrived early it waits for
      // it; if it arrived late it starts now, because a late start is better
      // than a longer wait.
      const startAt = Math.max(ctx.currentTime + 0.02, nextStart);
      try {
        source.start(startAt);
      } catch {
        // The context died between sentences; stop rather than throw.
        if (!started) return false;
        return true;
      }
      started = true;
      playing.add(source);
      source.onended = () => playing.delete(source);

      // The model already pauses inside a sentence; this is the beat *between*
      // lines, and it is chosen by how the line ended rather than being one
      // fixed length for every join. It is silence we add, so no sample the
      // model returned is touched — and it is capped at the 0.18 s that
      // already sounded right, so no join can become longer than it was.
      //
      // Divided by the rate: the line occupies `duration / rate` seconds of the
      // clock once it is played faster, and adding the full duration would
      // leave a gap as long as the difference.
      nextStart = startAt + buffer.duration / rate + pauseAfter(chunks[i]);
    }
  }

  return started;
}
