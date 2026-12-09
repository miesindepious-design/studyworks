/**
 * The microphone panel has to say where the sound goes.
 *
 * A product that listens and sends audio off the device needs that stated
 * where the microphone is switched on — not only in a policy nobody opens.
 * These tests hold the two halves of the claim in place: the wake word is
 * local, and everything after it is not.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const voice = {
  status: 'listening' as const,
  transcript: '',
  lastHeard: '',
  speechAvailable: true,
  error: null as string | null,
  addressed: false,
  catching: false,
  alwaysOn: true,
  speak: vi.fn(),
  retry: vi.fn(),
  stop: vi.fn(),
};

vi.mock('../hooks/useMiaVoice', () => ({
  useMiaVoice: () => voice,
  detectWake: () => false,
  stripWake: (t: string) => t,
}));

import MiaVoiceButton from './MiaVoiceButton';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

function render(tutorMode = false) {
  return act(async () => {
    root.render(
      <MiaVoiceButton
        onCommand={() => {}}
        tutorMode={tutorMode}
        onTutorModeChange={() => {}}
      />,
    );
  });
}

function panelText(): string {
  return container.querySelector('.mia-voice-options')?.textContent ?? '';
}

beforeEach(() => {
  localStorage.clear();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

function mic(): HTMLButtonElement {
  return container.querySelector('.mia-voice-mic') as HTMLButtonElement;
}

describe('turning voice on', () => {
  it('starts off and says so', async () => {
    // Opt-in means the first thing a student sees is an honest off state,
    // not a microphone that is already recording.
    await render();
    expect(mic().getAttribute('aria-label')).toBe('Voice is off — turn it on');
    expect(mic().dataset.tone).toBe('off');
  });

  it('turns on when the microphone is pressed, and remembers it', async () => {
    await render();
    await act(async () => { mic().click(); });

    expect(mic().getAttribute('aria-label')).toBe('Mia — say her name');
    expect(JSON.parse(localStorage.getItem('studyworks:voiceSettings') || '{}').enabled).toBe(true);
  });

  it('opens the panel on that same press', async () => {
    // One press should both start listening and show what it will do.
    await render();
    await act(async () => { mic().click(); });
    expect(container.querySelector('.mia-voice-options')).not.toBeNull();
  });
});

describe('the microphone panel', () => {
  it('is closed until the button is pressed', async () => {
    await render();
    expect(container.querySelector('.mia-voice-options')).toBeNull();
  });

  it('states where the audio goes', async () => {
    await render();
    const button = container.querySelector('.mia-voice-mic') as HTMLButtonElement;
    await act(async () => { button.click(); });

    const text = panelText();
    // The local half — the reason the wake word costs nothing and leaks nothing.
    expect(text).toMatch(/runs on this device/i);
    // The half that leaves: transcription, and that it is not kept.
    expect(text).toMatch(/sent away to be turned into text/i);
    expect(text).toMatch(/not stored/i);
  });

  it('says the same thing with tutor mode on', async () => {
    // Tutor mode transcribes every sentence, so the disclosure matters more
    // there, not less — it must not be conditional on the toggle.
    await render(true);
    const button = container.querySelector('.mia-voice-mic') as HTMLButtonElement;
    await act(async () => { button.click(); });
    expect(panelText()).toMatch(/sent away to be turned into text/i);
  });
});
