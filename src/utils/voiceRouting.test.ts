/**
 * Where a spoken turn is allowed to land.
 *
 * Reported from use, twice, in opposite directions. First: asking Mia anything
 * navigated to the tutor page, which moved the page out from under the student.
 * That was fixed by answering in place. Then the rule changed again: the
 * copilot is the app's guide and must not answer study questions at all — so a
 * question is *handed over* to the tutor, which is the page built for it.
 *
 * What must survive both rewrites is the structural guarantee: a question can
 * never become a navigation that forgets the question.
 */
import { describe, expect, it } from 'vitest';

import { planVoiceTurn, recordsInTutorThread } from './voiceRouting';

describe('the copilot hands study questions to the tutor', () => {
  it('hands a question over rather than answering it', () => {
    const turn = planVoiceTurn('what is a fraction');
    expect(turn).toEqual({ kind: 'handoff', question: 'what is a fraction' });
  });

  it('never answers a question while tutor mode is off', () => {
    for (const said of [
      'what is a fraction',
      'explain photosynthesis',
      'can you help me with my history essay',
      'why is the sky blue',
    ]) {
      expect(planVoiceTurn(said)?.kind).toBe('handoff');
    }
  });

  it('always carries the question with it', () => {
    // The failure this prevents: opening the tutor and leaving nothing in it,
    // so the student has been moved for no reason.
    for (const said of ['what is a fraction', 'explain photosynthesis']) {
      const turn = planVoiceTurn(said);
      if (turn?.kind !== 'handoff') throw new Error(`expected a handoff for ${said}`);
      expect(turn.question).toBe(said);
    }
  });

  it('answers on the page when tutor mode is on', () => {
    // In tutor mode the student is talking to the tutor, not to the copilot,
    // so the answer is spoken rather than handed anywhere.
    expect(planVoiceTurn('what is a fraction', { tutorMode: true }))
      .toEqual({ kind: 'answer', question: 'what is a fraction' });
  });

  it('still goes where it is told', () => {
    expect(planVoiceTurn('open the notes')).toMatchObject({ kind: 'navigate', view: 'notes' });
  });

  it('carries the question along when told to open the tutor and ask', () => {
    // "open the tutor and explain fractions" is an instruction — the student
    // asked to be taken there — so it stays a navigation, with the question.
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

describe('tutor mode is a mode, not a page', () => {
  it('turns the interactive tutor on when told to', () => {
    expect(planVoiceTurn('turn on tutor mode')).toMatchObject({ kind: 'tutorMode', on: true });
    expect(planVoiceTurn('start tutor mode')).toMatchObject({ kind: 'tutorMode', on: true });
  });

  it('turns it off again', () => {
    expect(planVoiceTurn('turn off tutor mode')).toMatchObject({ kind: 'tutorMode', on: false });
    expect(planVoiceTurn('stop tutor mode')).toMatchObject({ kind: 'tutorMode', on: false });
  });

  it('is not confused with opening the tutor page', () => {
    expect(planVoiceTurn('open the tutor')).toMatchObject({ kind: 'navigate', view: 'tutor' });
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
