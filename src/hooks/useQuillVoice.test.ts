/**
 * Exact wake words: "Hi Quill" for Copilot and "Hi Tutor" for the tutor.
 * The tutor remains scoped to its page. Bare names and old wake phrases are
 * deliberately ignored so ordinary conversation does not trigger the AI.
 */
import { describe, it, expect } from 'vitest';

import { detectWake, stripWake } from './useQuillVoice';

describe('the exact wake words', () => {
  it('wakes Copilot with Hi Quill anywhere, including the tutor page', () => {
    expect(detectWake('hi quill')).toBe('assistant');
    expect(detectWake('Hi Quill, open my notes')).toBe('assistant');
    expect(detectWake('hi quill', true)).toBe('assistant');
  });

  it('wakes the tutor with Hi Tutor only on the tutor page', () => {
    expect(detectWake('hi tutor', true)).toBe('tutor');
    expect(detectWake('Hi Tutor, explain photosynthesis', true)).toBe('tutor');
    expect(detectWake('hi tutor')).toBeNull();
    expect(detectWake('Hi Tutor, explain photosynthesis')).toBeNull();
  });

  it('ignores bare names and phrases that are not the wake word', () => {
    expect(detectWake('quill')).toBeNull();
    expect(detectWake('quill', true)).toBeNull();
    expect(detectWake('okay quill')).toBeNull();
    expect(detectWake('tutor quill', true)).toBeNull();
  });

  it('accepts Hey as well as Hi, because the detector was trained on Hey Quill', () => {
    // The on-device model only knows "Hey Quill", and a transcriber may write
    // "Hi Quill" back as "Hey Quill". Both spellings must reach the assistant.
    expect(detectWake('hey quill')).toBe('assistant');
    expect(detectWake('Hey Quill, what is due?')).toBe('assistant');
    expect(detectWake('hey tutor', true)).toBe('tutor');
    expect(detectWake('hey tutor')).toBeNull();
  });

  it('only treats a wake phrase at the start of the utterance as a wake word', () => {
    expect(detectWake('please say hi quill to open notes')).toBeNull();
    expect(detectWake('I heard someone say hi tutor', true)).toBeNull();
    expect(detectWake('Hi 2 Quill, open my notes')).toBeNull();
    expect(detectWake('Hi, Quill, open my notes')).toBe('assistant');
    expect(detectWake('Hi, Tutor, explain osmosis', true)).toBe('tutor');
  });

  it('preserves the original question including numbers, case and punctuation', () => {
    expect(stripWake('Hi Quill, what is 2 plus 2?')).toBe('what is 2 plus 2?');
    expect(stripWake('Hi Tutor: Explain CO₂ in 3 steps.', true)).toBe('Explain CO₂ in 3 steps.');
    expect(stripWake('What is 2 plus 2?')).toBe('What is 2 plus 2?');
  });

  it('ignores ordinary conversation', () => {
    expect(detectWake('what is photosynthesis')).toBeNull();
    expect(detectWake('turn on the light')).toBeNull();
    expect(detectWake('the teacher is talking')).toBeNull();
    expect(detectWake('')).toBeNull();
  });

  it('takes the words after the exact wake phrase as the ask', () => {
    expect(stripWake('Hi Quill open my notes')).toBe('open my notes');
    expect(stripWake('Hi Tutor, explain photosynthesis', true)).toBe('explain photosynthesis');
  });

  it('keeps a command that comes in the same breath as the wake word', () => {
    expect(detectWake('Hi Quill open my notes')).toBe('assistant');
    expect(stripWake('Hi Quill open my notes')).toBe('open my notes');
    expect(detectWake('Hi Tutor explain photosynthesis', true)).toBe('tutor');
    expect(stripWake('Hi Tutor explain photosynthesis', true)).toBe('explain photosynthesis');
  });
});
