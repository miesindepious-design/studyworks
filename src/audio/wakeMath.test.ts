/**
 * The arithmetic has to match `quill-wake/python/wakeword.py` exactly.
 *
 * A wrong constant here does not throw — the detector just stops recognising
 * the phrase, which looks like a bad model rather than a bad port. So each
 * number in the pipeline gets a test that pins it to a value worked out by
 * hand, not to whatever the code happens to return.
 */
import { describe, expect, it } from 'vitest';
import {
  dbfs,
  flattenHead,
  headScore,
  loudestSpanStart,
  resampleLinear,
  trimToSpeech,
  type Head,
  type RawHead,
} from './wakeMath';

/** A head with known weights, so the expected score can be worked out by hand. */
function head(overrides: Partial<RawHead> = {}): Head {
  return flattenHead({
    threshold: 0.5,
    W1: [[1], [0]],
    b1: [0],
    W2: [1],
    b2: 0,
    ...overrides,
  });
}

describe('headScore', () => {
  it('is a sigmoid of the weighted sum', () => {
    // x = [1, 0] → relu(1*1 + 0*0) = 1 → logit 1 → 1/(1+e^-1)
    expect(headScore(head(), Float32Array.from([1, 0]))).toBeCloseTo(0.7311, 4);
  });

  it('keeps a negative pre-activation at zero instead of passing it through', () => {
    // Without the ReLU this would be sigmoid(-1) = 0.269.
    expect(headScore(head(), Float32Array.from([-1, 0]))).toBeCloseTo(0.5, 6);
  });

  it('reads the weights as W1[dim][hidden], not the other way round', () => {
    // W1 = [[1, 2], [3, 4]] means dimension 0 contributes [1,2] and
    // dimension 1 contributes [3,4] to the two hidden units.
    const twoHidden = flattenHead({
      threshold: 0.5,
      W1: [[1, 2], [3, 4]],
      b1: [0, 0],
      W2: [1, 1],
      b2: 0,
    });
    // x = [0, 1] → relu(3) + relu(4) = 7. Reading the matrix transposed
    // instead would give relu(2) + relu(4) = 6, so this input tells them apart.
    expect(headScore(twoHidden, Float32Array.from([0, 1]))).toBeCloseTo(1 / (1 + Math.exp(-7)), 6);
  });

  it('clamps the logit so a huge input cannot overflow the sigmoid', () => {
    const big = head({ W1: [[1000], [0]] });
    expect(headScore(big, Float32Array.from([1e6, 0]))).toBeCloseTo(1, 10);
  });

  it('adds the output bias before the sigmoid', () => {
    const biased = head({ b2: -2 });
    expect(headScore(biased, Float32Array.from([0, 0]))).toBeCloseTo(1 / (1 + Math.exp(2)), 6);
  });
});

describe('flattenHead', () => {
  it('lays the weights out so index i*hidden+j is W1[i][j]', () => {
    const flat = flattenHead({ threshold: 0.1, W1: [[1, 2], [3, 4]], b1: [0, 0], W2: [1, 1] });
    expect(Array.from(flat.w1)).toEqual([1, 2, 3, 4]);
    expect(flat.dim).toBe(2);
    expect(flat.hidden).toBe(2);
  });

  it('treats a missing output bias as zero', () => {
    expect(flattenHead({ threshold: 0, W1: [[1]], b1: [0], W2: [1] }).b2).toBe(0);
  });
});

describe('dbfs', () => {
  it('reads a full-scale sine as about -3 dBFS', () => {
    const samples = new Float32Array(1600);
    for (let i = 0; i < samples.length; i++) samples[i] = Math.sin((2 * Math.PI * i) / 100);
    expect(dbfs(samples)).toBeCloseTo(-3.01, 1);
  });

  it('floors silence instead of returning -Infinity', () => {
    expect(dbfs(new Float32Array(100))).toBe(-120);
    expect(dbfs(new Float32Array(0))).toBe(-120);
  });

  it('puts the -45 dBFS gate where the reference has it', () => {
    // RMS 0.00562 is exactly -45 dBFS.
    const at = new Float32Array(100).fill(0.005623);
    expect(dbfs(at)).toBeCloseTo(-45, 0);
    const quieter = new Float32Array(100).fill(0.005);
    expect(dbfs(quieter)).toBeLessThan(-45);
  });
});

describe('resampleLinear', () => {
  it('leaves the audio untouched at the same rate', () => {
    const input = Float32Array.from([1, 2, 3]);
    expect(resampleLinear(input, 16000, 16000)).toBe(input);
  });

  it('halves the sample count when halving the rate', () => {
    const input = new Float32Array(1000).fill(0.5);
    const out = resampleLinear(input, 32000, 16000);
    expect(out.length).toBe(500);
    expect(out[10]).toBeCloseTo(0.5, 6);
  });

  it('keeps the endpoints and the order of the input', () => {
    const input = new Float32Array(300);
    for (let i = 0; i < input.length; i++) input[i] = i;

    const out = resampleLinear(input, 30000, 15000);
    expect(out.length).toBe(150);
    expect(out[0]).toBeCloseTo(0, 5);
    expect(out[out.length - 1]).toBeCloseTo(299, 3);
    // A ramp must stay a ramp — no wraparound, no reversal.
    for (let i = 1; i < out.length; i++) expect(out[i]).toBeGreaterThanOrEqual(out[i - 1]);
  });
});

describe('trimToSpeech', () => {
  const RATE = 16_000;

  /** Three seconds of room tone with a burst of speech in the middle. */
  function clip(speechFrom: number, speechTo: number): Float32Array {
    const out = new Float32Array(RATE * 3);
    for (let i = Math.round(speechFrom * RATE); i < Math.round(speechTo * RATE); i++) {
      out[i] = 0.4 * Math.sin((2 * Math.PI * 220 * i) / RATE);
    }
    return out;
  }

  it('cuts the silence off both ends', () => {
    const out = trimToSpeech(clip(1.0, 1.8));
    expect(out.length).toBeLessThan(RATE * 1.6);
    // The speech survives: the trimmed clip is still loud.
    expect(dbfs(out)).toBeGreaterThan(-20);
  });

  it('leaves room before the first word so its onset is not clipped', () => {
    const out = trimToSpeech(clip(1.0, 1.8));
    // 0.8 s of speech plus up to 0.15 s of padding at each end. Padding is
    // measured in 10 ms frames, so the total is quantised, not exact.
    expect(out.length).toBeGreaterThanOrEqual(RATE * 1.08);
  });

  it('returns the clip unchanged when nothing in it is speech', () => {
    const quiet = new Float32Array(RATE * 3).fill(0.0005);
    expect(trimToSpeech(quiet).length).toBe(quiet.length);
  });

  it('keeps a clip that is all speech', () => {
    const out = trimToSpeech(clip(0, 3));
    expect(out.length).toBe(RATE * 3);
  });
});

describe('loudestSpanStart', () => {
  const RATE = 16_000;
  const FRAME = 160; // 10 ms, what the mel spectrogram produces
  const NEED = 148; // win 76 + stride 8 * (k 10 - 1) — the classifier's span
  const BUFFER = Math.round(1.7 * RATE);
  const FRAMES = Math.floor(BUFFER / FRAME);

  /** 1.7 s of near-silence with a burst of speech between two times. */
  function buffer(from: number, to: number, level = 0.4): Float32Array {
    const out = new Float32Array(BUFFER).fill(0.0002);
    for (let i = Math.round(from * RATE); i < Math.round(to * RATE); i++) {
      out[i] = level * Math.sin((2 * Math.PI * 220 * i) / RATE);
    }
    return out;
  }

  it('picks the span that contains a burst at the very end', () => {
    // The phrase just finished: the newest span is the obvious choice and also
    // the right one here, so this is the case the old code got right.
    const start = loudestSpanStart(buffer(1.2, 1.7), FRAMES, NEED);
    const spanEnd = (start + NEED) / 100;
    expect(spanEnd).toBeGreaterThanOrEqual(1.7 - 1e-9);
  });

  it('picks the span that contains a burst in the middle', () => {
    // The case that motivated this: speech, then a pause. The newest span is
    // mostly room tone; the loudest one is the speech.
    const start = loudestSpanStart(buffer(0.3, 0.9), FRAMES, NEED);
    expect(start / 100).toBeLessThanOrEqual(0.3);
    expect((start + NEED) / 100).toBeGreaterThanOrEqual(0.9);
  });

  it('starts at zero when the only speech is at the beginning', () => {
    expect(loudestSpanStart(buffer(0, 0.4), FRAMES, NEED)).toBe(0);
  });

  it('prefers the louder of two bursts', () => {
    const out = new Float32Array(BUFFER).fill(0.0002);
    const tone = (from: number, to: number, level: number) => {
      for (let i = Math.round(from * RATE); i < Math.round(to * RATE); i++) {
        out[i] = level * Math.sin((2 * Math.PI * 220 * i) / RATE);
      }
    };
    tone(0.0, 0.5, 0.05);
    tone(1.0, 1.6, 0.5);
    const start = loudestSpanStart(out, FRAMES, NEED);
    expect((start + NEED) / 100).toBeGreaterThanOrEqual(1.0);
  });

  it('never returns a span that runs past the buffer', () => {
    const start = loudestSpanStart(buffer(1.5, 1.7), FRAMES, NEED);
    expect(start).toBeLessThanOrEqual(FRAMES - NEED);
    expect((start + NEED) * FRAME).toBeLessThanOrEqual(BUFFER);
  });

  it('returns zero when the buffer is exactly one span', () => {
    const exact = new Float32Array(NEED * FRAME).fill(0.1);
    expect(loudestSpanStart(exact, NEED, NEED)).toBe(0);
  });

  it('is deterministic when the whole buffer is equally loud', () => {
    const flat = new Float32Array(BUFFER).fill(0.1);
    expect(loudestSpanStart(flat, FRAMES, NEED)).toBe(0);
  });
});
