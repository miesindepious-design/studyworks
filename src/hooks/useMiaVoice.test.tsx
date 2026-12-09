/**
 * The microphone, as a set of claims about calls.
 *
 * Idle listening has to cost nothing — that is the whole reason the wake word
 * runs on the device. Tutor mode is the opposite trade: it pays per sentence,
 * which is why it is a switch and not the default.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const { transcribe, spoken, state, detectors, segmenters } = vi.hoisted(() => ({
  transcribe: vi.fn(),
  spoken: [] as string[],
  state: { failModels: false, speech: true },
  detectors: [] as any[],
  segmenters: [] as any[],
}));

vi.mock('../api/ai', () => ({ transcribeAudio: (blob: Blob) => transcribe(blob) }));
vi.mock('../utils/speak', () => ({ speakText: (text: string) => { spoken.push(text); } }));

vi.mock('../audio/wakeWord', () => ({
  wakeWordSupported: () => true,
  createWakeDetector: async (options: any) => {
    if (state.failModels) throw new Error('models are missing');
    const detector = {
      options,
      closed: false,
      attach() {},
      tail() { return new Float32Array(3 * 16_000).fill(0.2); },
      reset() {},
      close() { this.closed = true; },
      fire() { options.onWake?.({ phrase: 0.99, voice: 0.9, db: -12, fired: true }); },
    };
    detectors.push(detector);
    return detector;
  },
}));

vi.mock('../audio/segmenter', () => ({
  UtteranceSegmenter: class {
    options: any;
    closed = false;
    constructor(options: any) { this.options = options; segmenters.push(this); }
    attach() {}
    push() {}
    close() { this.closed = true; }
    /** Pretend a sentence just finished. */
    say() { this.options.onUtterance(new Float32Array(16_000).fill(0.2)); }
  },
}));

import { useMiaVoice } from './useMiaVoice';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const command = vi.fn();
const wake = vi.fn();
const utterance = vi.fn();
let latest: ReturnType<typeof useMiaVoice> | null = null;
let tutorMode = false;
let enabled = true;

function Harness() {
  latest = useMiaVoice({
    onCommand: command, onWake: wake, onUtterance: utterance, tutorMode, enabled,
  });
  return null;
}

let container: HTMLDivElement;
let root: Root;

async function mount() {
  await act(async () => { root.render(createElement(Harness)); });
  await act(async () => {});
}

const detector = () => detectors[detectors.length - 1];
const segmenter = () => segmenters[segmenters.length - 1];

beforeEach(() => {
  detectors.length = 0;
  segmenters.length = 0;
  spoken.length = 0;
  latest = null;
  tutorMode = false;
  enabled = true;
  state.failModels = false;
  command.mockClear();
  wake.mockClear();
  utterance.mockReset();
  transcribe.mockReset();
  vi.stubGlobal('SpeechRecognition', undefined);
  vi.stubGlobal('MediaRecorder', class {
    ondataavailable: ((e: any) => void) | null = null;
    onstop: (() => void) | null = null;
    state = 'inactive';
    mimeType = 'audio/webm';
    start() { this.state = 'recording'; }
    stop() { this.state = 'inactive'; this.onstop?.(); }
  });
  Object.defineProperty(navigator, 'mediaDevices', {
    value: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [{ stop: vi.fn() }] }) },
    configurable: true,
  });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe('listening for her name', () => {
  it('costs nothing while nobody says it', async () => {
    await mount();
    expect(detector()).toBeTruthy();
    expect(latest?.status).toBe('listening');
    expect(transcribe).not.toHaveBeenCalled();
  });

  it('sends the buffer once, when the name is heard', async () => {
    transcribe.mockResolvedValue('hey mia');
    await mount();
    await act(async () => { detector().fire(); await Promise.resolve(); });
    expect(transcribe).toHaveBeenCalledTimes(1);
    expect(wake).toHaveBeenCalledWith(false);
  });

  it('takes a request that comes in the same breath', async () => {
    transcribe.mockResolvedValue('hey mia, open my notes');
    await mount();
    await act(async () => { detector().fire(); await Promise.resolve(); });
    expect(wake).toHaveBeenCalledWith(true);
    expect(command).toHaveBeenCalledWith('open my notes');
  });

  it('does not answer a transcript that never said her name', async () => {
    // The model proposed; the words declined. This is the false wake, and it
    // has to cost one transcription and nothing else.
    transcribe.mockResolvedValue('we should leave in ten minutes');
    await mount();
    await act(async () => { detector().fire(); await Promise.resolve(); });
    expect(command).not.toHaveBeenCalled();
    expect(wake).not.toHaveBeenCalled();
  });

  it('shows the catch immediately, before the transcript agrees', async () => {
    transcribe.mockResolvedValue('hey mia');
    await mount();
    expect(latest?.catching).toBe(false);
    act(() => { detector().fire(); });
    expect(latest?.catching).toBe(true);
    await act(async () => { await Promise.resolve(); });
    expect(latest?.catching).toBe(false);
    expect(latest?.addressed).toBe(true);
  });

  it('falls back to transcribing when the models will not load', async () => {
    state.failModels = true;
    await mount();
    expect(detector()).toBeUndefined();
    expect(latest?.status).toBe('listening');
  });
});

describe('turning voice on and off', () => {
  it('opens nothing at all while it is off', async () => {
    // The point of opt-in: no device, no model, no recogniser, no socket.
    enabled = false;
    await mount();
    expect(detector()).toBeUndefined();
    expect(segmenter()).toBeUndefined();
    expect(latest?.status).toBe('off');
    expect(transcribe).not.toHaveBeenCalled();
  });

  it('opens nothing even with tutor mode on', async () => {
    enabled = false;
    tutorMode = true;
    await mount();
    expect(segmenter()).toBeUndefined();
    expect(latest?.status).toBe('off');
  });

  it('starts the pipeline the moment it is turned on', async () => {
    enabled = false;
    await mount();
    expect(detector()).toBeUndefined();

    enabled = true;
    await act(async () => { root.render(createElement(Harness)); await Promise.resolve(); });

    expect(detector()).toBeTruthy();
    expect(latest?.status).toBe('listening');
  });

  it('closes the device again when it is turned off', async () => {
    await mount();
    const first = detector();
    expect(first).toBeTruthy();

    enabled = false;
    await act(async () => { root.render(createElement(Harness)); await Promise.resolve(); });

    expect(first.closed).toBe(true);
    expect(latest?.status).toBe('off');
  });

  it('does not start just because tutor mode was toggled while off', async () => {
    // The tutor-mode swap restarts the pipeline; it must not be a back door
    // into opening the microphone for someone who never turned voice on.
    enabled = false;
    await mount();

    tutorMode = true;
    await act(async () => { root.render(createElement(Harness)); await Promise.resolve(); });

    expect(segmenter()).toBeUndefined();
    expect(detector()).toBeUndefined();
  });
});

describe('tutor mode', () => {
  it('listens with the sentence segmenter, not the wake model', async () => {
    tutorMode = true;
    await mount();
    expect(segmenter()).toBeTruthy();
    expect(detector()).toBeUndefined();
  });

  it('asks what to say about a finished sentence', async () => {
    tutorMode = true;
    transcribe.mockResolvedValue('what is a fraction');
    utterance.mockResolvedValue('A fraction is part of a whole.');
    await mount();
    await act(async () => { segmenter().say(); await Promise.resolve(); await Promise.resolve(); });
    expect(utterance).toHaveBeenCalledWith('what is a fraction');
    expect(spoken).toEqual(['A fraction is part of a whole.']);
  });

  it('stays quiet when the answer is null', async () => {
    tutorMode = true;
    transcribe.mockResolvedValue('do you want a coffee');
    utterance.mockResolvedValue(null);
    await mount();
    await act(async () => { segmenter().say(); await Promise.resolve(); await Promise.resolve(); });
    expect(utterance).toHaveBeenCalled();
    expect(spoken).toEqual([]);
  });

  it('ignores a fragment too short to be a question', async () => {
    tutorMode = true;
    transcribe.mockResolvedValue('mm');
    await mount();
    await act(async () => { segmenter().say(); await Promise.resolve(); await Promise.resolve(); });
    expect(utterance).not.toHaveBeenCalled();
  });

  it('answers her name on its own without spending a request', async () => {
    // "Mia" and then nothing yet. She is already listening, so the only
    // honest reply is to say so — asking the model about the word "Mia"
    // would either cost a call for nothing or stay silent, and silence is
    // what makes the name feel broken.
    tutorMode = true;
    transcribe.mockResolvedValue('Mia');
    await mount();
    await act(async () => { segmenter().say(); await Promise.resolve(); await Promise.resolve(); });
    expect(utterance).not.toHaveBeenCalled();
    expect(spoken).toEqual(['Yes?']);
  });

  it('still takes a short request that names her', async () => {
    // The word floor exists to skip filler, not to refuse a named request.
    tutorMode = true;
    transcribe.mockResolvedValue('Mia, help');
    utterance.mockResolvedValue('With what?');
    await mount();
    await act(async () => { segmenter().say(); await Promise.resolve(); await Promise.resolve(); });
    expect(utterance).toHaveBeenCalledWith('Mia, help');
  });

  it('closes the segmenter when tutor mode is turned off', async () => {
    tutorMode = true;
    await mount();
    const first = segmenter();
    tutorMode = false;
    await act(async () => { root.render(createElement(Harness)); await Promise.resolve(); });
    expect(first.closed).toBe(true);
  });
});
