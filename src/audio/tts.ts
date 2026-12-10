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
 *   Playback is streamed per sentence. The server renders one sentence per
 *   request, and the next is requested while the current one is still
 *   playing. Waiting for a whole answer to be rendered before starting would
 *   make her feel slower than the robotic voice she replaced, which is the
 *   one regression nobody would accept in exchange for sounding better.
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

let context: AudioContext | null = null;
let generation = 0;
const playing = new Set<AudioBufferSourceNode>();
const cache = new Map<string, CachedLine>();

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
  // A context created before a user gesture starts suspended; resuming here
  // is what makes the first wake-word greeting audible.
  if (ctx.state === 'suspended') {
    try { await ctx.resume(); } catch { return false; }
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

  // One request in flight ahead of playback, so the next sentence is usually
  // ready before the current one ends.
  let inflight = line(chunks[0]);

  for (let i = 0; i < chunks.length; i += 1) {
    const current = await inflight;
    if (mine !== generation) return true;
    if (!current) return started;

    const next = i + 1 < chunks.length ? line(chunks[i + 1]) : null;
    const buffer = toAudioBuffer(ctx, current);

    if (buffer) {
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(ctx.destination);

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

    inflight = next ?? Promise.resolve(null);
  }

  return started;
}
