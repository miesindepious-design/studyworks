/**
 * Notes — deleting a note.
 *
 * Deleting a note is only a feature if the student can actually find the
 * button. The note card carries a strip of actions that scrolls sideways
 * when there are more of them than fit, and the delete button used to be the
 * last one in that strip — pushed off the right edge, with the scrollbar
 * hidden so there was no hint that anything was still out there.
 *
 * These tests pin down the promise that matters: the delete control is
 * always reachable, it says what it does, and it removes the note.
 *
 * There is no testing-library in this project, so the component is driven
 * directly through `react-dom/client` and React 19's `act`.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createElement } from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import NotesView from './NotesView';
import type { Flashcard, Note } from '../types';

const { notesApiMock } = vi.hoisted(() => ({
  notesApiMock: {
    deleteNote:      vi.fn().mockResolvedValue(undefined),
    bulkDeleteNotes: vi.fn().mockResolvedValue(undefined),
  },
}));

vi.mock('../api/ai', () => ({
  fetchAISettings: vi.fn().mockResolvedValue(null),
  saveAISettings: vi.fn().mockResolvedValue({}),
  testAIKey: vi.fn().mockResolvedValue({ ok: false }),
  serverSummary: vi.fn().mockResolvedValue(''),
  serverFlashcards: vi.fn().mockResolvedValue([]),
  serverPracticeQuestions: vi.fn().mockResolvedValue([]),
  serverQA: vi.fn().mockResolvedValue(''),
  serverRerank: vi.fn().mockResolvedValue([]),
  serverInsights: vi.fn().mockResolvedValue({ insights: [] }),
  serverTutor: vi.fn().mockResolvedValue({ answer: '', keyPoints: [] }),
  serverAnalyzeDocuments: vi.fn().mockResolvedValue({}),
  fetchStudentProfile: vi.fn().mockResolvedValue(null),
  saveStudentProfile: vi.fn().mockResolvedValue(null),
  saveFullStudentProfile: vi.fn().mockResolvedValue(null),
}));

vi.mock('../api/attachments', () => ({
  uploadFile: vi.fn(),
  deleteRemoteAttachment: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../api/notes', () => notesApiMock);

vi.mock('../api/phase2', () => ({
  unfurlUrl: vi.fn(),
}));

vi.mock('../game/ProgressionContext', () => ({
  useProgression: () => ({ award: vi.fn(), syncStats: vi.fn() }),
}));

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const NOTE: Note = {
  id: 'n1',
  title: 'Working memory & recall',
  content: 'Some study notes.',
  tags: ['exam'],
  type: 'note',
  createdAt: new Date('2026-01-01'),
  updatedAt: new Date('2026-01-01'),
  highlights: [],
};

const addToast = vi.fn();

async function flush() {
  await act(async () => {
    await new Promise(resolve => setTimeout(resolve, 0));
  });
}

async function mount() {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);

  let flashcards: Flashcard[] = [];
  const setFlashcards = (next: Flashcard[]) => { flashcards = next; };

  const notes = [NOTE];
  const setNotes = (next: Note[]) => { notes.splice(0, notes.length, ...next); };

  await act(async () => {
    root.render(createElement(NotesView, {
      notes,
      setNotes,
      flashcards,
      setFlashcards,
      tier: 'pro',
      setCurrentView: vi.fn(),
      addToast,
      totalItems: 1,
      incrementAiSummaries: vi.fn(),
      aiSummariesThisMonth: 0,
      folders: [{ id: 'default', name: 'All Items', createdAt: new Date('2026-01-01') }],
      setFolders: vi.fn(),
      practiceQuestions: [],
      setPracticeQuestions: vi.fn(),
      incrementQaQueries: vi.fn(),
      qaQueriesThisMonth: 0,
      savedSearches: [],
      setSavedSearches: vi.fn(),
      ai: {
        isReady: false,
        reloadConfig: vi.fn(),
        config: { provider: 'gemini', model: '', enabled: false, apiKey: '' },
        source: 'none',
        serverManaged: false,
        hasOwnKey: false,
        generateSummary: vi.fn(),
        generateFlashcards: vi.fn(),
        generatePracticeQuestions: vi.fn(),
        smartQA: vi.fn(),
        semanticSearch: vi.fn(),
        generateWeeklyInsights: vi.fn(),
        runCustomPrompt: vi.fn(),
        analyzeDocuments: vi.fn(),
      },
      loadStarterPack: vi.fn(),
      documents: [],
      setDocuments: vi.fn(),
    }));
  });
  await flush();

  return { container, root, getNotes: () => notes };
}

/** The delete control for a note, found by its accessible name. */
function deleteControl(container: HTMLElement): HTMLButtonElement {
  const match = Array.from(container.querySelectorAll('button'))
    .find(b => b.getAttribute('aria-label') === 'Delete note');
  if (!match) throw new Error('No button labelled "Delete note"');
  return match as HTMLButtonElement;
}

describe('Notes — deleting a note', () => {
  beforeEach(() => {
    notesApiMock.deleteNote.mockClear();
    notesApiMock.bulkDeleteNotes.mockClear();
    addToast.mockClear();
  });

  it('offers a delete control that says what it does', async () => {
    const { container, root } = await mount();

    // An icon on its own does not tell a screen reader what the button is.
    expect(deleteControl(container)).toBeTruthy();
    expect(deleteControl(container).getAttribute('title')).toBe('Delete note');

    await act(async () => root.unmount());
  });

  it('keeps the delete control out of the sideways-scrolling action strip', async () => {
    const { container, root } = await mount();

    // The strip scrolls sideways and hides its scrollbar, so anything left
    // inside it can sit off the right edge of the card with no hint that it
    // is there. The delete control has to live outside it.
    const strip = container.querySelector('.note-card-actions');
    expect(strip).toBeTruthy();
    expect(strip!.contains(deleteControl(container))).toBe(false);

    await act(async () => root.unmount());
  });

  it('puts the confirmation at the top level, where no ancestor can hide it', async () => {
    const { container, root } = await mount();

    await act(async () => { deleteControl(container).click(); });
    await flush();

    // The page wrapper animates in, and an animation that ends on a
    // transform leaves that transform behind. A transformed ancestor traps
    // `position: fixed`, so a confirmation left inside it is placed against
    // the whole page rather than the screen — on a long page it lands
    // thousands of pixels below the fold and the student sees nothing but
    // a blurred page. The confirmation has to escape to the top level.
    expect(container.querySelector('.modal-backdrop')).toBeNull();
    expect(document.body.querySelector('.modal-backdrop')).toBeTruthy();

    await act(async () => root.unmount());
  });

  it('deletes the note once the student confirms', async () => {
    const { container, root, getNotes } = await mount();

    await act(async () => { deleteControl(container).click(); });
    await flush();

    // The first click asks; the note is still there.
    expect(notesApiMock.deleteNote).not.toHaveBeenCalled();
    expect(getNotes()).toHaveLength(1);

    // The confirmation panel's last button is the one that means yes.
    const panel = document.body.querySelector('.modal-panel');
    const buttons = panel?.querySelectorAll('.modal-footer button');
    const confirm = buttons?.[buttons.length - 1] as HTMLButtonElement | undefined;
    expect(confirm).toBeTruthy();

    await act(async () => { confirm!.click(); });
    await flush();

    expect(notesApiMock.deleteNote).toHaveBeenCalledWith('n1');
    expect(getNotes()).toHaveLength(0);
    expect(addToast).toHaveBeenCalledWith('Note deleted.', 'success');

    await act(async () => root.unmount());
  });

  it('keeps the note when the student cancels', async () => {
    const { container, root, getNotes } = await mount();

    await act(async () => { deleteControl(container).click(); });
    await flush();

    const panel = document.body.querySelector('.modal-panel');
    const cancel = panel?.querySelector('.modal-footer button') as HTMLButtonElement | undefined;
    expect(cancel).toBeTruthy();

    await act(async () => { cancel!.click(); });
    await flush();

    expect(notesApiMock.deleteNote).not.toHaveBeenCalled();
    expect(getNotes()).toHaveLength(1);

    await act(async () => root.unmount());
  });
});
