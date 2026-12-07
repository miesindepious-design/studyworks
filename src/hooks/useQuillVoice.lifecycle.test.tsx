/** Speech recognition may restart after a natural pause, never after a stop. */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { useQuillVoice } from './useQuillVoice';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const instances: FakeRecognition[] = [];
class FakeRecognition {
  onend: (() => void) | null = null;
  onresult: any = null;
  onerror: any = null;
  lang = '';
  continuous = false;
  interimResults = false;
  starts = 0;
  constructor() { instances.push(this); }
  start() { this.starts += 1; }
  stop() { this.onend?.(); }
}

let container: HTMLDivElement;
let root: Root;
let latest: ReturnType<typeof useQuillVoice> | null = null;
function Harness() {
  latest = useQuillVoice({ onCommand: () => {} });
  return null;
}

const commandMock = vi.fn();
const wakeMock = vi.fn();
function RoutingHarness({ tutorActive }: { tutorActive: boolean }) {
  latest = useQuillVoice({ onCommand: commandMock, onWake: wakeMock, tutorActive });
  return null;
}

function hear(text: string) {
  const result = Object.assign([{ transcript: text }], { isFinal: true });
  instances[0]?.onresult?.({ resultIndex: 0, results: [result] });
}

beforeEach(() => {
  instances.length = 0;
  latest = null;
  commandMock.mockClear();
  wakeMock.mockClear();
  vi.stubGlobal('SpeechRecognition', FakeRecognition);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe('the microphone lifecycle', () => {
  it('does not restart recognition when explicitly stopped', async () => {
    await act(async () => { root.render(createElement(Harness)); });
    expect(instances).toHaveLength(1);
    await act(async () => { latest?.stop(); });
    expect(instances).toHaveLength(1);
    expect(latest?.status).toBe('off');
  });

  it('does not restart recognition after unmount', async () => {
    await act(async () => { root.render(createElement(Harness)); });
    expect(instances).toHaveLength(1);
    await act(async () => root.unmount());
    expect(instances).toHaveLength(1);
  });

  it('still restarts after a natural recognition pause', async () => {
    await act(async () => { root.render(createElement(Harness)); });
    expect(instances).toHaveLength(1);
    await act(async () => { instances[0].onend?.(); });
    expect(instances).toHaveLength(2);
    expect(instances[1].starts).toBe(1);
  });

  it('routes each exact wake word to its own assistant', async () => {
    await act(async () => { root.render(createElement(RoutingHarness, { tutorActive: false })); });
    await act(async () => { hear('Hi Quill, open my notes'); });
    expect(wakeMock).toHaveBeenCalledWith('assistant', true);
    expect(commandMock).toHaveBeenCalledWith('open my notes', 'assistant');
    expect(latest?.activeTarget).toBe('assistant');
    expect(latest?.status).toBe('listening');

    commandMock.mockClear();
    wakeMock.mockClear();
    await act(async () => { root.render(createElement(RoutingHarness, { tutorActive: true })); });
    await act(async () => { hear('Hi Quill'); });
    expect(wakeMock).toHaveBeenCalledWith('assistant', false);
    expect(latest?.activeTarget).toBe('assistant');

    wakeMock.mockClear();
    await act(async () => { hear('Hi Tutor'); });
    expect(wakeMock).toHaveBeenCalledWith('tutor', false);
    expect(latest?.activeTarget).toBe('tutor');
    await act(async () => { hear('what is osmosis'); });
    expect(commandMock).toHaveBeenCalledWith('what is osmosis', 'tutor');
    expect(latest?.status).toBe('listening');
  });

  it('ignores Hi Tutor outside the tutor page', async () => {
    await act(async () => { root.render(createElement(RoutingHarness, { tutorActive: false })); });
    await act(async () => { hear('Hi Tutor, explain osmosis'); });
    expect(wakeMock).not.toHaveBeenCalled();
    expect(commandMock).not.toHaveBeenCalled();
  });
});
