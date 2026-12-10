import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The model is tried before the browser voice, and jsdom has no AudioContext,
 * so `speakWithModel` resolves false on a microtask. Every assertion about
 * the browser voice therefore has to wait one turn.
 */
const flush = () => new Promise(resolve => setTimeout(resolve, 0));

// This file is about the fallback, so the model never speaks here: `speakAudio`
// is only reached when an AudioContext exists, which jsdom does not provide.
vi.mock('../api/ai', () => ({
  speakAudio: vi.fn(async () => { throw new Error('no key'); }),
}));

import * as speaker from './speak';

const { personalGreeting, speakText } = speaker;

class FakeUtterance {
  text: string;
  rate = 1;
  pitch = 1;
  lang = '';
  voice: SpeechSynthesisVoice | null = null;
  constructor(text: string) { this.text = text; }
}

const spoken: FakeUtterance[] = [];
const cancel = vi.fn();
const getVoices = vi.fn(() => [
  { name: 'Microsoft Guy Online (Natural)', lang: 'en-US', localService: false, voiceURI: 'guy', default: false },
  { name: 'Microsoft Ava Online (Natural)', lang: 'en-US', localService: false, voiceURI: 'ava', default: false },
] as SpeechSynthesisVoice[]);

beforeEach(() => {
  spoken.length = 0;
  cancel.mockClear();
  vi.stubGlobal('SpeechSynthesisUtterance', FakeUtterance);
  vi.stubGlobal('speechSynthesis', {
    cancel,
    getVoices,
    speak: (utterance: FakeUtterance) => spoken.push(utterance),
  });
});

afterEach(() => vi.unstubAllGlobals());

describe('shared assistant speech', () => {
  it('uses the preferred female natural voice and natural sentence pauses', async () => {
    speakText('Hello there. How are you?');
    await flush();
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(spoken).toHaveLength(2);
    expect(spoken[0].voice?.name).toContain('Ava');
    expect(spoken[0].text).toBe('Hello there.');
    expect(spoken[1].text).toBe('How are you?');
  });

  it('does not read Markdown punctuation aloud', async () => {
    speakText('## Answer\n**Osmosis** moves water.');
    await flush();
    expect(spoken[0].text).toBe('Answer');
    expect(spoken[1].text).toBe('Osmosis moves water.');
  });

  it('can immediately interrupt the assistant that is currently speaking', () => {
    expect((speaker as any).stopSpeaking).toBeTypeOf('function');
    (speaker as any).stopSpeaking();
    expect(cancel).toHaveBeenCalledTimes(1);
  });
});

describe('before the voice list has loaded', () => {
  /** A synthesiser that reports no voices until the platform says otherwise. */
  function stubPendingVoices() {
    let voices: SpeechSynthesisVoice[] = [];
    const listeners = new Set<() => void>();
    const speak = vi.fn();
    vi.stubGlobal('speechSynthesis', {
      cancel: vi.fn(),
      getVoices: () => voices,
      speak,
      addEventListener: (_: string, fn: () => void) => { listeners.add(fn); },
      removeEventListener: (_: string, fn: () => void) => { listeners.delete(fn); },
    });
    return {
      speak,
      load(list: SpeechSynthesisVoice[]) {
        voices = list;
        listeners.forEach(fn => fn());
      },
    };
  }

  it('speaks once the voices arrive instead of going silent', async () => {
    const fake = stubPendingVoices();
    speakText('Hi there. Copilot here.');
    await flush();

    // Nothing spoken yet: there was no voice to speak with.
    expect(fake.speak).not.toHaveBeenCalled();

    fake.load([
      { name: 'Microsoft Ava Online (Natural)', lang: 'en-US', localService: false, voiceURI: 'ava', default: false },
    ] as SpeechSynthesisVoice[]);

    expect(fake.speak).toHaveBeenCalledTimes(2);
    expect((fake.speak.mock.calls[0][0] as FakeUtterance).voice?.name).toContain('Ava');
  });

  it('still speaks when the list never arrives', async () => {
    vi.useFakeTimers();
    try {
      const fake = stubPendingVoices();
      speakText('Hi there.');
      // Let the model attempt resolve; it cannot, so the browser path starts.
      await vi.advanceTimersByTimeAsync(0);
      expect(fake.speak).not.toHaveBeenCalled();
      vi.advanceTimersByTime(500);
      expect(fake.speak).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('drops a late reply if a newer one has already taken over', async () => {
    const fake = stubPendingVoices();
    speakText('First answer.');
    speakText('Second answer.');
    await flush();

    fake.load([
      { name: 'Microsoft Ava Online (Natural)', lang: 'en-US', localService: false, voiceURI: 'ava', default: false },
    ] as SpeechSynthesisVoice[]);

    // Only the second one is read: the first was superseded while waiting.
    const texts = fake.speak.mock.calls.map(call => (call[0] as FakeUtterance).text);
    expect(texts).toEqual(['Second answer.']);
  });
});

describe('personalGreeting', () => {
  it('greets the student by their first name and names her', () => {
    expect(personalGreeting('pious favour')).toBe('Hi pious. Mia here. How can I help you?');
  });

  it('still sounds natural when the account has no name', () => {
    expect(personalGreeting('')).toBe('Hi there. Mia here. How can I help you?');
  });
});
