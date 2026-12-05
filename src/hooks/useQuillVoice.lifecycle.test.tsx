/** Speech recognition may restart after a natural pause, never after a stop. */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { useQuillVoice } from './useQuillVoice';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const instances: FakeRecognition[] = [];
class FakeRecognition {
  onend: (() => void) | null = null;
  onresult = null;
  onerror = null;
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

beforeEach(() => {
  instances.length = 0;
  latest = null;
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
});
