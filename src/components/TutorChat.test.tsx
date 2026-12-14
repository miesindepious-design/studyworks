/**
 * Mia's agent workspace: a quiet welcome, a plus-button composer and
 * document chips. These tests drive the real component, not a static mockup.
 *
 * The transcript rules are here too, because they are the point of the page:
 * what the student said is written down, what she answered is written down,
 * and the conversation survives leaving the page.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import TutorChat from './TutorChat';
import { serverTutor, type TutorResponse } from '../api/ai';
import { speakText } from '../utils/speak';
import { extractTextFromFile } from '../utils/extractText';

vi.mock('../api/ai', () => ({
  serverTutor: vi.fn().mockResolvedValue({ response: '## Osmosis\n\nOsmosis is **water moving** across a membrane.', sources: [] }),
}));
vi.mock('../utils/speak', () => ({ speakText: vi.fn() }));
vi.mock('../utils/extractText', () => ({
  extractTextFromFile: vi.fn().mockResolvedValue({
    text: 'Photosynthesis turns light into chemical energy.',
    pageCount: 1,
    truncated: false,
    kind: 'text',
  }),
}));

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

async function flush() {
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
}

async function mount(extra: Record<string, any> = {}) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);
  const addToast = vi.fn();
  const addDocuments = vi.fn();
  const onAnswerShown = vi.fn();
  await act(async () => {
    root.render(createElement(TutorChat, {
      tier: 'pro',
      aiUnlocked: true,
      addToast,
      addDocuments,
      setCurrentView: vi.fn(),
      onAnswerShown,
      ...extra,
    }));
  });
  await flush();
  return { container, root, addToast, addDocuments, onAnswerShown };
}

function button(container: HTMLElement, label: string) {
  return Array.from(container.querySelectorAll('button')).find(b =>
    (b.textContent || '').includes(label)
    || (b.getAttribute('aria-label') || '').includes(label)
    || (b.getAttribute('title') || '').includes(label));
}

async function click(container: HTMLElement, label: string) {
  const target = button(container, label);
  if (!target) throw new Error(`No button labelled ${label}`);
  await act(async () => { target.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
  await flush();
}

/** Type a question and send it. */
async function ask(container: HTMLElement, text: string) {
  const textarea = container.querySelector('.sw-chat-input') as HTMLTextAreaElement;
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
  await act(async () => {
    setter.call(textarea, text);
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await click(container, 'Send message');
}

beforeEach(() => {
  document.body.innerHTML = '';
  // The conversation is persisted, so one test's thread would otherwise be
  // restored by the next mount and the history list would never be empty.
  localStorage.clear();
  vi.clearAllMocks();
});

describe("Mia's agent workspace", () => {
  it('opens on a clean welcome with a plus button instead of an upload panel', async () => {
    const { container, root } = await mount();
    expect(container.textContent).toContain('What are we learning today?');
    expect(container.querySelector('.sw-chat.is-welcome')).toBeTruthy();
    expect(button(container, 'Attach documents')).toBeTruthy();
    expect(container.querySelector('.sw-tutor-drop')).toBeNull();
    expect(container.querySelector('.sw-chat-file-input')).toBeTruthy();
    await act(async () => root.unmount());
  });

  it('opens the document picker from the plus button', async () => {
    const { container, root } = await mount();
    const picker = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => {});
    await click(container, 'Attach documents');
    expect(picker).toHaveBeenCalledTimes(1);
    picker.mockRestore();
    await act(async () => root.unmount());
  });

  it('turns an uploaded document into a removable chip', async () => {
    const { container, root, addDocuments } = await mount();
    const input = container.querySelector('.sw-chat-file-input') as HTMLInputElement;
    const file = new File(['photosynthesis'], 'biology.txt', { type: 'text/plain' });
    Object.defineProperty(input, 'files', { configurable: true, value: [file] });
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
    await flush();

    expect(extractTextFromFile).toHaveBeenCalledWith(file);
    expect(container.textContent).toContain('biology.txt');
    expect(container.querySelector('.sw-chat-attachment.ready')).toBeTruthy();
    expect(addDocuments).toHaveBeenCalledTimes(1);

    await click(container, 'Remove biology.txt');
    expect(container.querySelector('.sw-chat-attachment')).toBeNull();
    await act(async () => root.unmount());
  });

  it('ignores an answer that arrives after Stop', async () => {
    let finish!: (value: TutorResponse) => void;
    vi.mocked(serverTutor).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const { container, root } = await mount();
    await ask(container, 'Explain osmosis');
    await click(container, 'Stop');
    finish({ response: 'This answer should be ignored', sources: [], topic: 'Explain osmosis', mode: 'chat', educationLevel: null });
    await flush();
    expect(container.textContent).not.toContain('This answer should be ignored');
    await act(async () => root.unmount());
  });

  it('does not let an old request write into a new conversation', async () => {
    let finish!: (value: TutorResponse) => void;
    vi.mocked(serverTutor).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const { container, root } = await mount();
    await ask(container, 'Explain osmosis');
    await click(container, 'Stop');
    await click(container, 'New chat');
    finish({ response: 'This answer belongs to the old conversation', sources: [], topic: 'Explain osmosis', mode: 'chat', educationLevel: null });
    await flush();
    expect(container.querySelector('.sw-chat-welcome')).toBeTruthy();
    expect(container.textContent).not.toContain('This answer belongs to the old conversation');
    await act(async () => root.unmount());
  });

  it('accepts a same-breath voice question while interrupting the previous reply', async () => {
    let finishOld!: (value: TutorResponse) => void;
    let finishNew!: (value: TutorResponse) => void;
    vi.mocked(serverTutor)
      .mockImplementationOnce(() => new Promise(resolve => { finishOld = resolve; }))
      .mockImplementationOnce(() => new Promise(resolve => { finishNew = resolve; }));
    const { container, root, addToast, addDocuments } = await mount();
    await ask(container, 'Old question');
    await act(async () => {
      root.render(createElement(TutorChat, {
        tier: 'pro',
        aiUnlocked: true,
        addToast,
        addDocuments,
        setCurrentView: vi.fn(),
        pendingQuestion: 'What is 2 plus 2?',
        askNonce: 1,
        onPendingQuestionConsumed: vi.fn(),
        interruptSignal: 1,
      }));
    });
    await flush();
    expect(serverTutor).toHaveBeenCalledWith(expect.objectContaining({ topic: 'What is 2 plus 2?' }));
    finishNew({ response: 'The answer is 4.', sources: [], topic: 'What is 2 plus 2?', mode: 'chat', educationLevel: null });
    await flush();
    expect(container.textContent).toContain('The answer is 4.');
    finishOld({ response: 'The old answer must not appear.', sources: [], topic: 'Old question', mode: 'chat', educationLevel: null });
    await flush();
    expect(container.textContent).not.toContain('The old answer must not appear.');
    await act(async () => root.unmount());
  });

  it('moves the same composer to the dock when a conversation starts', async () => {
    const { container, root } = await mount();
    await ask(container, 'Explain osmosis');

    expect(serverTutor).toHaveBeenCalledWith(expect.objectContaining({ topic: 'Explain osmosis', mode: 'chat' }));
    expect(container.textContent).toContain('Osmosis is water moving across a membrane.');
    expect(container.textContent).not.toContain('## Osmosis');
    expect(container.querySelector('.sw-chat-rich h3')?.textContent).toBe('Osmosis');
    expect(container.querySelector('.sw-chat-rich strong')?.textContent).toBe('water moving');
    expect(container.querySelector('.sw-chat.has-messages')).toBeTruthy();
    expect(container.querySelector('.sw-chat-dock .sw-chat-input')).toBeTruthy();
    expect(container.querySelector('.sw-chat-welcome')).toBeNull();
    await act(async () => root.unmount());
  });
});

describe('the tutor writes the conversation down', () => {
  it('writes what the student said and what she answered', async () => {
    const { container, root } = await mount();
    await ask(container, 'Explain osmosis');

    const you = container.querySelector('.sw-chat-msg.you')?.textContent;
    const mia = container.querySelector('.sw-chat-msg.mia')?.textContent;
    expect(you).toContain('Explain osmosis');
    expect(mia).toContain('Osmosis is water moving across a membrane.');
    await act(async () => root.unmount());
  });

  it('stays silent with tutor mode off — the page is written, not read', async () => {
    // This is the copilot handover case: the answer must not be read out.
    const { container, root, onAnswerShown } = await mount();
    await ask(container, 'Explain osmosis');

    expect(speakText).not.toHaveBeenCalled();
    expect(onAnswerShown).toHaveBeenCalledWith(expect.objectContaining({ question: 'Explain osmosis' }));
    await act(async () => root.unmount());
  });

  it('speaks the answer in tutor mode', async () => {
    const { container, root } = await mount({ tutorMode: true });
    await ask(container, 'Explain osmosis');

    expect(speakText).toHaveBeenCalledWith('## Osmosis\n\nOsmosis is **water moving** across a membrane.');
    await act(async () => root.unmount());
  });

  it('keeps the conversation when the page is left and opened again', async () => {
    const first = await mount();
    await ask(first.container, 'Explain osmosis');
    await act(async () => first.root.unmount());

    const second = await mount();
    expect(second.container.textContent).toContain('Explain osmosis');
    expect(second.container.textContent).toContain('Osmosis is water moving across a membrane.');
    await act(async () => second.root.unmount());
  });
});

describe('past conversations', () => {
  it('says there is nothing yet on a fresh install', async () => {
    const { container, root } = await mount();
    await click(container, 'History');
    expect(container.querySelector('.sw-chat-history-empty')).toBeTruthy();
    await act(async () => root.unmount());
  });

  it('lists an earlier conversation and reopens it', async () => {
    const first = await mount();
    await ask(first.container, 'Explain osmosis');
    await act(async () => first.root.unmount());

    // A new chat, then the history offers the old one back.
    const second = await mount();
    await click(second.container, 'New chat');
    expect(second.container.querySelector('.sw-chat-welcome')).toBeTruthy();

    await click(second.container, 'History');
    const item = second.container.querySelector('.sw-chat-history-name');
    expect(item?.textContent).toBe('Explain osmosis');

    const open = second.container.querySelector('.sw-chat-history-open') as HTMLButtonElement;
    await act(async () => { open.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await flush();
    expect(second.container.textContent).toContain('Osmosis is water moving across a membrane.');
    await act(async () => second.root.unmount());
  });

  it('forgets a conversation when it is deleted', async () => {
    const first = await mount();
    await ask(first.container, 'Explain osmosis');
    await act(async () => first.root.unmount());

    const second = await mount();
    await click(second.container, 'History');
    await click(second.container, 'Delete Explain osmosis');
    expect(second.container.querySelector('.sw-chat-history-empty')).toBeTruthy();
    await act(async () => second.root.unmount());

    const third = await mount();
    expect(third.container.querySelector('.sw-chat-welcome')).toBeTruthy();
    await act(async () => third.root.unmount());
  });
});
