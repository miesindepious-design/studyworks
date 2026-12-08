/**
 * The wake words, as a transcriber writes them.
 *
 * The detector decides "that sounded like the phrase"; these tests are about
 * the other half — whether the words that came back are accepted. Every case
 * here was a real way for a student to say the wake word and get silence.
 */
import { describe, it, expect } from 'vitest';

import { detectWake, editDistance, matchWake, stripWake } from './wakePhrases';

describe('the spellings a transcriber produces', () => {
  it('accepts Hi, Hey and Hello', () => {
    expect(detectWake('Hi Quill')).toBe('assistant');
    expect(detectWake('Hey Quill')).toBe('assistant');
    expect(detectWake('Hello Quill')).toBe('assistant');
    expect(detectWake('hiya quill')).toBe('assistant');
  });

  it('accepts one slip in the name', () => {
    // "Hi Q" is how a name that is not a word often comes back.
    expect(detectWake('Hi Q')).toBe('assistant');
    expect(detectWake('Hi Quil')).toBe('assistant');
    expect(detectWake('Hi Quill.')).toBe('assistant');
    expect(detectWake("Hi Quill's notes")).toBe('assistant');
  });

  it('accepts the homophone for Hi', () => {
    expect(detectWake('High Quill')).toBe('assistant');
  });

  it('accepts a false start in front of the greeting', () => {
    expect(detectWake('um, hi quill')).toBe('assistant');
    expect(detectWake('so, uh, hey quill')).toBe('assistant');
    expect(detectWake('hey there, quill')).toBe('assistant');
  });

  it('keeps the tutor to its own page', () => {
    expect(detectWake('Hi Tutor', true)).toBe('tutor');
    expect(detectWake('Hi Tutor', false)).toBeNull();
    expect(detectWake('Hi Tutr', true)).toBe('tutor');
  });
});

describe('what is still not a wake word', () => {
  it('a bare name is a mention, not an address', () => {
    expect(detectWake('quill')).toBeNull();
    expect(detectWake('quill, open my notes')).toBeNull();
    expect(detectWake('okay quill')).toBeNull();
    expect(detectWake('tutor quill', true)).toBeNull();
  });

  it('talking about the phrase does not open the microphone', () => {
    expect(detectWake('please say hi quill to open notes')).toBeNull();
    expect(detectWake('I heard someone say hi tutor', true)).toBeNull();
    expect(detectWake('the quill is mightier than the sword')).toBeNull();
  });

  it('a different word after the greeting is not the name', () => {
    expect(detectWake('hi 2 quill')).toBeNull();
    expect(detectWake('high school was fun')).toBeNull();
    expect(detectWake('hi will')).toBeNull();
    expect(detectWake('hey jill')).toBeNull();
  });

  it('ordinary conversation stays out', () => {
    expect(detectWake('what is photosynthesis')).toBeNull();
    expect(detectWake('turn on the light')).toBeNull();
    expect(detectWake('')).toBeNull();
  });
});

describe('the words after the wake word', () => {
  it('cuts at the name and keeps the question as it was said', () => {
    expect(stripWake('Hi Quill, what is 2 plus 2?')).toBe('what is 2 plus 2?');
    expect(stripWake('High Quill: explain CO₂ in 3 steps.', true)).toBe('explain CO₂ in 3 steps.');
    expect(stripWake('Hi Q open my notes')).toBe('open my notes');
  });

  it('leaves an utterance with no wake word alone', () => {
    expect(stripWake('What is 2 plus 2?')).toBe('What is 2 plus 2?');
  });

  it('reports an empty rest for a bare wake word', () => {
    expect(matchWake('Hi Quill')?.rest).toBe('');
    expect(matchWake('hey there, quill')?.rest).toBe('');
  });
});

describe('edit distance', () => {
  it('counts insertions, deletions and substitutions', () => {
    expect(editDistance('quill', 'quill')).toBe(0);
    expect(editDistance('quil', 'quill')).toBe(1);
    expect(editDistance('qill', 'quill')).toBe(1);
    expect(editDistance('will', 'quill')).toBe(2);
    expect(editDistance('', 'abc')).toBe(3);
  });
});
