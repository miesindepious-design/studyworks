/**
 * The player is where a voice feature usually goes wrong quietly: it starts
 * a request, gets a 429, and either throws into a component or plays silence.
 * Both are worse than the robotic voice it replaced.
 *
 * The rules these pin down:
 *   - nothing audible → false, so the caller uses the browser voice;
 *   - something audible → true, even if a later sentence failed, because
 *     restarting the answer in a different voice mid-paragraph is worse;
 *   - a repeated line is not re-requested, because speech is billed;
 *   - **one sentence per request, never a joined pair.** That last one is not
 *     a performance note: v0.2.39 joined sentences to close the pause between
 *     them, the model read them as one utterance, and the student heard a
 *     different voice. The fix was reverted in v0.2.40, and this test is why
 *     it cannot come back by accident.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  /** Texts the player asked the server for, in order. */
  requested: [] as string[],
  /** The voice asked for on each request, in order. */
  voices: [] as (string | undefined)[],
  /** When playback was scheduled to start, per source. */
  starts: [] as number[],
  /** The playback rate each source was given, in order. */
  rates: [] as number[],
  /** Fail this many requests from the front of the queue. */
  failFirst: 0,
  /** Fail any request for these exact texts. */
  failFor: new Set<string>(),
  /** Return zero-length audio for these texts. */
  silentFor: new Set<string>(),
  /** How many requests were open at the same time, at the peak. */
  peakInFlight: 0,
  inFlight: 0,
}));

vi.mock('../api/ai', () => ({
  speakAudio: vi.fn(async (text: string, voice?: string) => {
    state.requested.push(text);
    state.voices.push(voice);
    state.inFlight += 1;
    state.peakInFlight = Math.max(state.peakInFlight, state.inFlight);
    try {
      // A tick, so requests issued together are observed together. The real
      // call is a network round trip; this only has to be slower than the
      // loop that issues them.
      await new Promise(r => setTimeout(r, 0));
      if (state.failFirst > 0) {
        state.failFirst -= 1;
        throw new Error('429');
      }
      if (state.failFor.has(text)) throw new Error('429');
      const samples = state.silentFor.has(text) ? 0 : 24_000; // 1 s at 24 kHz
      const pcm = new ArrayBuffer(samples * 2);
      return { pcm, sampleRate: 24_000 };
    } finally {
      state.inFlight -= 1;
    }
  }),
}));

import { isSpeaking, speakWithModel, stopModelSpeech, resetModelSpeechForTests } from './tts';

class FakeBuffer {
  duration: number;
  constructor(public length: number, public sampleRate: number) {
    this.duration = length / sampleRate;
  }
  getChannelData() { return new Float32Array(this.length); }
}

class FakeSource {
  buffer: FakeBuffer | null = null;
  onended: (() => void) | null = null;
  connected = false;
  stopped = false;
  playbackRate = { value: 1 };
  constructor(private ctx: FakeContext) {}
  connect() { this.connected = true; }
  start(at: number) {
    state.starts.push(at);
    state.rates.push(this.playbackRate.value);
    this.ctx.scheduled.push(this);
  }
  stop() { this.stopped = true; }
}

class FakeContext {
  state: 'running' | 'suspended' = 'running';
  currentTime = 10;
  destination = {};
  scheduled: FakeSource[] = [];
  createBuffer(_channels: number, length: number, sampleRate: number) {
    return new FakeBuffer(length, sampleRate);
  }
  createBufferSource() { return new FakeSource(this); }
  async resume() { this.state = 'running'; }
}

let ctx: FakeContext;

beforeEach(() => {
  resetModelSpeechForTests();
  state.requested.length = 0;
  state.voices.length = 0;
  state.starts.length = 0;
  state.rates.length = 0;
  state.failFirst = 0;
  state.failFor = new Set();
  state.silentFor = new Set();
  state.peakInFlight = 0;
  state.inFlight = 0;
  ctx = new FakeContext();
  vi.stubGlobal('AudioContext', function () { return ctx; });
});

describe('speakWithModel', () => {
  it('returns false when the platform has no audio at all', async () => {
    vi.unstubAllGlobals();
    // No AudioContext: the caller must fall back rather than lose the answer.
    expect(await speakWithModel(['Hello there.'])).toBe(false);
    expect(state.requested).toEqual([]);
  });

  it('asks the model for one sentence at a time, never a joined pair', async () => {
    expect(await speakWithModel(['First.', 'Second.', 'Third.'])).toBe(true);

    // The voice is the thing being protected here. Joining sentences into one
    // request made them contiguous — and made the model read them as a single
    // utterance, which is a different voice.
    expect(state.requested).toEqual(['First.', 'Second.', 'Third.']);
    for (const text of state.requested) {
      expect(text).not.toMatch(/\.\s/);
    }
  });

  it('plays each sentence after the one before it, with a beat between them', async () => {
    expect(await speakWithModel(['First.', 'Second.'])).toBe(true);

    expect(state.starts).toHaveLength(2);
    // The second starts after the first has finished — never on top of it.
    expect(state.starts[1]).toBeGreaterThan(state.starts[0] + 0.9);
  });

  it('gives a clause join less air than a finished thought', async () => {
    // Each rendered line is exactly 1 s long, so the gap is whatever is left.
    const gap = (i: number) => state.starts[i + 1] - state.starts[i] - 1;

    await speakWithModel(['and then,', 'That is the idea.']);
    const clause = gap(0);

    state.starts.length = 0;
    resetModelSpeechForTests();

    await speakWithModel(['That is the idea.', 'Now the next one.']);
    const sentence = gap(0);

    // This is the whole point of the change: the join between two halves of a
    // sentence is a breath, not a full stop. Identical gaps everywhere is what
    // made her sound like a machine reading a list.
    expect(clause).toBeLessThan(sentence);
    // And neither is longer than the beat the student approved.
    expect(sentence).toBeLessThanOrEqual(0.18);
    expect(clause).toBeLessThanOrEqual(0.18);
  });

  it('asks ahead, so a render becomes less of a pause', async () => {
    await speakWithModel(['One.', 'Two.', 'Three.', 'Four.']);

    // Every sentence asked for exactly once, in order, on its own.
    expect(state.requested).toEqual(['One.', 'Two.', 'Three.', 'Four.']);
    // And more than one request was open at a time, which is the only latency
    // knob that cannot change a single sample.
    expect(state.peakInFlight).toBeGreaterThan(1);
  });

  it('does not pay twice for a line it has already spoken', async () => {
    await speakWithModel(['Hi Sam. Mia here.']);
    await speakWithModel(['Hi Sam. Mia here.']);

    // The greeting is the same sentence every time the wake word fires.
    expect(state.requested).toEqual(['Hi Sam. Mia here.']);
    expect(state.starts).toHaveLength(2);
  });

  it('returns false when nothing could be spoken, so the caller falls back', async () => {
    state.failFirst = 5;
    expect(await speakWithModel(['Hello there.'])).toBe(false);
    expect(state.starts).toEqual([]);
  });

  it('keeps what it already said when a later sentence fails', async () => {
    // The student has already heard Mia start. Restarting the whole answer in
    // a different voice mid-paragraph would be worse than letting it stop.
    state.failFor = new Set(['Second.']);

    expect(await speakWithModel(['First.', 'Second.'])).toBe(true);
    expect(state.starts).toHaveLength(1);
  });

  it('treats a sentence with no audio as a failure, not as silence', async () => {
    state.silentFor = new Set(['Nothing.']);
    // Zero-length audio means the model did not actually speak.
    expect(await speakWithModel(['Nothing.'])).toBe(false);
  });

  it('stops every scheduled sentence when interrupted', async () => {
    await speakWithModel(['One.', 'Two.']);
    stopModelSpeech();
    expect(ctx.scheduled.every(s => s.stopped)).toBe(true);
  });

  it('reports that she is audible while a line is scheduled', async () => {
    // The microphone uses this. Her answer plays through Web Audio, which
    // never sets `speechSynthesis.speaking`, so without it her own voice is
    // transcribed and asked back to her — a loop, in tutor mode, where the
    // microphone is open while she talks.
    expect(isSpeaking()).toBe(false);
    await speakWithModel(['One.', 'Two.']);
    expect(isSpeaking()).toBe(true);

    stopModelSpeech();
    expect(isSpeaking()).toBe(false);
  });

  it('resumes a suspended context, so the first greeting is audible', async () => {
    ctx.state = 'suspended';
    expect(await speakWithModel(['Hello.'])).toBe(true);
    expect(ctx.state).toBe('running');
  });

  it('does not hang when the context can never start', async () => {
    // This is the v0.2.37 bug, reproduced. A page that has never been
    // interacted with has a suspended AudioContext, and resume() then stays
    // pending for ever. Awaiting it unconditionally meant speakWithModel never
    // returned, so the caller never fell back — she said nothing at all, and
    // the microphone looked broken.
    ctx.state = 'suspended';
    ctx.resume = () => new Promise<void>(() => {}); // never settles

    const before = Date.now();
    const spoke = await speakWithModel(['Hello.']);
    const elapsed = Date.now() - before;

    expect(spoke).toBe(false);
    expect(state.starts).toEqual([]);
    // It gives up promptly rather than waiting for a gesture that may not come.
    expect(elapsed).toBeLessThan(3_000);
  });

  it('refuses to schedule audio into a context that never started', async () => {
    // resume() can resolve while the context stays suspended. A suspended
    // context accepts sources without complaint and plays them to nowhere, so
    // scheduling one would look like success and leave the student in silence.
    ctx.state = 'suspended';
    ctx.resume = async () => { /* resolves; the context stays suspended */ };

    expect(await speakWithModel(['Hello.'])).toBe(false);
    expect(state.starts).toEqual([]);
  });

  it('gives up on a sentence the server never returns', async () => {
    // A cold serverless function must not hold the greeting hostage; falling
    // back to the browser voice is better than an unbounded wait.
    const { speakAudio } = await import('../api/ai');
    vi.mocked(speakAudio).mockImplementationOnce(() => new Promise(() => {}) as never);

    vi.useFakeTimers();
    try {
      const pending = speakWithModel(['Slow.']);
      await vi.advanceTimersByTimeAsync(6_000);
      expect(await pending).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('asks for the voice it was given, and nothing when it was given none', async () => {
    await speakWithModel(['Hello.'], { voice: 'Sadachbia' });
    expect(state.voices).toEqual(['Sadachbia']);

    state.voices.length = 0;
    resetModelSpeechForTests();
    await speakWithModel(['Hello again.']);
    expect(state.voices).toEqual([undefined]);
  });

  it('does not replay a cached line in the old voice after a change', async () => {
    // Cached audio is a performance, and the same sentence in another voice is
    // a different performance. Keyed on text alone, changing the voice would
    // replay the previous one — the new choice would look broken.
    await speakWithModel(['Hello.'], { voice: 'Sulafat' });
    await speakWithModel(['Hello.'], { voice: 'Zephyr' });

    expect(state.voices).toEqual(['Sulafat', 'Zephyr']);
    expect(state.starts).toHaveLength(2);
  });

  it('still costs nothing to repeat a line in the same voice', async () => {
    await speakWithModel(['Hi Sam.'], { voice: 'Sulafat' });
    await speakWithModel(['Hi Sam.'], { voice: 'Sulafat' });
    expect(state.requested).toEqual(['Hi Sam.']);
  });

  it('plays a line faster when asked, and leaves it alone when not', async () => {
    await speakWithModel(['One.', 'Two.'], { rate: 1.12 });
    expect(state.rates).toEqual([1.12, 1.12]);

    state.rates.length = 0;
    resetModelSpeechForTests();
    await speakWithModel(['One.'], { rate: 1 });
    // At rate 1 nothing is set on the param at all, so the line is exactly the
    // samples the model returned.
    expect(state.rates).toEqual([1]);
  });

  it('measures the gap from the faster line, not the slower one', async () => {
    // Each line is 1 s of audio. Played at 1.12 it occupies 1/1.12 s of the
    // clock, so the next start has to be computed from that — adding the full
    // duration would leave a gap as long as the difference.
    await speakWithModel(['One.', 'Two.'], { rate: 1.12 });

    const played = 1 / 1.12;
    const gap = state.starts[1] - state.starts[0] - played;
    expect(gap).toBeGreaterThan(0);
    expect(gap).toBeLessThanOrEqual(0.18);
  });

  it('refuses a nonsense rate rather than playing at it', async () => {
    await speakWithModel(['One.'], { rate: 0 });
    await speakWithModel(['Two.'], { rate: Number.NaN });
    // Both fall back to unchanged playback instead of a silent or infinite line.
    expect(state.rates).toEqual([1, 1]);
  });
});
