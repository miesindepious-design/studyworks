/**
 * The wake words.
 *
 * "Quill" routes by page: Copilot around the app, the tutor on its own page.
 * "Hi Tutor" only works on the tutor page. Anything that is not a wake word
 * is ignored — the tutor carries on working.
 */
import { describe, it, expect } from 'vitest';

import { detectWake, stripWake } from './useQuillVoice';

describe('the wake words', () => {
  it('wakes the assistant', () => {
    expect(detectWake('hey Quill')).toBe('assistant');
    expect(detectWake('Hey Quill, open my notes')).toBe('assistant');
    expect(detectWake('okay quill')).toBe('assistant');
  });

  it('routes a bare Quill to the tutor only on the tutor page', () => {
    expect(detectWake('quill', true)).toBe('tutor');
    expect(detectWake('Quill, explain photosynthesis', true)).toBe('tutor');
    expect(detectWake('Quill, open my notes')).toBe('assistant');
  });

  it('answers to Hi Tutor only on the tutor page', () => {
    expect(detectWake('hi tutor', true)).toBe('tutor');
    expect(detectWake('Hi Tutor, explain photosynthesis', true)).toBe('tutor');
    expect(detectWake('hi tutor')).toBeNull();
    expect(detectWake('Hi Tutor, explain photosynthesis')).toBeNull();
  });

  it('answers to a bare Quill as well', () => {
    expect(detectWake('quill')).toBe('assistant');
    expect(detectWake('Quill, open my notes')).toBe('assistant');
  });

  it('ignores everything else', () => {
    // The rule that matters: the tutor carries on working through every
    // sound that is not its wake word.
    expect(detectWake('what is photosynthesis')).toBeNull();
    expect(detectWake('turn on the light')).toBeNull();
    expect(detectWake('the teacher is talking')).toBeNull();
    expect(detectWake('')).toBeNull();
  });

  it('takes the words after the wake phrase as the ask', () => {
    expect(stripWake('hey Quill open my notes')).toBe('open my notes');
    expect(stripWake('Quill, explain photosynthesis', true)).toBe('explain photosynthesis');
    expect(stripWake('Hi Tutor, explain photosynthesis', true)).toBe('explain photosynthesis');
  });

  it('keeps a command that comes in the same breath as the wake word', () => {
    // "hey Quill, open my notes" is one utterance. The words after the
    // wake word are the command and must not be thrown away.
    expect(detectWake('hey Quill open my notes')).toBe('assistant');
    expect(stripWake('hey Quill open my notes')).toBe('open my notes');
    expect(detectWake('Hi Tutor explain photosynthesis', true)).toBe('tutor');
    expect(stripWake('Hi Tutor explain photosynthesis', true)).toBe('explain photosynthesis');
  });
});
