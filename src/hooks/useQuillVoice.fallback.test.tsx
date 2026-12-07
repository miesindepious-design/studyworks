/**
 * The path the desktop app takes: no browser speech recognition, so short
 * recordings go to the server and come back as words.
 *
 * This had no test at all, which is how it shipped broken — every other
 * voice test stubbed SpeechRecognition, so the fallback was never run.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const { transcribe } = vi.hoisted(() => ({ transcribe: vi.fn() }));
vi.mock('../api/ai', () => ({ transcribeAudio: (blob: Blob) => transcribe(blob) }));

import { useQuillVoice } from './useQuillVoice';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const recorders: FakeRecorder[] = [];
class FakeRecorder {
  ondataavailable: ((e: any) => Promise<void>) | null = null;
  onstop: (() => void) | null = null;
  state = 'inactive';
  mimeType = 'audio/webm';
  constructor(_stream: any) { recorders.push(this); }
  start() { this.state = 'recording'; }
  stop() { this.state = 'inactive'; this.onstop?.(); }
}

/** A clip big enough to be worth sending (the hook ignores near-silence). */
const clip = () => ({ data: new Blob([new Uint8Array(2000)]) });

/** Hand the hook one recorded clip, the way the recorder would. */
function feed(recorder = recorders[0]) {
  return recorder.ondataavailable!(clip());
}

const command = vi.fn();
const wake = vi.fn();
let latest: ReturnType<typeof useQuillVoice> | null = null;

function Harness() {
  latest = useQuillVoice({ onCommand: command, onWake: wake });
  return null;
}

let container: HTMLDivElement;
let root: Root;

async function mount() {
  await act(async () => { root.render(createElement(Harness)); });
  // begin() awaits getUserMedia, so the recorder exists one tick later.
  await act(async () => {});
}

beforeEach(() => {
  recorders.length = 0;
  latest = null;
  command.mockClear();
  wake.mockClear();
  transcribe.mockReset();
  vi.stubGlobal('MediaRecorder', FakeRecorder);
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

describe('listening through the server', () => {
  it('starts recording when the browser has no speech recognition', async () => {
    vi.stubGlobal('SpeechRecognition', undefined);
    await mount();
    expect(recorders).toHaveLength(1);
    expect(latest?.status).toBe('listening');
  });

  it('wakes Copilot from a transcribed clip', async () => {
    vi.stubGlobal('SpeechRecognition', undefined);
    transcribe.mockResolvedValue('hi quill');
    await mount();
    await act(async () => { await feed(); });
    expect(transcribe).toHaveBeenCalledTimes(1);
    expect(wake).toHaveBeenCalledWith('assistant', false);
  });

  it('takes the words after the wake phrase from the same clip', async () => {
    vi.stubGlobal('SpeechRecognition', undefined);
    transcribe.mockResolvedValue('Hi Quill, open my notes');
    await mount();
    await act(async () => { await feed(); });
    expect(command).toHaveBeenCalledWith('open my notes', 'assistant');
  });

  it('says why it stopped instead of going quiet for ever', async () => {
    vi.stubGlobal('SpeechRecognition', undefined);
    transcribe.mockRejectedValue(new Error('Voice needs an AI key.'));
    await mount();
    await act(async () => { await feed(); });
    await act(async () => { await feed(); });
    expect(latest?.status).toBe('listening');
    await act(async () => { await feed(); });
    expect(latest?.status).toBe('unavailable');
    expect(latest?.error).toBe('Voice needs an AI key.');
  });

  it('forgets a failure once a clip gets through again', async () => {
    vi.stubGlobal('SpeechRecognition', undefined);
    transcribe.mockRejectedValueOnce(new Error('blip'));
    transcribe.mockResolvedValue('hi quill');
    await mount();
    await act(async () => { await feed(); });
    await act(async () => { await feed(); });
    // A bare wake word arms the assistant and waits for the question.
    expect(latest?.status).toBe('heard');
    expect(latest?.error).toBeNull();
    expect(wake).toHaveBeenCalledWith('assistant', false);
  });

  it('comes back to life when the student asks it to try again', async () => {
    vi.stubGlobal('SpeechRecognition', undefined);
    const getUserMedia = navigator.mediaDevices.getUserMedia as any;
    getUserMedia.mockRejectedValueOnce(Object.assign(new Error('denied'), { name: 'NotAllowedError' }));
    await mount();
    expect(latest?.status).toBe('unavailable');

    // The student allowed the microphone; the app should not need a reload.
    getUserMedia.mockResolvedValue({ getTracks: () => [{ stop: vi.fn() }] });
    await act(async () => { await latest?.retry(); });
    await act(async () => {});
    expect(latest?.status).toBe('listening');
    expect(latest?.error).toBeNull();
    expect(recorders).toHaveLength(1);
  });

  it('refuses to pretend to listen when the microphone is blocked', async () => {
    vi.stubGlobal('SpeechRecognition', undefined);
    (navigator.mediaDevices.getUserMedia as any).mockRejectedValue(
      Object.assign(new Error('denied'), { name: 'NotAllowedError' }),
    );
    await mount();
    expect(latest?.status).toBe('unavailable');
    expect(latest?.error).toContain('blocked');
  });
});

describe('when the browser speech service is unreachable', () => {
  class BrokenRecognition {
    static last: BrokenRecognition | null = null;
    onend: (() => void) | null = null;
    onresult: any = null;
    onerror: any = null;
    lang = '';
    continuous = false;
    interimResults = false;
    constructor() { BrokenRecognition.last = this; }
    start() {}
    stop() {}
  }

  it('falls back to the server instead of restarting for ever', async () => {
    vi.stubGlobal('SpeechRecognition', BrokenRecognition);
    await mount();
    expect(recorders).toHaveLength(0);

    await act(async () => { BrokenRecognition.last?.onerror?.({ error: 'network' }); });
    await act(async () => {});

    expect(recorders).toHaveLength(1);
    expect(latest?.speechAvailable).toBe(false);
    expect(latest?.status).toBe('listening');
  });

  it('tells the student when the microphone is refused outright', async () => {
    vi.stubGlobal('SpeechRecognition', BrokenRecognition);
    await mount();
    await act(async () => { BrokenRecognition.last?.onerror?.({ error: 'not-allowed' }); });
    expect(latest?.status).toBe('unavailable');
    expect(latest?.error).toContain('blocked');
    // No point recording: the same permission would be refused again.
    expect(recorders).toHaveLength(0);
  });
});
