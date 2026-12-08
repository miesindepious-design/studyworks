/**
 * The arithmetic behind the wake word, with no runtime attached.
 *
 * These are ports of `quill-wake/python/wakeword.py`, kept in their own module
 * so they can be tested against known-good numbers without booting WebAssembly.
 * The detector in ./wakeWord.ts is the only consumer.
 */

/** The sample rate the models were trained at. Not negotiable. */
export const WAKE_SAMPLE_RATE = 16_000;

/** Anything quieter than this is not speech, and never reaches ONNX. */
export const SILENCE_DB = -45;

/** A head's weights as the JSON stores them: W1 is [dim][hidden]. */
export interface RawHead {
  threshold: number;
  W1: number[][];
  b1: number[];
  W2: number[];
  b2?: number;
}

/** The same head, flattened so the inner loop is one array read. */
export interface Head {
  threshold: number;
  w1: Float32Array;
  b1: Float32Array;
  w2: Float32Array;
  b2: number;
  dim: number;
  hidden: number;
}

export interface WakeClassifier {
  win: number;
  stride: number;
  k: number;
  mu: number[];
  sd: number[];
  stage1: RawHead;
  stage2: RawHead;
  phrase?: string;
  starter?: boolean;
  cv?: { recall?: number; falseWakeOwn?: number; falseWakeOther?: number };
}

export interface WakeScore {
  /** How much the window sounds like the wake phrase. */
  phrase: number;
  /** How much it sounds like the enrolled speaker. */
  voice: number;
  /** Loudness of the window, in dBFS. */
  db: number;
  /** Both heads passed their threshold, and the refractory window has expired. */
  fired: boolean;
}

/** Flatten the JSON weights once, at load, instead of per score. */
export function flattenHead(raw: RawHead): Head {
  const dim = raw.W1.length;
  const hidden = raw.b1.length;
  const w1 = new Float32Array(dim * hidden);
  for (let i = 0; i < dim; i++) {
    for (let j = 0; j < hidden; j++) w1[i * hidden + j] = raw.W1[i][j];
  }
  return {
    threshold: raw.threshold,
    w1,
    b1: Float32Array.from(raw.b1),
    w2: Float32Array.from(raw.W2),
    b2: raw.b2 ?? 0,
    dim,
    hidden,
  };
}

/** One dense head: dim → hidden (ReLU) → 1 (sigmoid). */
export function headScore(head: Head, x: Float32Array): number {
  const { w1, b1, w2, hidden, dim } = head;
  let logit = head.b2;
  for (let j = 0; j < hidden; j++) {
    let sum = b1[j];
    for (let i = 0; i < dim; i++) sum += x[i] * w1[i * hidden + j];
    if (sum > 0) logit += sum * w2[j];
  }
  // The clamp keeps exp() finite on a degenerate input; the Python does the same.
  logit = Math.max(-30, Math.min(30, logit));
  return 1 / (1 + Math.exp(-logit));
}

/** Root-mean-square loudness in dBFS, floored so silence is a number. */
export function dbfs(samples: Float32Array): number {
  if (!samples.length) return -120;
  let energy = 0;
  for (let i = 0; i < samples.length; i++) energy += samples[i] * samples[i];
  const rms = Math.sqrt(energy / samples.length);
  return 20 * Math.log10(Math.max(rms, 1e-6));
}

/** Linear-interpolation resample, for when the audio device ignores 16 kHz. */
export function resampleLinear(input: Float32Array, from: number, to: number): Float32Array {
  if (from === to) return input;
  const length = Math.max(1, Math.round((input.length * to) / from));
  const out = new Float32Array(length);
  const step = (input.length - 1) / Math.max(1, length - 1);
  for (let i = 0; i < length; i++) {
    const pos = i * step;
    const left = Math.floor(pos);
    const right = Math.min(input.length - 1, left + 1);
    const frac = pos - left;
    out[i] = input[left] * (1 - frac) + input[right] * frac;
  }
  return out;
}

/**
 * Cut a clip down to the part somebody spoke.
 *
 * The wake detector hands over the last three seconds of microphone, and the
 * phrase is somewhere in the last one. The rest is room tone — and a
 * transcriber given three seconds of mostly silence has more room to invent
 * something than to hear the two words that were said. Trimming to the voiced
 * span, with a little padding so the first consonant is not clipped, is what
 * makes the transcript start with the wake word often enough to rely on.
 *
 * Returns the input unchanged when nothing in it is above the gate: that is a
 * clip with no speech in it, and silently shortening it to nothing would hide
 * the fact from the caller.
 */
export function trimToSpeech(
  samples: Float32Array,
  sampleRate = 16_000,
  threshold = SILENCE_DB - 6,
  padSeconds = 0.15,
): Float32Array {
  const frame = Math.max(1, Math.round(sampleRate * 0.01)); // 10 ms
  const frames = Math.floor(samples.length / frame);
  if (!frames) return samples;

  const loud = (index: number): number => dbfs(samples.subarray(index * frame, (index + 1) * frame));

  let first = -1;
  let last = -1;
  for (let i = 0; i < frames; i++) {
    if (loud(i) >= threshold) {
      if (first < 0) first = i;
      last = i;
    }
  }
  if (first < 0) return samples;

  const pad = Math.round((padSeconds * sampleRate) / frame);
  const from = Math.max(0, (first - pad) * frame);
  const to = Math.min(samples.length, (last + 1 + pad) * frame);
  // A clip this short is not worth sending on its own; keep what was handed in.
  if (to - from < sampleRate * 0.4) return samples;
  return samples.subarray(from, to);
}

/**
 * Which 148-frame span of the buffer to score.
 *
 * The classifier consumes one vector built from `k` windows of `win` mel
 * frames, so it always sees a fixed span — 1.48 s here. The question is which
 * 1.48 s of the 1.7 s buffer to hand it, and that choice matters more than the
 * model does.
 *
 * Taking the newest span is the obvious choice and the wrong one. It is only
 * the phrase if the phrase has just finished, and after anybody stops talking
 * it is half room tone — which this family of model answers ~0.93 to. Measured
 * on 65 clips from five unseen voices, the newest span found the phrase in 0 of
 * 30 tries and false-woke on 10 of 15 ordinary sentences.
 *
 * The loudest span finds the phrase because the phrase is what was just said.
 * Same clips, same model: 25 of 30, and 6 of 15.
 *
 * Ties go to the earliest span, so a steady tone scores the same twice.
 */
export function loudestSpanStart(
  samples: Float32Array,
  frames: number,
  need: number,
  frameSamples = 160, // 10 ms at 16 kHz
): number {
  const lastStart = Math.max(0, frames - need);
  if (!lastStart) return 0;

  const n = Math.min(samples.length, frames * frameSamples);
  if (n <= 0) return 0;

  // Prefix sums make each span O(1) instead of O(span); this runs ten times a
  // second on the audio thread's buffer.
  const prefix = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) prefix[i + 1] = prefix[i] + samples[i] * samples[i];

  let best = 0;
  let bestEnergy = -1;
  for (let start = 0; start <= lastStart; start++) {
    const from = start * frameSamples;
    const to = Math.min(n, (start + need) * frameSamples);
    if (to <= from) break;
    const energy = prefix[to] - prefix[from];
    if (energy > bestEnergy) {
      bestEnergy = energy;
      best = start;
    }
  }
  return best;
}
