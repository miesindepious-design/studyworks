import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
  it('uses the preferred female natural voice and natural sentence pauses', () => {
    speakText('Hello there. How are you?');
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(spoken).toHaveLength(2);
    expect(spoken[0].voice?.name).toContain('Ava');
    expect(spoken[0].text).toBe('Hello there.');
    expect(spoken[1].text).toBe('How are you?');
  });

  it('does not read Markdown punctuation aloud', () => {
    speakText('## Answer\n**Osmosis** moves water.');
    expect(spoken[0].text).toBe('Answer');
    expect(spoken[1].text).toBe('Osmosis moves water.');
  });

  it('can immediately interrupt the assistant that is currently speaking', () => {
    expect((speaker as any).stopSpeaking).toBeTypeOf('function');
    (speaker as any).stopSpeaking();
    expect(cancel).toHaveBeenCalledTimes(1);
  });
});

describe('personalGreeting', () => {
  it('greets the student by their first name and identifies the tutor', () => {
    expect(personalGreeting('pious favour', 'tutor')).toBe('Hi pious. Quill here. How can I help you?');
  });

  it('greets the student by their first name and identifies Copilot', () => {
    expect(personalGreeting('pious favour', 'assistant')).toBe('Hi pious. Copilot here. How can I help you?');
  });

  it('still sounds natural when the account has no name', () => {
    expect(personalGreeting('', 'assistant')).toBe('Hi there. Copilot here. How can I help you?');
  });
});
