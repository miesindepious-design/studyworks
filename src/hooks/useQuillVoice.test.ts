/**
 * The wake words.
 *
 * Two phrases, two different things:
 *   - "hey Quill"   → the assistant: navigate the app, run a task, answer.
 *   - "tutor Quill" → the tutor starts listening.
 *
 * The rule that matters: the tutor's phrase must win over the assistant's,
 * because "tutor Quill" contains "quill". And anything that is not a wake
 * word is ignored — the tutor carries on working.
 */
import { describe, it, expect } from 'vitest';

import { detectWake, stripWake } from './useQuillVoice';

describe('the wake words', () => {
  it('wakes the assistant', () => {
    expect(detectWake('hey Quill')).toBe('assistant');
    expect(detectWake('Hey Quill, open my notes')).toBe('assistant');
    expect(detectWake('okay quill')).toBe('assistant');
  });

  it('wakes the tutor', () => {
    expect(detectWake('tutor Quill')).toBe('tutor');
    expect(detectWake('Tutor Quill, explain photosynthesis')).toBe('tutor');
  });

  it('gives the tutor its phrase even though it contains quill', () => {
    // "tutor Quill" contains "quill" — the tutor must win.
    expect(detectWake('tutor quill')).toBe('tutor');
    expect(detectWake('hey tutor quill')).toBe('tutor');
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
    expect(stripWake('tutor Quill, explain photosynthesis')).toBe('explain photosynthesis');
  });

  it('keeps a command that comes in the same breath as the wake word', () => {
    // "hey Quill, open my notes" is one utterance. The words after the
    // wake word are the command and must not be thrown away.
    expect(detectWake('hey Quill open my notes')).toBe('assistant');
    expect(stripWake('hey Quill open my notes')).toBe('open my notes');
    expect(stripWake('tutor Quill explain photosynthesis')).toBe('explain photosynthesis');
  });
});
