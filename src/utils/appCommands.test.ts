/**
 * Voice commands — what a spoken phrase does.
 *
 * The rule this file pins down: a spoken command must do the thing it says.
 * "Open the notes" opens the notes. "Start a study room" opens the study
 * room. "Where are my flashcards" says where they are and moves nothing.
 * Anything the app does not recognise is a question for Mia, not a
 * guess.
 */
import { describe, it, expect } from 'vitest';

import { parseCommand, findView, isAppCommand } from './appCommands';
import { NAV_GROUPS } from '../config/nav';

describe('voice commands', () => {
  it('opens a feature', () => {
    const c = parseCommand('open the notes');
    expect(c.kind).toBe('navigate');
    if (c.kind === 'navigate') {
      expect(c.view).toBe('notes');
      expect(c.say).toContain('Notes');
    }
  });

  it('opens a study room', () => {
    const c = parseCommand('start a study room');
    expect(c.kind).toBe('navigate');
    if (c.kind === 'navigate') expect(c.view).toBe('studyRoom');
  });

  it('opens the timer, the lobby, the settings and the pricing', () => {
    for (const [phrase, view] of [
      ['open the timer', 'timer'],
      ['take me to the lobby', 'lobby'],
      ['show me settings', 'settings'],
      ['open pricing', 'pricing'],
    ] as const) {
      const c = parseCommand(phrase);
      expect(c.kind).toBe('navigate');
      if (c.kind === 'navigate') expect(c.view).toBe(view);
    }
  });

  it('runs a task the Copilot can run', () => {
    const c = parseCommand('start a timer');
    expect(c.kind).toBe('action');
    if (c.kind === 'action') expect(c.action).toBe('start-timer');
  });

  it('confirms completed navigation instead of only saying opening', () => {
    const c = parseCommand('open the notes');
    expect(c.kind).toBe('navigate');
    if (c.kind === 'navigate') expect(c.say).toMatch(/^Done —/);
  });

  it('answers an app-help question with Copilot knowledge', () => {
    const c = parseCommand('how do I create a note');
    expect(c.kind).toBe('guide');
    if (c.kind === 'guide') {
      expect(c.view).toBe('notes');
      expect(c.say).toContain('Notes are your main workspace');
    }
  });

  it('says where a feature is without moving the student', () => {
    const c = parseCommand('where are my flashcards');
    expect(c.kind).toBe('locate');
    if (c.kind === 'locate') {
      expect(c.label).toBe('Flashcards');
      expect(c.group).toBe('Study');
      expect(c.say).toContain('sidebar');
    }
  });

  it('does not treat a question as a command', () => {
    const c = parseCommand('what is photosynthesis');
    expect(c.kind).toBe('ask');
  });

  it('does not open a page for a study question that mentions one', () => {
    // "photosynthesis in the notes" is a question about the topic, not a
    // request to go to the Notes page.
    const c = parseCommand('explain photosynthesis using the notes');
    expect(c.kind).toBe('ask');
  });

  it('can reach every page in the sidebar', () => {
    for (const group of NAV_GROUPS) {
      for (const item of group.items) {
        const c = parseCommand(`open the ${item.label}`);
        expect(c.kind).toBe('navigate');
        if (c.kind === 'navigate') expect(c.view).toBe(item.view);
      }
    }
  });

  it('finds a view by the words students actually use', () => {
    expect(findView('open my flashcards')).toBe('flashcards');
    expect(findView('take me to the study room')).toBe('studyRoom');
    expect(findView('show me the leaderboard')).toBe('leaderboard');
    expect(findView('open the recall notes')).toBe('recall');
    expect(findView('open the lobby')).toBe('lobby');
  });

  it('prefers the longer name', () => {
    // "study room" must not be read as "room" (lobby).
    expect(findView('start a study room')).toBe('studyRoom');
  });
});

/**
 * Mia's page is called "Mia" in the sidebar and "the tutor" in every
 * sentence a student says. "Open the tutor" has to open her — not run the
 * Copilot's "how do I ask Mia a question?" action, which only navigated and
 * left the words "open tutor" in the chat as a question.
 */
describe('opening Mia by name', () => {
  it('opens her however the student names her', () => {
    for (const phrase of ['open tutor', 'open the tutor', 'go to tutor', 'show me the tutor', 'open mia']) {
      const c = parseCommand(phrase);
      expect(c.kind, phrase).toBe('navigate');
      if (c.kind === 'navigate') expect(c.view, phrase).toBe('tutor');
    }
  });

  it('never turns the navigation into a question', () => {
    const c = parseCommand('open tutor');
    expect(c.kind).toBe('navigate');
    if (c.kind === 'navigate') expect(c.ask).toBeUndefined();
  });

  it('carries the question that came with the instruction', () => {
    const c = parseCommand('open the tutor and explain fractions');
    expect(c.kind).toBe('navigate');
    if (c.kind === 'navigate') {
      expect(c.view).toBe('tutor');
      expect(c.ask).toBe('explain fractions');
    }
  });

  it('does not invent a question out of a second page', () => {
    // "and the timer" is another place to go, not something to ask.
    const c = parseCommand('open the tutor and the timer');
    expect(c.kind).toBe('navigate');
    if (c.kind === 'navigate') expect(c.ask).toBeUndefined();
  });

  it('still runs a task when the phrase asks for one', () => {
    const c = parseCommand('start a timer');
    expect(c.kind).toBe('action');
    if (c.kind === 'action') expect(c.action).toBe('start-timer');
  });
});

/**
 * Tutor mode transcribes every sentence in the room and asks the tutor about
 * it. This is the line between "she was told to do something" and "she was
 * asked about a subject".
 */
describe('what counts as an instruction', () => {
  it('treats navigation and tasks as instructions', () => {
    expect(isAppCommand('open the notes')).toBe(true);
    expect(isAppCommand('open tutor')).toBe(true);
    expect(isAppCommand('start a timer')).toBe(true);
  });

  it('leaves study questions to the tutor', () => {
    expect(isAppCommand('what is a fraction')).toBe(false);
    expect(isAppCommand('explain photosynthesis using the notes')).toBe(false);
    expect(isAppCommand('the mitochondrion is the powerhouse of the cell')).toBe(false);
  });
});

/**
 * Tutor mode is the one instruction that changes what the assistant *is*
 * rather than where it is, so it is read before anything that could mistake
 * "tutor mode" for the tutor page.
 */
describe('turning tutor mode on and off', () => {
  it('turns it on when told to', () => {
    for (const said of ['turn on tutor mode', 'start tutor mode', 'activate tutor mode']) {
      const c = parseCommand(said);
      expect(c.kind).toBe('tutorMode');
      if (c.kind === 'tutorMode') expect(c.on).toBe(true);
    }
  });

  it('turns it off when told to', () => {
    for (const said of ['turn off tutor mode', 'stop tutor mode', 'disable tutor mode']) {
      const c = parseCommand(said);
      expect(c.kind).toBe('tutorMode');
      if (c.kind === 'tutorMode') expect(c.on).toBe(false);
    }
  });

  it('counts as an instruction, so it is never asked of the tutor', () => {
    expect(isAppCommand('turn on tutor mode')).toBe(true);
  });

  it('does not hijack a question about the mode', () => {
    // "how do I turn on tutor mode" is the copilot's own subject; answering it
    // by flipping the switch would be answering a question with an action.
    expect(parseCommand('how do I turn on tutor mode').kind).not.toBe('tutorMode');
    expect(parseCommand('where is tutor mode').kind).not.toBe('tutorMode');
  });

  it('does not confuse it with opening the page', () => {
    const c = parseCommand('open the tutor');
    expect(c.kind).toBe('navigate');
    if (c.kind === 'navigate') expect(c.view).toBe('tutor');
  });
});
