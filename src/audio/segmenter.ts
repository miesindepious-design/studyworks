/**
 * segmenter.ts — cut a live microphone into utterances.
 *
 * Tutor mode has to hear a whole sentence and answer it. Chunking the audio on
 * a timer (which is what the old transcription fallback did, three seconds at
 * a time) cuts sentences in half and makes Mia answer a fragment, so the
 * boundary has to come from the audio: start on the first voiced frame, end
 * after the room has been quiet for a moment.
 *
 * Two constants decide whether this feels like a conversation:
 *
 *   tailMs      how long a pause has to last to mean "finished". Too short and
 *               every comma ends a segment; too long and Mia sits there
 *               waiting while the student waits for her.
 *   prerollMs   audio kept from *before* the first voiced frame. Without it
 *               the first syllable is clipped, and a clipped first syllable is
 *               how "Mia" becomes "ia".
 *
 * The decision itself is a pure function (`segmentStep`) so it can be tested
 * without an AudioContext — the audio graph is the part that cannot run in
 * Node, and it is the part with no logic in it.
 */
import { SILENCE_DB, WAKE_SAMPLE_RATE, dbfs, resampleLinear } from './wakeMath';

export interface SegmenterOptions {
  /** dBFS at or above which a chunk counts as speech. */
  threshold?: number;
  /** Silence long enough to end an utterance. */
  tailMs?: number;
  /** Audio kept from before the first voiced chunk. */
  prerollMs?: number;
  /** Hard cut, so a monologue cannot grow without bound. */
  maxMs?: number;
  /** Anything shorter than this is a cough, a door, or a chair. */
  minMs?: number;
  /** A finished utterance, 16 kHz mono. */
  onUtterance: (samples: Float32Array) => void;
  /** Live loudness, for the microphone meter. */
  onLevel?: (db: number) => void;
}

export interface SegmentState {
  speaking: boolean;
  /** Silence accumulated since the last voiced chunk. */
  silentMs: number;
  /** Length of the utterance so far. */
  durationMs: number;
}

export type SegmentAction = 'none' | 'start' | 'continue' | 'end';

export const IDLE: SegmentState = { speaking: false, silentMs: 0, durationMs: 0 };

/**
 * One 64 ms chunk later: are we still in an utterance, starting one, or
 * finishing one?
 *
 * `maxMs` is checked before the silence branch so a student who talks for a
 * minute still gets answered in pieces rather than never.
 */
export function segmentStep(
  state: SegmentState,
  db: number,
  chunkMs: number,
  opts: { threshold: number; tailMs: number; maxMs: number },
): { state: SegmentState; action: SegmentAction } {
  const voiced = db >= opts.threshold;

  if (!state.speaking) {
    return voiced
      ? { state: { speaking: true, silentMs: 0, durationMs: 0 }, action: 'start' }
      : { state, action: 'none' };
  }

  const durationMs = state.durationMs + chunkMs;
  const silentMs = voiced ? 0 : state.silentMs + chunkMs;

  if (durationMs >= opts.maxMs) {
    return { state: IDLE, action: 'end' };
  }
  if (silentMs >= opts.tailMs) {
    return { state: IDLE, action: 'end' };
  }
  return { state: { speaking: true, silentMs, durationMs }, action: 'continue' };
}

/**
 * Records continuously and hands over one utterance at a time.
 *
 * ScriptProcessorNode is deprecated and deliberately used anyway: an
 * AudioWorklet has to be loaded as a module script, and the desktop app's CSP
 * only allows scripts from 'self' — not blob:.
 */
export class UtteranceSegmenter {
  private readonly threshold: number;
  private readonly tailMs: number;
  private readonly prerollMs: number;
  private readonly maxMs: number;
  private readonly minMs: number;

  private state: SegmentState = { ...IDLE };
  /** The last `prerollMs` of audio, so a start can reach back into it. */
  private readonly preroll: Float32Array;
  private prerollAt = 0;
  private prerollFilled = 0;
  /** The utterance being built, oldest first. */
  private parts: Float32Array[] = [];
  private length = 0;
  /**
   * How much of the utterance was actually voiced.
   *
   * The floor has to be applied to this, not to the buffer: the preroll adds
   * up to 300 ms to every segment, so a floor on the buffer would let a door
   * slamming through as a sentence.
   */
  private voicedMs = 0;

  private context: AudioContext | null = null;
  private processor: ScriptProcessorNode | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private closed = false;

  constructor(private readonly options: SegmenterOptions) {
    this.threshold = options.threshold ?? SILENCE_DB;
    this.tailMs = options.tailMs ?? 700;
    this.prerollMs = options.prerollMs ?? 300;
    this.maxMs = options.maxMs ?? 12_000;
    this.minMs = options.minMs ?? 600;
    this.preroll = new Float32Array(Math.round((this.prerollMs / 1000) * WAKE_SAMPLE_RATE));
  }

  /** Whether an utterance is in progress — used to keep the mic dot honest. */
  get speaking(): boolean {
    return this.state.speaking;
  }

  attach(stream: MediaStream): void {
    const Ctor = (window as any).AudioContext || (window as any).webkitAudioContext;
    if (!Ctor) throw new Error('This app cannot read audio samples.');

    let context: AudioContext;
    try {
      context = new Ctor({ sampleRate: WAKE_SAMPLE_RATE });
    } catch {
      context = new Ctor();
    }

    const source = context.createMediaStreamSource(stream);
    const processor = context.createScriptProcessor(1024, 1, 1);
    // A ScriptProcessor only runs while it is connected to the destination.
    // A muted gain node keeps the microphone out of the speakers.
    const mute = context.createGain();
    mute.gain.value = 0;

    processor.onaudioprocess = event => {
      if (this.closed) return;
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
  }

  /** Feed 16 kHz mono samples. Exposed so the logic can be tested directly. */
  push(samples: Float32Array): void {
    if (!samples.length || this.closed) return;
    const chunkMs = (samples.length / WAKE_SAMPLE_RATE) * 1000;
    const db = dbfs(samples);
    this.options.onLevel?.(db);

    const { state, action } = segmentStep(this.state, db, chunkMs, {
      threshold: this.threshold,
      tailMs: this.tailMs,
      maxMs: this.maxMs,
    });
    this.state = state;

    if (action === 'start') {
      // Reach back into the preroll so the first syllable is not clipped.
      this.parts = this.prerollFilled > 0 ? [this.prerollSnapshot()] : [];
      this.length = this.parts.reduce((n, p) => n + p.length, 0);
      this.voicedMs = 0;
    }

    if (action !== 'none') {
      this.parts.push(samples);
      this.length += samples.length;
      if (db >= this.threshold) this.voicedMs += chunkMs;
    }

    if (action === 'end') {
      const parts = this.parts;
      const total = this.length;
      const voiced = this.voicedMs;
      this.parts = [];
      this.length = 0;
      this.voicedMs = 0;
      this.prerollFilled = 0;
      this.prerollAt = 0;
      // The silence that ended the utterance is the start of the next one's
      // preroll, so Mia does not miss a word said immediately after a pause.
      this.writePreroll(samples);
      this.emit(parts, total, voiced);
      return;
    }

    // Keep the preroll rolling while nobody is talking.
    if (!this.state.speaking) this.writePreroll(samples);
  }

  /** Close and hand over whatever is in flight. */
  close(): void {
    this.closed = true;
    if (this.state.speaking && this.length) {
      const parts = this.parts;
      const total = this.length;
      const voiced = this.voicedMs;
      this.parts = [];
      this.length = 0;
      this.voicedMs = 0;
      this.emit(parts, total, voiced);
    }
    if (this.processor) { this.processor.onaudioprocess = null; this.processor.disconnect(); this.processor = null; }
    if (this.source) { this.source.disconnect(); this.source = null; }
    if (this.context) { void this.context.close().catch(() => {}); this.context = null; }
  }

  /** Hand a finished utterance over, unless too little of it was speech. */
  private emit(parts: Float32Array[], total: number, voicedMs: number): void {
    if (!total) return;
    if (voicedMs < this.minMs) return;
    const out = new Float32Array(total);
    let at = 0;
    for (const part of parts) { out.set(part, at); at += part.length; }
    this.options.onUtterance(out);
  }

  private writePreroll(samples: Float32Array): void {
    const ring = this.preroll;
    let at = this.prerollAt;
    for (let i = 0; i < samples.length; i++) {
      ring[at] = samples[i];
      at = (at + 1) % ring.length;
    }
    this.prerollAt = at;
    this.prerollFilled = Math.min(ring.length, this.prerollFilled + samples.length);
  }

  private prerollSnapshot(): Float32Array {
    const ring = this.preroll;
    const n = this.prerollFilled;
    const out = new Float32Array(n);
    if (n === ring.length) {
      out.set(ring.subarray(this.prerollAt), 0);
      out.set(ring.subarray(0, this.prerollAt), ring.length - this.prerollAt);
    } else {
      out.set(ring.subarray(0, n));
    }
    return out;
  }
}
