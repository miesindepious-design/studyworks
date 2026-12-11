/**
 * The reader sees a name; the voice must not hear the alphabet.
 *
 * "Mia" is three letters that are also initials, and a model asked to say the
 * word on its own will sometimes spell it out — "em, eye, ay". "Mya" cannot be
 * read that way. The rule is narrow on purpose: this is a pronunciation fix for
 * one word, not a rewriting pass over the answer.
 */
import { describe, expect, it } from 'vitest';

import { forSpeech } from './pronounce';

describe('forSpeech', () => {
  it('respells her name so it is not read as initials', () => {
    expect(forSpeech('Mia here.')).toBe('Mya here.');
    expect(forSpeech('Hi Sam. Mia here. How can I help you?')).toBe(
      'Hi Sam. Mya here. How can I help you?',
    );
  });

  it('handles the possessive', () => {
    expect(forSpeech("Mia's explanation")).toBe("Mya's explanation");
  });

  it('leaves words that merely contain the letters alone', () => {
    // "Miami" and "Maria" both contain the letters and neither is her name.
    expect(forSpeech('Miami is in Florida.')).toBe('Miami is in Florida.');
    expect(forSpeech('Maria asked a good question.')).toBe('Maria asked a good question.');
    expect(forSpeech('the miasma of an exam week')).toBe('the miasma of an exam week');
  });

  it('changes nothing when the name is absent', () => {
    const text = 'A fraction is a part of a whole, and the bottom number is how many parts.';
    expect(forSpeech(text)).toBe(text);
  });

  it('is idempotent, so a second pass cannot double-apply', () => {
    expect(forSpeech(forSpeech('Mia here.'))).toBe('Mya here.');
  });
});
