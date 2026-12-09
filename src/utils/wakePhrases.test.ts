/**
 * Saying her name has to work, and it has to stop working when the student is
 * talking about somebody called Mia rather than to her.
 *
 * Both halves matter. A matcher that misses real addresses makes the feature
 * look broken; a matcher that fires on any mention turns the app into
 * something that interrupts.
 */
import { describe, expect, it } from 'vitest';
import { detectWake, matchWake, stripWake } from './wakePhrases';

describe('hearing her name', () => {
  it('accepts the greetings people actually use', () => {
    for (const said of ['hi mia', 'hey mia', 'hello mia', 'hiya mia', 'yo mia']) {
      expect(detectWake(said), said).toBe(true);
    }
  });

  it('accepts the homophone a transcriber reaches for', () => {
    expect(detectWake('high mia')).toBe(true);
  });

  it('accepts the phonetic spellings of a three-letter name', () => {
    for (const said of ['hey mya', 'hey miya', 'hey mía', 'hey miah']) {
      expect(detectWake(said), said).toBe(true);
    }
  });

  it('steps over the sounds a transcriber puts in front of a sentence', () => {
    expect(detectWake('um, hey mia')).toBe(true);
    expect(detectWake('so, uh, hi mia')).toBe(true);
    expect(detectWake('hey there, mia')).toBe(true);
  });

  it('does not need a greeting when tutor mode is on', () => {
    expect(detectWake('mia', true)).toBe(true);
    expect(detectWake('mia, what is a fraction', true)).toBe(true);
    expect(detectWake('Mia?', true)).toBe(true);
  });

  it('keeps the request, with its own spelling', () => {
    expect(matchWake('hey mia, open my notes')?.rest).toBe('open my notes');
    expect(matchWake('Mia, what is 2 + 2?', true)?.rest).toBe('what is 2 + 2?');
    expect(matchWake('hey mia')?.rest).toBe('');
  });

  it('marks a bare name so the caller can tell the two apart', () => {
    expect(matchWake('hey mia')?.bare).toBe(false);
    expect(matchWake('mia, help', true)?.bare).toBe(true);
  });
});

describe('not hearing her name', () => {
  it('needs a greeting when tutor mode is off', () => {
    // The name on its own is a mention, not an address. Otherwise every
    // conversation about a person called Mia would wake the app.
    expect(detectWake('mia')).toBe(false);
    expect(detectWake('mia, open my notes')).toBe(false);
    expect(detectWake('okay mia')).toBe(false);
  });

  it('rejects the one-edit neighbours of a three-letter name', () => {
    // This is why there is a spelling list instead of edit-distance: "my",
    // "via" and "min" are all one edit from "mia", and "hi my name is Sam"
    // must not wake her.
    for (const said of ['hi my name is sam', 'hey min', 'hi via', 'hey mid', 'hi mix']) {
      expect(detectWake(said), said).toBe(false);
    }
  });

  it('rejects the name in the middle of a sentence', () => {
    expect(detectWake('please say hey mia to open notes')).toBe(false);
    expect(detectWake('I asked her to say hi mia')).toBe(false);
  });

  it('rejects the name used as a noun', () => {
    expect(detectWake('the mia is on the table')).toBe(false);
    expect(detectWake('a mia is not a thing')).toBe(false);
  });

  it('rejects a possessive used on its own, even in tutor mode', () => {
    expect(detectWake("mia's coat is on the table", true)).toBe(false);
    // With a greeting it is still an address — "hey, Mia's here".
    expect(detectWake("hey mia's here")).toBe(true);
  });

  it('rejects the student talking about her to somebody else', () => {
    // Reporting verbs are the one place a bare name is clearly third person.
    expect(detectWake('mia said she would call', true)).toBe(false);
    expect(detectWake('mia told me to wait', true)).toBe(false);
    expect(detectWake('mia says it is fine', true)).toBe(false);
    // But a request after the name is still a request.
    expect(detectWake('mia can you help me', true)).toBe(true);
  });

  it('rejects a number where the name should be', () => {
    expect(detectWake('hi 2 mia')).toBe(false);
  });

  it('rejects an empty transcript', () => {
    expect(detectWake('')).toBe(false);
    expect(detectWake('   ')).toBe(false);
  });
});

describe('stripping her name', () => {
  it('returns the words after it', () => {
    expect(stripWake('hey mia, explain this')).toBe('explain this');
  });

  it('returns the utterance untouched when she was not addressed', () => {
    expect(stripWake('explain this')).toBe('explain this');
  });
});
