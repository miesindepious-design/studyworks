/**
 * The two routing rules the copilot got wrong.
 *
 * Reported from use, not from a test: "whenever I call Mia it takes me to the
 * Mia page and everything I said is being recorded at the tutor page." Both
 * halves were silent failures — nothing threw, the page simply went somewhere
 * the student did not ask it to go.
 */
import { describe, expect, it } from 'vitest';

import { planVoiceTurn, recordsInTutorThread } from './voiceRouting';

describe('a spoken question is answered in place', () => {
  it('answers a study question without moving the page', () => {
    const turn = planVoiceTurn('what is a fraction');
    // The old behaviour put the question in the tutor and navigated there,
    // because that was the only place an answer could be shown.
    expect(turn).toEqual({ kind: 'answer', question: 'what is a fraction' });
  });

  it('never turns a question into a navigation', () => {
    // The structural version of the rule: whatever the phrasing, a question
    // has no route to the tutor page.
    for (const said of [
      'what is a fraction',
      'explain photosynthesis',
      'can you help me with my history essay',
      'why is the sky blue',
    ]) {
      expect(planVoiceTurn(said)?.kind).toBe('answer');
    }
  });

  it('still goes where it is told', () => {
    expect(planVoiceTurn('open the notes')).toMatchObject({ kind: 'navigate', view: 'notes' });
  });

  it('carries the question along when told to open the tutor and ask', () => {
    // "open the tutor and explain fractions" is one instruction, and it is an
    // instruction — the student asked to be taken there.
    expect(planVoiceTurn('open the tutor and explain fractions')).toMatchObject({
      kind: 'navigate',
      view: 'tutor',
      ask: 'explain fractions',
    });
  });

  it('answers "where is it" without moving anyone', () => {
    expect(planVoiceTurn('where are my flashcards')?.kind).toBe('say');
  });
});

describe('the tutor thread only records what was said to it', () => {
  it('writes nothing when the tutor page is not open', () => {
    // Tutor mode can be on while the student is reading their notes; a
    // sentence said there is not part of a conversation they opened.
    expect(recordsInTutorThread({ view: 'dashboard', tutorMode: true })).toBe(false);
    expect(recordsInTutorThread({ view: 'notes', tutorMode: true })).toBe(false);
  });

  it('writes nothing on the tutor page without tutor mode', () => {
    // Typing into someone's thread because they happened to be looking at it
    // is the behaviour this rule exists to prevent.
    expect(recordsInTutorThread({ view: 'tutor', tutorMode: false })).toBe(false);
  });

  it('records when the page is open and tutor mode is on', () => {
    expect(recordsInTutorThread({ view: 'tutor', tutorMode: true })).toBe(true);
  });
});
