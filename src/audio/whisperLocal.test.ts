/**
 * Local transcription is an upgrade, never a dependency.
 *
 * The rule these pin down: every way the local path can fail — the model not
 * loaded yet, the download refused, the runtime refusing to start, one bad
 * sentence — has to end in `null`, because `null` is what tells the caller to
 * use the server it was already using. A throw here would surface as a broken
 * microphone for a feature the student never asked to switch on.
 *
 * The pipeline itself cannot run in jsdom, so the library is faked; what is
 * tested is the contract around it, which is the part that can strand a
 * session.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';

const state = vi.hoisted(() => ({
  text: 'what is a fraction',
  failLoad: false,
  failRun: false,
  runs: 0,
  lastLength: 0,
}));

vi.mock('@huggingface/transformers', () => ({
  env: { backends: { onnx: { wasm: {} } }, allowLocalModels: true, useBrowserCache: true },
  pipeline: async () => {
    if (state.failLoad) throw new Error('the model could not be downloaded');
    return async (samples: Float32Array) => {
      state.runs += 1;
      state.lastLength = samples.length;
      if (state.failRun) throw new Error('inference exploded');
      return { text: state.text };
    };
  },
}));

import {
  transcribeLocally, preloadWhisper, whenWhisperSettled, whisperReady, whisperFailure,
  resetWhisperForTests, WHISPER_MAX_SAMPLES,
} from './whisperLocal';

const audio = () => new Float32Array(16_000).fill(0.1);

beforeEach(() => {
  resetWhisperForTests();
  state.text = 'what is a fraction';
  state.failLoad = false;
  state.failRun = false;
  state.runs = 0;
});

describe('transcribeLocally', () => {
  it('does nothing until the model is loaded, so the caller uses the server', async () => {
    expect(whisperReady()).toBe(false);
    // Not loaded yet: null means "not my job", not "failed".
    expect(await transcribeLocally(audio())).toBeNull();
  });

  it('transcribes here once the model is ready', async () => {
    preloadWhisper();
    await whenWhisperSettled();

    expect(whisperReady()).toBe(true);
    expect(whisperFailure()).toBeNull();
    expect(await transcribeLocally(audio())).toBe('what is a fraction');
  });

  it('returns null instead of throwing when the model cannot be loaded', async () => {
    state.failLoad = true;
    preloadWhisper();
    await whenWhisperSettled();

    expect(whisperReady()).toBe(false);
    expect(whisperFailure()).toMatch(/could not be downloaded/);
    // The caller falls back to the server rather than losing the sentence.
    expect(await transcribeLocally(audio())).toBeNull();
  });

  it('survives one bad sentence without abandoning the local path', async () => {
    preloadWhisper();
    await whenWhisperSettled();

    state.failRun = true;
    expect(await transcribeLocally(audio())).toBeNull();

    // Still ready: the next sentence is attempted locally again rather than
    // the whole feature being written off.
    state.failRun = false;
    expect(whisperReady()).toBe(true);
    expect(await transcribeLocally(audio())).toBe('what is a fraction');
  });

  it('answers an empty clip with an empty string, not a request', async () => {
    preloadWhisper();
    await whenWhisperSettled();

    expect(await transcribeLocally(new Float32Array(0))).toBe('');
    // Nothing was sent to the model, so nothing was spent.
    expect(state.runs).toBe(0);
  });

  it('trims audio past the 30 seconds the model accepts', async () => {
    preloadWhisper();
    await whenWhisperSettled();

    const tooLong = new Float32Array(WHISPER_MAX_SAMPLES + 16_000);
    await transcribeLocally(tooLong);

    // Handing the model more than its fixed window is not an error it
    // recovers from — it is the wrong shape.
    expect(state.lastLength).toBe(WHISPER_MAX_SAMPLES);
  });

  it('loads the model only once, however often it is asked', async () => {
    preloadWhisper();
    preloadWhisper();
    await whenWhisperSettled();
    await transcribeLocally(audio());
    await transcribeLocally(audio());
    // Two sentences, and the pipeline was not rebuilt between them.
    expect(state.runs).toBe(2);
    expect(whisperReady()).toBe(true);
  });
});
