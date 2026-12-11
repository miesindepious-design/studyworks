/**
 * The player is where a voice feature usually goes wrong quietly: it starts
 * a request, gets a 429, and either throws into a component or plays silence.
 * Both are worse than the robotic voice it replaced.
 *
 * The rules these pin down:
 *   - nothing audible → false, so the caller uses the browser voice;
 *   - something audible → true, even if a later sentence failed, because
 *     restarting the answer in a different voice mid-paragraph is worse;
 *   - a repeated line is not re-requested, because speech is billed.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  /** Texts the player asked the server for, in order. */
  requested: [] as string[],
  /** When playback was scheduled to start, per source. */
  starts: [] as number[],
  /** Fail this many requests from the front of the queue. */
  failFirst: 0,
  /** Fail any request for these exact texts. */
  failFor: new Set<string>(),
  /** Return zero-length audio for these texts. */
  silentFor: new Set<string>(),
}));

vi.mock('../api/ai', () => ({
  speakAudio: vi.fn(async (text: string) => {
    state.requested.push(text);
    if (state.failFirst > 0) {
      state.failFirst -= 1;
      throw new Error('429');
    }
    if (state.failFor.has(text)) throw new Error('429');
    const samples = state.silentFor.has(text) ? 0 : 24_000; // 1 s at 24 kHz
    const pcm = new ArrayBuffer(samples * 2);
    return { pcm, sampleRate: 24_000 };
  }),
}));

import { speakWithModel, stopModelSpeech, resetModelSpeechForTests, groupForVoice } from './tts';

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
  constructor(private ctx: FakeContext) {}
  connect() { this.connected = true; }
  start(at: number) {
    state.starts.push(at);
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
  state.starts.length = 0;
  state.failFirst = 0;
  state.failFor = new Set();
  state.silentFor = new Set();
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

  it('plays a group of sentences as one continuous stretch of audio', async () => {
    expect(await speakWithModel(['First.', 'Second.'])).toBe(true);

    // One request for the group, not one per sentence. The sentences inside
    // it are contiguous, so there is no server round trip in the middle of
    // them — that round trip was the gap the student was hearing.
    expect(state.requested).toEqual(['First. Second.']);
    expect(state.starts).toHaveLength(1);
  });

  it('asks for the next group before the current one has finished', async () => {
    await speakWithModel(['One.', 'Two.', 'Three.', 'Four.']);

    // Two groups, two requests — not one request per sentence.
    expect(state.requested).toEqual(['One. Two.', 'Three. Four.']);
    // The second group starts after the first has finished, never on top of it.
    expect(state.starts[1]).toBeGreaterThan(state.starts[0] + 0.9);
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

  it('retries a failed group one sentence at a time', async () => {
    // A throttled key refuses the whole request, so three sentences lost to
    // one 429 would be worse than one.
    state.failFor = new Set(['Third. Fourth.']);

    expect(await speakWithModel(['First.', 'Second.', 'Third.', 'Fourth.'])).toBe(true);
    expect(state.requested).toContain('Third.');
    expect(state.requested).toContain('Fourth.');
    // The first group still played.
    expect(state.starts.length).toBeGreaterThanOrEqual(1);
  });

  it('stops when a group cannot be rendered at all', async () => {
    // The student has already heard Mia start. Restarting the whole answer in
    // a different voice mid-paragraph would be worse than letting it stop.
    state.failFor = new Set(['Third. Fourth.', 'Third.', 'Fourth.']);

    expect(await speakWithModel(['First.', 'Second.', 'Third.', 'Fourth.'])).toBe(true);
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
});

describe('groupForVoice', () => {
  it('starts small and then widens', () => {
    // The first group is small so she starts talking quickly; the rest are
    // larger so the round trip is hidden behind what she is already saying.
    expect(groupForVoice(['a', 'b', 'c', 'd', 'e'])).toEqual([
      ['a', 'b'],
      ['c', 'd', 'e'],
    ]);
  });

  it('never loses a sentence', () => {
    const chunks = Array.from({ length: 17 }, (_, i) => `s${i}`);
    expect(groupForVoice(chunks).flat()).toEqual(chunks);
  });

  it('copes with nothing to say', () => {
    expect(groupForVoice([])).toEqual([]);
    expect(groupForVoice(['only one'])).toEqual([['only one']]);
  });
});
