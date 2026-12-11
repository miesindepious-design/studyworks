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
 *   Playback is streamed, not batched. The server renders the sentences in
 *   small groups and the next group is requested while the current one is
 *   still playing. Waiting for a whole answer to be rendered before starting
 *   would make her feel slower than the robotic voice she replaced, which is
 *   the one regression nobody would accept in exchange for sounding better.
 *
 *   A group is one request, not one sentence. Rendering a sentence at a time
 *   put a server round trip between every two sentences, and the round trip
 *   is slower than a short sentence takes to say — so the student heard a
 *   gap where the pause should have been. One request for a few sentences
 *   makes them contiguous: the only pause is the model's own.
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

/** One decoded line, kept so a repeated sentence costs nothing. */
interface CachedLine {
  pcm: ArrayBuffer;
  sampleRate: number;
}

/** How many distinct lines to remember. A session's worth of greetings. */
const CACHE_LIMIT = 24;

/**
 * Silence inserted between sentences.
 *
 * The model already pauses within a sentence; this is the beat between them,
 * which is what makes her sound unhurried rather than clipped.
 */
const BETWEEN_SENTENCES_S = 0.18;

/**
 * How many sentences go into one render request.
 *
 * The first group is small so she starts talking as soon as she can; the rest
 * are larger, because by then she is already speaking and the only thing that
 * matters is that the next group is ready before the current one ends.
 */
const FIRST_GROUP_SIZE = 2;
const GROUP_SIZE = 3;

/**
 * How many render requests are in flight at once.
 *
 * Two is the minimum that hides the round trip: one is being played and one
 * is being rendered. With only one in flight, every gap between groups is a
 * full server round trip — which is the gap the student was hearing.
 */
const REQUESTS_IN_FLIGHT = 2;

/**
 * Group the sentences into the render requests that will be made.
 *
 * Pure, and exported because this is where the timing bug lived and it needs
 * to be checkable without an audio device.
 */
export function groupForVoice(
  chunks: string[],
  firstSize = FIRST_GROUP_SIZE,
  size = GROUP_SIZE,
): string[][] {
  if (!chunks.length) return [];
  const groups: string[][] = [];
  let i = 0;
  while (i < chunks.length) {
    const take = groups.length === 0 ? firstSize : size;
    groups.push(chunks.slice(i, i + take));
    i += take;
  }
  return groups;
}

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
 */
const FIRST_LINE_DEADLINE_MS = 4_000;
const LINE_DEADLINE_MS = 8_000;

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
export async function speakWithModel(chunks: string[]): Promise<boolean> {
  const ctx = audioContext();
  if (!ctx || !chunks.length) return false;

  const mine = generation;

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
    const hit = cache.get(text);
    if (hit) return hit;
    try {
      const spoken = await speakAudio(text);
      const value: CachedLine = { pcm: spoken.pcm, sampleRate: spoken.sampleRate };
      remember(text, value);
      return value;
    } catch {
      // Throttled, refused, offline, or no key: all of them mean "use the
      // voice that needs nothing".
      return null;
    }
  };

  /**
   * Render one group of sentences.
   *
   * Normally that is a single request and a single audio file, which is the
   * whole point: the sentences inside it are contiguous. If the request
   * fails — a throttled key refuses the whole thing — the sentences are
   * retried one at a time, because losing three sentences to a single 429 is
   * worse than losing one.
   */
  const renderGroup = async (group: string[]): Promise<CachedLine[]> => {
    const whole = await line(group.join(' '));
    if (whole) return [whole];
    if (group.length === 1) return [];
    const singles = await Promise.all(group.map(s => line(s)));
    return singles.filter((s): s is CachedLine => s !== null);
  };

  const groups = groupForVoice(chunks);

  /** One request per group, started once and awaited once. */
  const requests = new Map<number, Promise<CachedLine[]>>();
  const request = (i: number): Promise<CachedLine[]> => {
    if (i >= groups.length) return Promise.resolve([]);
    let p = requests.get(i);
    if (!p) {
      p = renderGroup(groups[i]);
      requests.set(i, p);
    }
    return p;
  };

  // Fill the window before anything is awaited. The group being spoken and
  // the group after it are both rendering from the start, so the round trip
  // happens while she is talking rather than in the silence between.
  for (let i = 0; i < REQUESTS_IN_FLIGHT; i += 1) request(i);

  for (let i = 0; i < groups.length; i += 1) {
    // Bounded for the same reason as the resume above: a request that never
    // answers must not be able to leave her silent while the caller waits.
    const buffers = await withDeadline(
      request(i),
      i === 0 ? FIRST_LINE_DEADLINE_MS : LINE_DEADLINE_MS,
    );
    if (mine !== generation) return true;
    if (!buffers || !buffers.length) return started;

    // Keep the window full: this group is playing while the next one renders.
    for (let k = 1; k <= REQUESTS_IN_FLIGHT; k += 1) request(i + k);

    for (const current of buffers) {
      const buffer = toAudioBuffer(ctx, current);
      if (!buffer) continue;

      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(ctx.destination);

      // The ideal moment is the end of the previous sentence. If the audio
      // arrived early it waits for it; if it arrived late it starts now,
      // because a late start is better than a longer wait.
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

      nextStart = startAt + buffer.duration + BETWEEN_SENTENCES_S;
    }
  }

  return started;
}
