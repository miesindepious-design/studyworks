/**
 * Voice commands — what a spoken phrase does.
 *
 * The rule this file pins down: a spoken command must do the thing it says.
 * "Open the notes" opens the notes. "Start a study room" opens the study
 * room. "Where are my flashcards" says where they are and moves nothing.
 * Anything the app does not recognise is a question for Quill, not a
 * guess.
 */
import { describe, it, expect } from 'vitest';

import { parseCommand, findView } from './appCommands';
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
