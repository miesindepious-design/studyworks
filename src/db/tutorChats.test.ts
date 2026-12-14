/**
 * The conversation store. Small, but it is the only thing standing between a
 * student and losing the answer they asked for last night.
 *
 * The rules worth pinning are all about failure: a corrupt value must read as
 * "no history" rather than throwing on launch, and the store must not grow
 * until it takes the rest of the app's preferences down with it.
 */
import { beforeEach, describe, expect, it } from 'vitest';

import {
  clearThreads, deleteThread, loadThreads, newThreadId, saveThread, threadTitle,
  type ChatThread,
} from './tutorChats';

const KEY = 'studyworks:tutorChats';

function thread(id: string, question: string, updatedAt = Date.now()): ChatThread {
  return {
    id,
    title: question,
    messages: [
      { id: `${id}u`, role: 'you', text: question },
      { id: `${id}m`, role: 'mia', text: 'An answer.' },
    ],
    createdAt: updatedAt,
    updatedAt,
  };
}

beforeEach(() => localStorage.clear());

describe('tutor conversation store', () => {
  it('saves a conversation and reads it back', () => {
    saveThread(thread('a', 'What is a fraction?'));

    const threads = loadThreads();
    expect(threads).toHaveLength(1);
    expect(threads[0].messages[0].text).toBe('What is a fraction?');
    expect(threads[0].messages[1].text).toBe('An answer.');
  });

  it('keeps the newest conversation first', () => {
    saveThread(thread('old', 'Old question', Date.now() - 60_000));
    saveThread(thread('new', 'New question'));

    expect(loadThreads().map(t => t.id)).toEqual(['new', 'old']);
  });

  it('updates a conversation in place rather than duplicating it', () => {
    const first = thread('a', 'What is a fraction?');
    saveThread(first);

    saveThread({
      ...first,
      messages: [...first.messages, { id: 'a2u', role: 'you', text: 'And a decimal?' }],
    });

    const threads = loadThreads();
    expect(threads).toHaveLength(1);
    expect(threads[0].messages).toHaveLength(3);
  });

  it('deletes one conversation and leaves the others', () => {
    saveThread(thread('a', 'First'));
    saveThread(thread('b', 'Second'));

    deleteThread('a');

    expect(loadThreads().map(t => t.id)).toEqual(['b']);
  });

  it('reads a corrupt store as empty instead of throwing', () => {
    localStorage.setItem(KEY, 'not json');
    expect(loadThreads()).toEqual([]);

    localStorage.setItem(KEY, JSON.stringify({ nope: true }));
    expect(loadThreads()).toEqual([]);
  });

  it('drops a conversation that has no messages', () => {
    // A new chat that was never used is not history; keeping it would fill the
    // list with empty rows.
    saveThread({ ...thread('a', 'x'), messages: [] });
    expect(loadThreads()).toEqual([]);
  });

  it('keeps only the newest forty conversations', () => {
    for (let i = 0; i < 45; i += 1) {
      saveThread(thread(`t${i}`, `Question ${i}`, Date.now() - (45 - i) * 1_000));
    }
    const threads = loadThreads();
    expect(threads).toHaveLength(40);
    // The newest survived, the oldest did not.
    expect(threads[0].id).toBe('t44');
    expect(threads.some(t => t.id === 't0')).toBe(false);
  });

  it('keeps the newest messages when a conversation gets very long', () => {
    const messages = Array.from({ length: 450 }, (_, i) => ({
      id: `m${i}`,
      role: (i % 2 === 0 ? 'you' : 'mia') as 'you' | 'mia',
      text: `Message ${i}`,
    }));
    saveThread({ id: 'long', title: 'Long', messages, createdAt: 1, updatedAt: 1 });

    const saved = loadThreads()[0].messages;
    expect(saved).toHaveLength(400);
    expect(saved[0].text).toBe('Message 50');
    expect(saved[saved.length - 1].text).toBe('Message 449');
  });

  it('clears everything on request', () => {
    saveThread(thread('a', 'First'));
    clearThreads();
    expect(loadThreads()).toEqual([]);
  });

  it('mints ids that do not collide within a tick', () => {
    const ids = new Set(Array.from({ length: 200 }, () => newThreadId()));
    expect(ids.size).toBe(200);
  });
});

describe('threadTitle', () => {
  it('names the conversation after the first thing the student asked', () => {
    expect(threadTitle([
      { id: '1', role: 'mia', text: 'Hello.' },
      { id: '2', role: 'you', text: 'Explain osmosis' },
    ])).toBe('Explain osmosis');
  });

  it('strips markdown so the list does not read like a bug', () => {
    expect(threadTitle([
      { id: '1', role: 'you', text: '## Osmosis\n\n**Explain** it' },
    ])).toBe('Osmosis Explain it');
  });

  it('shortens a long question', () => {
    const long = 'Explain '.repeat(20);
    const title = threadTitle([{ id: '1', role: 'you', text: long }]);
    expect(title.length).toBeLessThanOrEqual(60);
    expect(title.endsWith('…')).toBe(true);
  });

  it('has a neutral name when there is nothing to name it after', () => {
    expect(threadTitle([])).toBe('New conversation');
  });
});
