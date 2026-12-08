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
  resampleLinear,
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
