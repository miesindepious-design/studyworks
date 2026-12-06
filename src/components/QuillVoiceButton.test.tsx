import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import QuillVoiceButton from './QuillVoiceButton';

const voice = {
  status: 'listening',
  transcript: '',
  speechAvailable: true,
  activeTarget: null as null | 'assistant' | 'tutor',
};

vi.mock('../hooks/useQuillVoice', () => ({ useQuillVoice: () => voice }));
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  voice.activeTarget = null;
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

async function render() {
  await act(async () => { root.render(createElement(QuillVoiceButton, { onCommand: vi.fn() })); });
}

describe('assistant listening feedback', () => {
  it('uses the Copilot colour and accessible label while Copilot is active', async () => {
    voice.activeTarget = 'assistant';
    await render();
    const mic = container.querySelector('.quill-voice-mic')!;
    expect(mic.className).toContain('copilot-active');
    expect(mic.getAttribute('aria-label')).toBe('Copilot is listening');
  });

  it('uses a different Tutor colour and accessible label while the tutor is active', async () => {
    voice.activeTarget = 'tutor';
    await render();
    const mic = container.querySelector('.quill-voice-mic')!;
    expect(mic.className).toContain('tutor-active');
    expect(mic.className).not.toContain('copilot-active');
    expect(mic.getAttribute('aria-label')).toBe('AI Tutor is listening');
  });
});
