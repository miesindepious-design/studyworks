/**
 * Quill's agent workspace: a quiet welcome, a plus-button composer and
 * document chips. These tests drive the real component, not a static mockup.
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

async function mount() {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);
  const addToast = vi.fn();
  const addDocuments = vi.fn();
  await act(async () => {
    root.render(createElement(TutorChat, {
      tier: 'pro',
      aiUnlocked: true,
      addToast,
      addDocuments,
      setCurrentView: vi.fn(),
    }));
  });
  await flush();
  return { container, root, addToast, addDocuments };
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

beforeEach(() => {
  document.body.innerHTML = '';
  vi.clearAllMocks();
});

describe("Quill's agent workspace", () => {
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
    const textarea = container.querySelector('.sw-chat-input') as HTMLTextAreaElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
    await act(async () => {
      setter.call(textarea, 'Explain osmosis');
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click(container, 'Send message');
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
    const textarea = container.querySelector('.sw-chat-input') as HTMLTextAreaElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
    await act(async () => {
      setter.call(textarea, 'Explain osmosis');
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click(container, 'Send message');
    await click(container, 'Stop');
    await click(container, 'New conversation');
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
    const textarea = container.querySelector('.sw-chat-input') as HTMLTextAreaElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
    await act(async () => {
      setter.call(textarea, 'Old question');
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click(container, 'Send message');
    await act(async () => {
      root.render(createElement(TutorChat, {
        tier: 'pro',
        aiUnlocked: true,
        addToast,
        addDocuments,
        setCurrentView: vi.fn(),
        pendingQuestion: 'What is 2 plus 2?',
        onPendingQuestionConsumed: vi.fn(),
        interruptSignal: 1,
      }));
    });
    await flush();
    expect(serverTutor).toHaveBeenCalledWith(expect.objectContaining({ topic: 'What is 2 plus 2?' }));
    finishNew({ response: 'The answer is 4.', sources: [], topic: 'What is 2 plus 2?', mode: 'chat', educationLevel: null });
    await flush();
    expect(container.textContent).toContain('The answer is 4.');
    expect(speakText).toHaveBeenCalledWith('The answer is 4.');
    finishOld({ response: 'The old answer must not appear.', sources: [], topic: 'Old question', mode: 'chat', educationLevel: null });
    await flush();
    expect(container.textContent).not.toContain('The old answer must not appear.');
    await act(async () => root.unmount());
  });

  it('moves the same composer to the dock when a conversation starts', async () => {
    const { container, root } = await mount();
    const textarea = container.querySelector('.sw-chat-input') as HTMLTextAreaElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
    await act(async () => {
      setter.call(textarea, 'Explain osmosis');
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click(container, 'Send message');
    await flush();

    expect(serverTutor).toHaveBeenCalledWith(expect.objectContaining({ topic: 'Explain osmosis', mode: 'chat' }));
    expect(container.textContent).toContain('Osmosis is water moving across a membrane.');
    expect(speakText).toHaveBeenCalledWith('## Osmosis\n\nOsmosis is **water moving** across a membrane.');
    expect(container.textContent).not.toContain('## Osmosis');
    expect(container.querySelector('.sw-chat-rich h3')?.textContent).toBe('Osmosis');
    expect(container.querySelector('.sw-chat-rich strong')?.textContent).toBe('water moving');
    expect(container.querySelector('.sw-chat.has-messages')).toBeTruthy();
    expect(container.querySelector('.sw-chat-dock .sw-chat-input')).toBeTruthy();
    expect(container.querySelector('.sw-chat-welcome')).toBeNull();
    await act(async () => root.unmount());
  });
});
