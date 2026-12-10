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

import { speakWithModel, stopModelSpeech, resetModelSpeechForTests } from './tts';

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

  it('plays each sentence, one after another, with a beat between them', async () => {
    expect(await speakWithModel(['First.', 'Second.'])).toBe(true);

    expect(state.requested).toEqual(['First.', 'Second.']);
    expect(state.starts).toHaveLength(2);
    // The second starts after the first has finished — never on top of it.
    expect(state.starts[1]).toBeGreaterThan(state.starts[0] + 0.9);
  });

  it('asks for the next sentence before the current one has finished', async () => {
    await speakWithModel(['One.', 'Two.', 'Three.']);
    // Every sentence was rendered exactly once, in order.
    expect(state.requested).toEqual(['One.', 'Two.', 'Three.']);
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

  it('resumes a suspended context, so the first greeting is audible', async () => {
    ctx.state = 'suspended';
    expect(await speakWithModel(['Hello.'])).toBe(true);
    expect(ctx.state).toBe('running');
  });
});
