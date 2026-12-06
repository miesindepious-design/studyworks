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

  it('ignores bare names and the old wake phrases', () => {
    expect(detectWake('quill')).toBeNull();
    expect(detectWake('quill', true)).toBeNull();
    expect(detectWake('hey quill')).toBeNull();
    expect(detectWake('okay quill')).toBeNull();
    expect(detectWake('tutor quill', true)).toBeNull();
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
