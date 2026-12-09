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

import MiaVoiceButton, { micLabel } from './MiaVoiceButton';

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
    // Both halves are local now: the wake word always was, and transcription
    // is once the model is downloaded.
    expect(text).toMatch(/runs on this device/i);
    expect(text).toMatch(/speech model/i);
    // The part that can still leave is the fallback, and it has to be named
    // rather than described as the normal path.
    expect(text).toMatch(/gemini/i);
    expect(text).toMatch(/not stored/i);
  });

  it('says the same thing with tutor mode on', async () => {
    // Tutor mode transcribes every sentence, so the disclosure matters more
    // there, not less — it must not be conditional on the toggle.
    await render(true);
    const button = container.querySelector('.mia-voice-mic') as HTMLButtonElement;
    await act(async () => { button.click(); });
    expect(panelText()).toMatch(/speech model/i);
    expect(panelText()).toMatch(/gemini/i);
  });
});

/**
 * The label, in the same priority order as the colour.
 *
 * The chain used to be one nested ternary, and adding the "waiting" case
 * left the branches below it lined up under the wrong `?`. These pin the
 * order down so the next case cannot silently reorder the rest.
 */
describe('what the button says', () => {
  const base = { catching: false, addressed: false, tutorMode: false, enabled: true };

  it('says it is waiting out a throttle', () => {
    expect(micLabel('waiting', base)).toBe('Rate limited — waiting a moment');
  });

  it('does not call a throttle a fault', () => {
    // The old failure path stopped listening and went red. Waiting is not
    // broken, so it must not borrow that wording.
    expect(micLabel('waiting', base)).not.toMatch(/not listening|unavailable/i);
  });

  it('keeps the fault wording for a fault', () => {
    expect(micLabel('unavailable', { ...base, error: 'Check the key in Settings.' }))
      .toBe('Check the key in Settings.');
  });

  it('still reports the microphone as off when it is off', () => {
    // Checked before everything else: an unavailable mic nobody turned on is
    // not a problem to report.
    expect(micLabel('unavailable', { ...base, enabled: false }))
      .toBe('Voice is off — turn it on');
  });
});
