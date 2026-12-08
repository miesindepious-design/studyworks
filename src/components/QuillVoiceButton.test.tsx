import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import QuillVoiceButton, { micTone } from './QuillVoiceButton';

const voice = {
  status: 'listening' as string,
  transcript: '',
  lastHeard: '',
  speechAvailable: true,
  error: null as string | null,
  activeTarget: null as null | 'assistant' | 'tutor',
  cue: null as null | 'assistant' | 'tutor',
  retry: vi.fn(),
};

vi.mock('../hooks/useQuillVoice', () => ({ useQuillVoice: () => voice }));
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  voice.status = 'listening';
  voice.activeTarget = null;
  voice.cue = null;
  voice.error = null;
  voice.retry = vi.fn();
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

async function render() {
  await act(async () => { root.render(createElement(QuillVoiceButton, { onCommand: vi.fn() })); });
}

function mic() {
  return container.querySelector('.quill-voice-mic')!;
}

describe('micTone', () => {
  it('is neutral while nobody has been woken', () => {
    expect(micTone('listening', null)).toBe('idle');
  });

  it('gives each assistant its own colour', () => {
    expect(micTone('listening', 'assistant')).toBe('copilot');
    expect(micTone('heard', 'assistant')).toBe('copilot');
    expect(micTone('listening', 'tutor')).toBe('tutor');
    expect(micTone('heard', 'tutor')).toBe('tutor');
  });

  it('never claims an assistant is listening when the mic is not', () => {
    expect(micTone('unavailable', 'assistant')).toBe('unavailable');
    expect(micTone('off', 'tutor')).toBe('idle');
    expect(micTone('starting', 'assistant')).toBe('idle');
  });
});

describe('assistant listening feedback', () => {
  it('uses the Copilot colour and accessible label while Copilot is active', async () => {
    voice.activeTarget = 'assistant';
    await render();
    expect(mic().className).toContain('tone-copilot');
    expect(mic().getAttribute('data-tone')).toBe('copilot');
    expect(mic().getAttribute('aria-label')).toBe('Copilot is listening');
  });

  it('uses a different Tutor colour and accessible label while the tutor is active', async () => {
    voice.activeTarget = 'tutor';
    await render();
    expect(mic().className).toContain('tone-tutor');
    expect(mic().className).not.toContain('tone-copilot');
    expect(mic().getAttribute('aria-label')).toBe('AI Tutor is listening');
  });

  it('shows only the brand accent when the mic is on but no assistant is chosen', async () => {
    await render();
    expect(mic().className).toContain('tone-idle');
    expect(mic().className).toContain('on');
    expect(mic().className).not.toContain('tone-copilot');
    expect(mic().className).not.toContain('tone-tutor');
  });

  it('drops the assistant colour the moment the microphone stops working', async () => {
    voice.activeTarget = 'assistant';
    voice.status = 'unavailable';
    voice.error = 'Microphone access is blocked.';
    await render();
    expect(mic().className).toContain('tone-unavailable');
    expect(mic().className).not.toContain('tone-copilot');
    expect(mic().getAttribute('aria-label')).toBe('Microphone access is blocked.');
  });

  it('says why in the panel rather than leaving the student guessing', async () => {
    voice.status = 'unavailable';
    voice.error = 'Voice needs an AI key.';
    await render();
    await act(async () => { (mic() as HTMLElement).click(); });
    expect(container.textContent).toContain('Voice needs an AI key.');
  });

  it('offers a way back without reloading the app', async () => {
    voice.status = 'unavailable';
    voice.error = 'Microphone access is blocked.';
    await render();
    await act(async () => { (mic() as HTMLElement).click(); });
    const retry = Array.from(container.querySelectorAll('button'))
      .find(b => (b.textContent ?? '').includes('Try the microphone again'));
    expect(retry).toBeTruthy();
    await act(async () => { retry!.click(); });
    expect(voice.retry).toHaveBeenCalled();
  });
});

describe('the moment the wake word is caught', () => {
  it('takes the assistant colour before the transcript has confirmed it', async () => {
    // The detector has matched; nothing has been transcribed yet.
    voice.cue = 'assistant';
    await render();

    expect(mic().className).toContain('tone-copilot');
    expect(mic().className).toContain('catching');
    expect(mic().getAttribute('data-catching')).toBe('true');
    // Saying "Copilot is listening" here would be a lie — it is still checking.
    expect(mic().getAttribute('aria-label')).toBe('Heard the wake word — checking');
  });

  it('settles into the steady colour once the words agree', async () => {
    voice.cue = 'assistant';
    voice.activeTarget = 'assistant';
    await render();

    expect(mic().className).toContain('tone-copilot');
    expect(mic().className).not.toContain('catching');
    expect(mic().getAttribute('aria-label')).toBe('Copilot is listening');
  });

  it('is not "catching" when there is nothing being checked', async () => {
    await render();
    expect(mic().className).not.toContain('catching');
    expect(mic().getAttribute('data-catching')).toBeNull();
  });

  it('still says the microphone is broken rather than lighting up', async () => {
    voice.cue = 'assistant';
    voice.status = 'unavailable';
    voice.error = 'Microphone access is blocked.';
    await render();
    expect(mic().className).toContain('tone-unavailable');
    expect(mic().getAttribute('aria-label')).toBe('Microphone access is blocked.');
  });
});
