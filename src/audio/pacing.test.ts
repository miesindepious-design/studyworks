/**
 * The pause rules are small enough to look like a detail and load-bearing
 * enough to be the difference between a person talking and a machine reading a
 * list. Two things must hold:
 *
 *   - a clause join is short and a thought ends on the full beat, because that
 *     contrast is what the ear hears as pacing rather than as a metronome;
 *   - nothing is ever longer than the beat the student approved. The voice
 *     cannot change here, and neither can the longest silence — only the short
 *     ones are new.
 */
import { describe, expect, it } from 'vitest';

import { MAX_PAUSE_S, pauseAfter } from './pacing';

describe('pauseAfter', () => {
  it('barely stops at a clause, because the sentence is still going', () => {
    expect(pauseAfter('which means the value doubles,')).toBeLessThan(MAX_PAUSE_S / 2);
    expect(pauseAfter('which means the value doubles;')).toBeLessThan(MAX_PAUSE_S / 2);
    expect(pauseAfter('there is one rule:')).toBeLessThan(MAX_PAUSE_S / 2);
  });

  it('comes to rest at the end of a thought', () => {
    // This is the beat that was already right, and it is left alone.
    expect(pauseAfter('That is the whole idea.')).toBe(MAX_PAUSE_S);
    expect(pauseAfter('Does that make sense?')).toBe(MAX_PAUSE_S);
    expect(pauseAfter('Try it and see!')).toBe(MAX_PAUSE_S);
  });

  it('holds a dash or an ellipsis between a comma and a full stop', () => {
    const held = pauseAfter('and then —');
    expect(held).toBeGreaterThan(pauseAfter('and then,'));
    expect(held).toBeLessThan(MAX_PAUSE_S);
    expect(pauseAfter('well…')).toBeLessThan(MAX_PAUSE_S);
  });

  it('does not linger on a line that is already over', () => {
    // "Right." "Yes." "So." — a person is already on to the next line.
    expect(pauseAfter('Right.')).toBeLessThan(MAX_PAUSE_S);
    expect(pauseAfter('Yes.')).toBeLessThan(pauseAfter('That is the whole idea.'));
  });

  it('keeps a short line beat well clear of a clause pause', () => {
    // Short is not the same as unfinished: "Right." still separates two
    // thoughts, and collapsing it onto a comma's breath would run them
    // together.
    expect(pauseAfter('Right.')).toBeGreaterThan(pauseAfter('and then,'));
  });

  it('reads a heading or a bare fragment as unfinished', () => {
    expect(pauseAfter('Photosynthesis')).toBeLessThan(MAX_PAUSE_S);
    expect(pauseAfter('Step 2')).toBeLessThan(MAX_PAUSE_S);
  });

  it('is not fooled by a closing quote or bracket', () => {
    // The mark that matters is inside the closer, not the closer itself.
    expect(pauseAfter('"Really?"')).toBe(MAX_PAUSE_S);
    expect(pauseAfter('(and that is the whole rule.)')).toBe(MAX_PAUSE_S);
    expect(pauseAfter('"and then,"')).toBeLessThan(MAX_PAUSE_S / 2);
  });

  it('never returns a silence longer than the one that already sounded right', () => {
    const lines = [
      'One.',
      'and then,',
      'a list;',
      'the rule:',
      'wait —',
      'well…',
      'Really?',
      'Look!',
      'Photosynthesis',
      '',
      '   ',
      'no punctuation at all',
    ];
    for (const line of lines) {
      expect(pauseAfter(line)).toBeLessThanOrEqual(MAX_PAUSE_S);
      expect(pauseAfter(line)).toBeGreaterThanOrEqual(0);
    }
  });
});
