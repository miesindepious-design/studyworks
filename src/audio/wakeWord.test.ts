/**
 * The detector's own plumbing: the ring buffer, the silence gate, and the
 * "did somebody speak just now?" question the Tutor page asks.
 *
 * The models are replaced with stubs that record whether they were called.
 * That is the point — most of the value here is proving when the models are
 * *not* run, because a gate that leaks is a bill, not a bug you can see.
 */
import { describe, expect, it, vi } from 'vitest';
import { SILENCE_DB, WAKE_SAMPLE_RATE, WakeWordDetector } from './wakeWord';
import type { WakeClassifier } from './wakeMath';

const DIM = 192; // k(2) * 96

function head(threshold: number) {
  return {
    threshold,
    // 192 dimensions, one hidden unit, weight 1 on every dimension.
    W1: Array.from({ length: DIM }, () => [1]),
    b1: [0],
    W2: [1],
    b2: 0,
  };
}

const classifier: WakeClassifier = {
  win: 2,
  stride: 1,
  k: 2,
  mu: new Array(DIM).fill(0),
  sd: new Array(DIM).fill(1),
  stage1: head(0.5),
  stage2: head(0),
  phrase: 'Hey Quill',
  starter: true,
};

/** Sessions that answer with a fixed tensor and count their calls. */
function sessions(embeddingValue = 1) {
  const melRun = vi.fn(async () => ({
    mel: { dims: [1, 1, 10, 32], data: new Float32Array(10 * 32) },
  }));
  const embRun = vi.fn(async () => ({
    emb: { dims: [2, 1, 1, 96], data: new Float32Array(DIM).fill(embeddingValue) },
  }));
  return {
    mel: { inputNames: ['input'], outputNames: ['mel'], run: melRun } as any,
    emb: { inputNames: ['input_1'], outputNames: ['emb'], run: embRun } as any,
    melRun,
    embRun,
  };
}

function build(embeddingValue = 1, options = {}) {
  const s = sessions(embeddingValue);
  const detector = new WakeWordDetector(classifier, s.mel, s.emb, options);
  return { detector, ...s };
}

const loud = (seconds: number) => {
  const samples = new Float32Array(Math.round(seconds * WAKE_SAMPLE_RATE));
  for (let i = 0; i < samples.length; i++) samples[i] = Math.sin((2 * Math.PI * i) / 80);
  return samples;
};

const quiet = (seconds: number) => new Float32Array(Math.round(seconds * WAKE_SAMPLE_RATE));

describe('the ring buffer', () => {
  it('hands back the newest audio, oldest sample first', () => {
    const { detector } = build();
    detector.push(Float32Array.from([1, 2, 3, 4, 5]));
    expect(Array.from(detector.tail(5 / WAKE_SAMPLE_RATE))).toEqual([1, 2, 3, 4, 5]);
    expect(Array.from(detector.tail(2 / WAKE_SAMPLE_RATE))).toEqual([4, 5]);
  });

  it('keeps only the last three seconds', () => {
    const { detector } = build();
    detector.push(loud(3));
    detector.push(Float32Array.from([0.25, 0.5]));
    const tail = detector.tail(3);
    expect(tail.length).toBe(3 * WAKE_SAMPLE_RATE);
    // The two newest samples survive at the end, in order.
    expect(tail[tail.length - 2]).toBeCloseTo(0.25, 6);
    expect(tail[tail.length - 1]).toBeCloseTo(0.5, 6);
  });

  it('returns nothing before any audio has arrived', () => {
    const { detector } = build();
    expect(detector.tail(3).length).toBe(0);
    expect(detector.level()).toBe(-120);
  });
});

describe('the silence gate', () => {
  it('reads a quiet room as below the threshold', () => {
    const { detector } = build();
    detector.push(quiet(1));
    expect(detector.level()).toBeLessThan(SILENCE_DB);
  });

  it('reads speech as above the threshold', () => {
    const { detector } = build();
    detector.push(loud(1));
    expect(detector.level()).toBeGreaterThan(SILENCE_DB);
  });

  it('does not touch the models for a window of silence', async () => {
    const { detector, melRun, embRun } = build();
    detector.push(quiet(2));
    const score = await detector.analyse();

    expect(score.db).toBeLessThan(SILENCE_DB);
    expect(score.fired).toBe(false);
    // This is the saving: silence never reaches ONNX.
    expect(melRun).not.toHaveBeenCalled();
    expect(embRun).not.toHaveBeenCalled();
  });

  it('runs both models once there is something to hear', async () => {
    const { detector, melRun, embRun } = build();
    detector.push(loud(2));
    const score = await detector.analyse();

    expect(melRun).toHaveBeenCalledTimes(1);
    expect(embRun).toHaveBeenCalledTimes(1);
    expect(score.phrase).toBeGreaterThan(0.9);
  });
});

describe('heardSpeechWithin', () => {
  it('says no until somebody has spoken', () => {
    const { detector } = build();
    detector.push(quiet(1));
    detector.level();
    expect(detector.heardSpeechWithin(3_500)).toBe(false);
  });

  it('says yes for as long as the window lasts', () => {
    const { detector } = build();
    detector.push(loud(1));
    detector.level();
    expect(detector.heardSpeechWithin(3_500)).toBe(true);
    // The window is a promise about the past, so it must expire.
    expect(detector.heardSpeechWithin(3_500, Date.now() + 10_000)).toBe(false);
  });

  it('forgets the speech when the session is reset', () => {
    const { detector } = build();
    detector.push(loud(1));
    detector.level();
    expect(detector.heardSpeechWithin(3_500)).toBe(true);
    detector.reset();
    expect(detector.heardSpeechWithin(3_500)).toBe(false);
  });
});

describe('the refractory window', () => {
  it('fires once, then refuses to fire again immediately', async () => {
    const { detector } = build(1, { th1: 0.5 });
    detector.push(loud(2));

    const first = await detector.analyse(1_000_000);
    expect(first.fired).toBe(true);

    // The same audio, a moment later: the phrase is still in the window, but
    // a long "heyyy quill" must not wake the assistant five times.
    const again = await detector.analyse(1_000_100);
    expect(again.fired).toBe(false);

    const later = await detector.analyse(1_002_000);
    expect(later.fired).toBe(true);
  });
});

describe('which span of the buffer gets scored', () => {
  /**
   * The mel stub answers with its own frame index in every bin, so the batch
   * handed to the embedding model can be read back as "which frame did you
   * start at". That is the only way to see the choice from outside: the score
   * itself comes from a fixed embedding and says nothing about the audio.
   */
  const FRAMES = 170; // 1.7 s at 10 ms per frame

  function indexMel() {
    const data = new Float32Array(FRAMES * 32);
    for (let f = 0; f < FRAMES; f++) {
      for (let d = 0; d < 32; d++) data[f * 32 + d] = f;
    }
    return { mel: { dims: [1, 1, FRAMES, 32], data } };
  }

  async function startFrame(speechFrom: number, speechTo: number): Promise<number> {
    const melRun = vi.fn(async () => indexMel());
    const embRun = vi.fn(async () => ({
      emb: { dims: [2, 1, 1, 96], data: new Float32Array(DIM).fill(1) },
    }));
    const clf: WakeClassifier = {
      win: 1, stride: 1, k: 2, // need = 1 + 1*(2-1) = 2 frames
      mu: new Array(DIM).fill(0), sd: new Array(DIM).fill(1),
      stage1: head(0.5), stage2: head(0), phrase: 'Hey Quill', starter: true,
    };
    const detector = new WakeWordDetector(
      clf,
      { inputNames: ['input'], outputNames: ['mel'], run: melRun } as any,
      { inputNames: ['input_1'], outputNames: ['emb'], run: embRun } as any,
      {},
    );

    const audio = new Float32Array(Math.round(1.7 * WAKE_SAMPLE_RATE)).fill(0.0002);
    for (let i = Math.round(speechFrom * WAKE_SAMPLE_RATE); i < Math.round(speechTo * WAKE_SAMPLE_RATE); i++) {
      audio[i] = 0.5 * Math.sin((2 * Math.PI * 220 * i) / WAKE_SAMPLE_RATE);
    }
    detector.push(audio);
    await detector.analyse();

    // batch[0] is the first bin of the first frame, which is frameIndex/10 + 2.
    const tensor = (embRun.mock.calls[0] as any)[0].input_1;
    return Math.round((tensor.data[0] - 2) * 10);
  }

  it('starts where the speech is, not at the end of the buffer', async () => {
    // Speech at 0.3-0.6 s then silence. The newest span would start at
    // FRAMES - need = 168, which is the bug this replaced.
    const first = await startFrame(0.3, 0.6);
    expect(first).toBeGreaterThanOrEqual(28);
    expect(first).toBeLessThanOrEqual(60);
    expect(first).not.toBe(FRAMES - 2);
  });

  it('finds speech that runs to the newest sample', async () => {
    // 1.2-1.7 s of tone. Which 20 ms of a steady tone is loudest depends on
    // phase, so the span lands somewhere inside the burst rather than exactly
    // at its end — what matters is that it is inside the speech at all.
    const first = await startFrame(1.2, 1.7);
    expect(first).toBeGreaterThanOrEqual(120);
    expect(first).toBeLessThanOrEqual(FRAMES - 2);
  });
});
