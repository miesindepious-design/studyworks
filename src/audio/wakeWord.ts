/**
 * The wake word, heard on the device.
 *
 * This is a direct port of `quill-wake/python/wakeword.py`, and the arithmetic
 * has to stay identical to it: mel → normalise → 10 windows → embedding →
 * standardise → two heads. Every constant below is explained in the package's
 * HOW_IT_WORKS.md, and getting one wrong does not throw — it silently turns
 * the detector into a random number generator. So:
 *
 *   - the mel output is divided by 10 and shifted by 2, because the embedding
 *     model was trained on normalised features, not raw dB;
 *   - standardising uses the mu/sd stored in classifier.json (the training
 *     set's statistics), never statistics recomputed from the live audio;
 *   - only the last 148 mel frames are used, because 76 + 8×9 is the receptive
 *     field the embedding model was trained on.
 *
 * Why it exists at all: the previous design recorded every few seconds and
 * asked the server what it heard, so idle listening cost a transcription call
 * every 3 seconds for the entire time the app was open. This runs two small
 * ONNX models locally instead, and only the moment after a real wake costs
 * anything.
 */
import * as ort from 'onnxruntime-web/wasm';
import {
  WAKE_SAMPLE_RATE,
  SILENCE_DB,
  dbfs,
  flattenHead,
  headScore,
  loudestSpanStart,
  resampleLinear,
  type Head,
  type WakeClassifier,
  type WakeScore,
} from './wakeMath';

// Re-exported so callers (and tests) keep one import site for the detector.
export { WAKE_SAMPLE_RATE, SILENCE_DB, dbfs, flattenHead, headScore, loudestSpanStart, resampleLinear };
export type { Head, WakeClassifier, WakeScore };

/** After a wake, nothing can fire again for this long. */
const REFRACTORY_MS = 1_500;

/** Scoring cadence — the training data assumes 10 Hz. */
const TICK_MS = 100;

/** How much audio one decision looks at. */
const ANALYSE = Math.round(1.7 * WAKE_SAMPLE_RATE);

/** Three seconds of history, so a wake can be handed to the transcriber. */
const RING = WAKE_SAMPLE_RATE * 3;

const SILENT: WakeScore = { phrase: 0, voice: 0, db: -120, fired: false };

export interface WakeDetectorOptions {
  /** Where `wake/` and `ort/` live. Defaults to the app root. */
  basePath?: string;
  /**
   * Which phrase's classifier to load, as a folder under `wake/`.
   *
   * Empty is the default phrase — "Hey Quill" for Copilot. "tutor" is the
   * second model, so the Tutor page can hear its own wake word on the device
   * instead of transcribing every three seconds hoping to read it.
   */
  model?: string;
  /** Override the phrase threshold from classifier.json. */
  th1?: number;
  /** Override the speaker threshold from classifier.json. */
  th2?: number;
  /** Called on the frame that fires, after the refractory check. */
  onWake?: (score: WakeScore) => void;
  /**
   * Measure loudness only, and never run the phrase model.
   *
   * The Tutor page has no acoustic model to run — "Hi Tutor" only exists as
   * words — but it still needs to know whether the room is quiet, so that it
   * can stop paying for silent recordings.
   */
  gateOnly?: boolean;
}

/** True when this environment can even reach the microphone as raw samples. */
export function wakeWordSupported(): boolean {
  if (typeof window === 'undefined') return false;
  return typeof ((window as any).AudioContext || (window as any).webkitAudioContext) === 'function';
}

export class WakeWordDetector {
  private readonly ring = new Float32Array(RING);
  /** Total samples ever pushed. The ring index is this, modulo RING. */
  private written = 0;

  private readonly stage1: Head;
  private readonly stage2: Head;
  private readonly mu: Float32Array;
  private readonly sd: Float32Array;

  private readonly need: number;
  private readonly th1: number;
  private readonly th2: number;

  private lastFire = 0;
  private inFlight = false;
  private paused = false;
  /** When speech was last above the silence gate — the Tutor page's VAD. */
  private lastSpeechAt = 0;

  private context: AudioContext | null = null;
  private processor: ScriptProcessorNode | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private timer: number | null = null;

  /** Latest scores, for the UI and for logs. */
  last: WakeScore = { ...SILENT };

  constructor(
    private readonly classifier: WakeClassifier,
    private readonly mel: ort.InferenceSession,
    private readonly emb: ort.InferenceSession,
    private readonly options: WakeDetectorOptions = {},
  ) {
    this.stage1 = flattenHead(classifier.stage1);
    this.stage2 = flattenHead(classifier.stage2);
    this.mu = Float32Array.from(classifier.mu);
    this.sd = Float32Array.from(classifier.sd);
    this.need = classifier.win + classifier.stride * (classifier.k - 1);
    this.th1 = options.th1 ?? classifier.stage1.threshold;
    this.th2 = options.th2 ?? classifier.stage2.threshold;
  }

  /** The phrase this model was trained on, for logs and diagnostics. */
  get phrase(): string {
    return this.classifier.phrase || 'the wake word';
  }

  get thresholds(): { phrase: number; voice: number } {
    return { phrase: this.th1, voice: this.th2 };
  }

  // ── audio in ────────────────────────────────────────────────────────────

  /** Append 16 kHz mono float samples to the ring buffer. */
  push(samples: Float32Array): void {
    if (!samples.length) return;
    const ring = this.ring;
    const start = this.written % RING;
    const firstRun = Math.min(samples.length, RING - start);
    ring.set(samples.subarray(0, firstRun), start);
    if (firstRun < samples.length) {
      ring.set(samples.subarray(firstRun), 0);
    }
    this.written += samples.length;
  }

  /** The newest `seconds` of audio, oldest first — what to transcribe on a wake. */
  tail(seconds = 3): Float32Array {
    const wanted = Math.min(Math.round(seconds * WAKE_SAMPLE_RATE), RING, this.written);
    const out = new Float32Array(wanted);
    if (!wanted) return out;
    const from = this.written - wanted;
    const start = ((from % RING) + RING) % RING;
    const firstRun = Math.min(wanted, RING - start);
    out.set(this.ring.subarray(start, start + firstRun), 0);
    if (firstRun < wanted) out.set(this.ring.subarray(0, wanted - firstRun), firstRun);
    return out;
  }

  /** Forget everything — new session, or after the assistant has answered. */
  reset(): void {
    this.ring.fill(0);
    this.written = 0;
    this.lastFire = 0;
    this.lastSpeechAt = 0;
    this.last = { ...SILENT };
  }

  /** Stop scoring without tearing the microphone down (e.g. while we speak). */
  pause(): void { this.paused = true; }
  resume(): void { this.paused = false; }

  // ── scoring ─────────────────────────────────────────────────────────────

  /** Score the newest 1.7 s. Safe to call faster than the tick; it is idempotent. */
  async analyse(now = Date.now()): Promise<WakeScore> {
    if (this.written < ANALYSE) return { ...SILENT };

    const audio = this.tail(ANALYSE / WAKE_SAMPLE_RATE);
    const db = dbfs(audio);
    if (db < SILENCE_DB) {
      this.last = { phrase: 0, voice: 0, db, fired: false };
      return this.last;
    }

    const { phrase, voice } = await this.score(audio);
    const passed = phrase >= this.th1 && voice >= this.th2;
    const fired = passed && now - this.lastFire >= REFRACTORY_MS;
    if (fired) {
      this.lastFire = now;
      this.options.onWake?.({ phrase, voice, db, fired });
    }
    this.last = { phrase, voice, db, fired };
    return this.last;
  }

  /** The mel → embedding → heads pipeline, exactly as the reference does it. */
  private async score(audio: Float32Array): Promise<{ phrase: number; voice: number }> {
    const melTensor = await this.runMel(audio);
    const dims = melTensor.dims as number[];
    const frames = dims[2];
    const bins = dims[3];
    if (bins !== 32 || frames < this.need) return { phrase: 0, voice: 0 };

    const { win, stride, k } = this.classifier;
    const mel = melTensor.data as Float32Array;
    // Not the newest span: see loudestSpanStart for why that choice is what
    // makes the detector deaf to a phrase and sensitive to a quiet room.
    const first = loudestSpanStart(audio, frames, this.need);

    // 10 overlapping 76-frame windows covering that 1.48 s.
    const batch = new Float32Array(k * win * bins);
    let at = 0;
    for (let w = 0; w < k; w++) {
      const frame0 = first + w * stride;
      for (let f = 0; f < win; f++) {
        const base = (frame0 + f) * bins;
        for (let d = 0; d < bins; d++) batch[at++] = mel[base + d] / 10 + 2;
      }
    }

    const embedding = await this.runEmbedding(batch, k, win, bins);
    const width = k * 96;
    const x = new Float32Array(width);
    for (let i = 0; i < width; i++) {
      const sd = this.sd[i] === 0 ? 1 : this.sd[i];
      x[i] = (embedding[i] - this.mu[i]) / sd;
    }

    return { phrase: headScore(this.stage1, x), voice: headScore(this.stage2, x) };
  }

  private async runMel(audio: Float32Array): Promise<ort.Tensor> {
    const name = this.mel.inputNames[0];
    const out = await this.mel.run({
      [name]: new ort.Tensor('float32', audio, [1, audio.length]),
    });
    return out[this.mel.outputNames[0]];
  }

  private async runEmbedding(batch: Float32Array, k: number, win: number, bins: number): Promise<Float32Array> {
    const name = this.emb.inputNames[0];
    const out = await this.emb.run({
      [name]: new ort.Tensor('float32', batch, [k, win, bins, 1]),
    });
    return out[this.emb.outputNames[0]].data as Float32Array;
  }

  // ── microphone ──────────────────────────────────────────────────────────

  /**
   * Loudness of the newest slice, in dBFS.
   *
   * Unlike analyse(), this needs no warm-up: it measures whatever has arrived,
   * so a recorder can be gated within a few hundred milliseconds of opening
   * the microphone rather than waiting for a full 1.7 s window.
   */
  level(seconds = 0.3): number {
    if (!this.written) return -120;
    const wanted = Math.min(seconds, this.written / WAKE_SAMPLE_RATE);
    const db = dbfs(this.tail(wanted));
    // Measuring loudness is itself evidence that somebody spoke.
    if (db >= SILENCE_DB) this.lastSpeechAt = Date.now();
    return db;
  }

  /** True if anything above the silence gate arrived within `ms`. */
  heardSpeechWithin(ms: number, now = Date.now()): boolean {
    return this.lastSpeechAt > 0 && now - this.lastSpeechAt <= ms;
  }

  /**
   * Start pulling samples from an open microphone stream.
   *
   * ScriptProcessorNode is deprecated, and deliberately so here: an
   * AudioWorklet has to be loaded as a module script, and the desktop app's CSP
   * only allows scripts from 'self' — not blob:. A 1024-sample buffer is 64 ms
   * of work per callback, which is nothing next to the ONNX pass.
   */
  attach(stream: MediaStream): void {
    const Ctor = (window as any).AudioContext || (window as any).webkitAudioContext;
    if (!Ctor) throw new Error('This app cannot read audio samples.');

    let context: AudioContext;
    try {
      context = new Ctor({ sampleRate: WAKE_SAMPLE_RATE });
    } catch {
      // Some devices refuse the rate; resample instead of failing.
      context = new Ctor();
    }

    const source = context.createMediaStreamSource(stream);
    const processor = context.createScriptProcessor(1024, 1, 1);
    // A ScriptProcessor only runs while it is connected to the destination.
    // A muted gain node keeps the microphone out of the speakers.
    const mute = context.createGain();
    mute.gain.value = 0;

    processor.onaudioprocess = event => {
      if (this.paused) return;
      const input = event.inputBuffer.getChannelData(0);
      const samples = context.sampleRate === WAKE_SAMPLE_RATE
        ? new Float32Array(input)
        : resampleLinear(input, context.sampleRate, WAKE_SAMPLE_RATE);
      this.push(samples);
    };

    source.connect(processor);
    processor.connect(mute);
    mute.connect(context.destination);

    this.context = context;
    this.processor = processor;
    this.source = source;
    this.timer = window.setInterval(() => { void this.tick(); }, TICK_MS);
  }

  /** One scoring pass, unless one is already running or we are paused. */
  private async tick(): Promise<void> {
    if (this.inFlight || this.paused) return;

    // The level is wanted even when the phrase model is not running: it is
    // what tells the Tutor page whether anyone has spoken, so that a quiet
    // room costs no transcription at all.
    this.level();
    if (this.options.gateOnly) return;

    this.inFlight = true;
    try {
      await this.analyse();
    } catch (err) {
      // A failing model must not spam the console ten times a second.
      this.paused = true;
      console.warn('[wake] scoring stopped:', err);
    } finally {
      this.inFlight = false;
    }
  }

  /**
   * Scoring deliberately keeps running while the assistant speaks.
   *
   * Muting here would be the obvious defence against the detector waking on
   * its own voice, but it would also stop the student interrupting an answer
   * by saying the wake word — which is a feature. The echo is handled where it
   * belongs instead: the microphone's echo cancellation, and the transcript
   * check in the hook, which only acts on words that start with the phrase.
   * A greeting that does slip through is discarded for free.
   */
  close(): void {
    if (this.timer !== null) { window.clearInterval(this.timer); this.timer = null; }
    if (this.processor) { this.processor.onaudioprocess = null; this.processor.disconnect(); this.processor = null; }
    if (this.source) { this.source.disconnect(); this.source = null; }
    if (this.context) { void this.context.close().catch(() => {}); this.context = null; }
  }
}

/**
 * Load the models and build a detector.
 *
 * Throws when the models are missing or the runtime cannot start; the caller
 * is expected to fall back to transcribing clips, so a failure here costs the
 * saving, not the feature.
 */
export async function createWakeDetector(options: WakeDetectorOptions = {}): Promise<WakeWordDetector> {
  const base = options.basePath ?? (import.meta.env.BASE_URL || '/');
  const root = base.endsWith('/') ? base : `${base}/`;

  // One folder per phrase, each holding only its classifier.json. The two
  // ONNX models below are generic feature extractors and are shared: a phrase
  // is a 30 KB head, not another network.
  const dir = options.model ? `wake/${options.model}/` : 'wake/';
  const response = await fetch(`${root}${dir}classifier.json`);
  if (!response.ok) throw new Error(`wake model missing (${response.status})`);
  const classifier = (await response.json()) as WakeClassifier;

  // One thread: more needs SharedArrayBuffer, which needs cross-origin
  // isolation headers the desktop shell does not send.
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.wasmPaths = `${root}ort/`;

  const [mel, emb] = await Promise.all([
    ort.InferenceSession.create(`${root}wake/melspectrogram.onnx`, { executionProviders: ['wasm'] }),
    ort.InferenceSession.create(`${root}wake/embedding_model.onnx`, { executionProviders: ['wasm'] }),
  ]);

  return new WakeWordDetector(classifier, mel, emb, options);
}
