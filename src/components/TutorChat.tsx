/**
 * TutorChat — Mia's full-screen workspace.
 *
 * This page is the only place a study answer exists. The copilot hands
 * questions over rather than answering them, and the conversation is written
 * here — what the student said and what she said back — and kept, so leaving
 * the page no longer throws it away.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  IconBook, IconClose, IconClock, IconFile, IconMic, IconNotes, IconPlus,
  IconSend, IconSparkles, IconSpinner, IconTrash,
} from './icons';
import { formatBytes, TUTOR_DOCUMENT_ACCEPT, type AttachedDoc } from './TutorDocuments';
import { serverTutor } from '../api/ai';
import { extractTextFromFile } from '../utils/extractText';
import { speakText } from '../utils/speak';
import { newThreadId, threadTitle, type ChatThread } from '../db/tutorChats';
import { useTutorChats } from '../hooks/useTutorChats';
import { tierAtLeast } from '../config/plans';

interface Props {
  tier: string;
  aiUnlocked?: boolean;
  addToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
  setCurrentView: (view: any) => void;
  pendingQuestion?: string | null;
  /**
   * Bumped by whoever handed the question over.
   *
   * The question alone is not enough to trigger it: asking the same thing twice
   * in a row is a normal thing to do, and a string that has not changed fires
   * no effect. The nonce makes every handover a new event.
   */
  askNonce?: number;
  onPendingQuestionConsumed?: () => void;
  /** Called once a reply has been written to the thread. */
  onAnswerShown?: (info: { question: string; answer: string }) => void;
  interruptSignal?: number;
  /** The student's saved study level, sent with every question. */
  level?: string | null;
  addDocuments?: (docs: any[]) => void;
  /** Tutor mode: the interactive tutor, listening and speaking. */
  tutorMode?: boolean;
  onTutorModeChange?: (on: boolean) => void;
  /** The level and course Mia is teaching at, in one line. */
  teachingLevel?: string;
}
interface Message { id: string; role: 'you' | 'mia'; text: string; }

/** Inline emphasis, rendered as React nodes rather than injected HTML. */
function InlineText({ text }: { text: string }) {
  return <>{text.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
    part.startsWith('**') && part.endsWith('**')
      ? <strong key={i}>{part.slice(2, -2)}</strong>
      : part
  )}</>;
}

/**
 * Mia answers in short Markdown. Show the formatting, not the punctuation.
 * This intentionally covers only what the tutor emits: headings, emphasis,
 * bullets and numbered steps. No HTML is ever injected into the page.
 */
function MiaText({ text }: { text: string }) {
  const lines = text.replace(/\r/g, '').split('\n');
  return (
    <div className="sw-chat-rich">
      {lines.map((line, i) => {
        if (!line.trim()) return null;
        const heading = line.match(/^#{1,3}\s+(.+)$/);
        if (heading) return <h3 key={i}><InlineText text={heading[1]} /></h3>;
        const bullet = line.match(/^\s*[-*]\s+(.+)$/);
        if (bullet) return (
          <div className="sw-chat-list-line" key={i}>
            <span aria-hidden="true">•</span><p><InlineText text={bullet[1]} /></p>
          </div>
        );
        const numbered = line.match(/^\s*(\d+)[.)]\s+(.+)$/);
        if (numbered) return (
          <div className="sw-chat-list-line numbered" key={i}>
            <span>{numbered[1]}.</span><p><InlineText text={numbered[2]} /></p>
          </div>
        );
        return <p key={i}><InlineText text={line} /></p>;
      })}
    </div>
  );
}

const MAX_DOC_BYTES = 40 * 1024 * 1024;
const MAX_DOCS = 10;

/** How long ago a conversation was used, in the words a student would use. */
function when(at: number): string {
  const minutes = Math.floor((Date.now() - at) / 60_000);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return 'Yesterday';
  if (days < 7) return `${days} days ago`;
  return new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

export default function TutorChat({
  tier, aiUnlocked, addToast, setCurrentView,
  pendingQuestion, askNonce, onPendingQuestionConsumed, onAnswerShown,
  interruptSignal, level, addDocuments,
  tutorMode = false, onTutorModeChange, teachingLevel = '',
}: Props) {
  // Conversations outlive the page. Leaving the tutor to check a note and
  // coming back used to lose the whole exchange, which made the tutor a place
  // you could only use once.
  const chats = useTutorChats();
  const [activeId, setActiveId] = useState(() => chats.threads[0]?.id ?? newThreadId());
  const [messages, setMessages] = useState<Message[]>(() =>
    chats.threads[0]?.messages.map(m => ({ id: m.id, role: m.role, text: m.text })) ?? [],
  );
  /** When this conversation began, so re-saving it does not re-date it. */
  const createdAtRef = useRef(chats.threads[0]?.createdAt ?? Date.now());
  const [historyOpen, setHistoryOpen] = useState(false);
  const historyMenuRef = useRef<HTMLDivElement | null>(null);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [docs, setDocs] = useState<AttachedDoc[]>([]);
  const [dragging, setDragging] = useState(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const historyRef = useRef<Message[]>([]);
  historyRef.current = messages;
  // A stopped or replaced conversation must not accept a late response.
  const generationRef = useRef(0);
  const mountedRef = useRef(true);
  const unlocked = aiUnlocked ?? tierAtLeast(tier, 'pro');
  const hasConversation = messages.length > 0;

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, busy]);

  // A history panel is a menu: clicking anywhere else puts it away, the same
  // way every other menu in the app behaves.
  useEffect(() => {
    if (!historyOpen) return;
    const onDown = (e: MouseEvent) => {
      if (historyMenuRef.current && !historyMenuRef.current.contains(e.target as Node)) {
        setHistoryOpen(false);
      }
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [historyOpen]);

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; generationRef.current += 1; };
  }, []);

  /**
   * Write the conversation down as it happens.
   *
   * Not on unmount: an unmount is not guaranteed (the window can be closed,
   * the app can be killed), and a conversation that is only saved on the way
   * out is exactly the one that gets lost. Saving on every change costs a
   * stringify of a few kilobytes and means the history is never behind.
   */
  useEffect(() => {
    if (!messages.length) return;
    chats.save({
      id: activeId,
      title: threadTitle(messages),
      messages: messages.map(m => ({ id: m.id, role: m.role, text: m.text })),
      createdAt: createdAtRef.current,
      updatedAt: Date.now(),
    });
  }, [messages, activeId, chats.save]); // eslint-disable-line react-hooks/exhaustive-deps

  const cancelPending = useCallback(() => {
    generationRef.current += 1;
    try { window.speechSynthesis.cancel(); } catch {}
    setBusy(false);
  }, []);

  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = '0px';
    el.style.height = `${Math.min(el.scrollHeight, 144)}px`;
  }, [input, hasConversation]);

  const openFilePicker = useCallback(() => {
    if (!unlocked) {
      addToast('Connect your own AI key in Settings to work with files.', 'info');
      setCurrentView('settings');
      return;
    }
    fileRef.current?.click();
  }, [addToast, setCurrentView, unlocked]);

  const send = useCallback(async (text: string, replace = false) => {
    const ask = text.trim();
    if (!ask || (busy && !replace)) return;
    if (!unlocked) {
      addToast('Connect your own AI key in Settings to talk to Mia.', 'info');
      setCurrentView('settings');
      return;
    }
    if (docs.some(d => d.status === 'reading')) {
      addToast('Let your document finish reading before you ask about it.', 'info');
      return;
    }
    const generation = ++generationRef.current;
    const mine: Message = { id: `m${Date.now()}`, role: 'you', text: ask };
    setMessages(prev => [...prev, mine]);
    setInput('');
    setBusy(true);
    const context = docs.filter(d => d.status === 'ready' && d.text)
      .map(d => ({ name: d.name, text: d.text }));
    try {
      const res = await serverTutor({
        topic: ask,
        mode: 'chat',
        educationLevel: level ?? null,
        history: historyRef.current.filter(m => m.id !== mine.id)
          .map(m => ({ role: m.role === 'you' ? 'user' : 'assistant', content: m.text })),
        documents: context,
      });
      if (generation !== generationRef.current || !mountedRef.current) return;
      setMessages(prev => [...prev, { id: `m${Date.now()}q`, role: 'mia', text: res.response }]);

      // Written first, always. Whether it is also read out is what separates
      // the two modes: in tutor mode she is talking to the student, so she
      // speaks. With tutor mode off — which is also the case when the copilot
      // handed the question over — the page stays silent and the copilot says
      // only that the answer has arrived.
      onAnswerShown?.({ question: ask, answer: res.response });
      if (tutorMode) speakText(res.response);
    } catch (err: any) {
      if (generation === generationRef.current && mountedRef.current) {
        addToast(err?.message || 'Mia could not answer that.', 'error');
      }
    } finally {
      if (generation === generationRef.current && mountedRef.current) setBusy(false);
    }
  }, [addToast, busy, docs, level, onAnswerShown, setCurrentView, tutorMode, unlocked]);

  // Cancel the old generation before the pending-question effect starts its
  // replacement. React runs these effects in declaration order.
  useEffect(() => {
    if (!interruptSignal) return;
    cancelPending();
  }, [interruptSignal, cancelPending]);

  useEffect(() => {
    const q = pendingQuestion?.trim();
    if (!q) return;
    onPendingQuestionConsumed?.();
    // A wake word replaces an older request; typed sends still guard on busy.
    void send(q, true);
    // `askNonce` is in the deps so the same question asked twice is sent
    // twice: the string is unchanged, so it alone would fire no effect.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingQuestion, askNonce]);

  const onFiles = useCallback(async (incoming: File[]) => {
    if (!unlocked) {
      addToast('Connect your own AI key in Settings to work with files.', 'info');
      setCurrentView('settings');
      return;
    }
    if (!incoming.length) return;
    const room = Math.max(0, MAX_DOCS - docs.length);
    const files = incoming.slice(0, room);
    if (files.length < incoming.length) addToast(`Mia can work with up to ${MAX_DOCS} files at once.`, 'info');
    if (!files.length) return;
    const slots: AttachedDoc[] = files.map((file, i) => ({
      id: `d${Date.now()}_${i}`, name: file.name, size: file.size,
      text: '', truncated: false, status: 'reading' as const,
    }));
    setDocs(prev => [...prev, ...slots]);
    const saved: any[] = [];
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      const slot = slots[i];
      if (file.size > MAX_DOC_BYTES) {
        setDocs(prev => prev.map(d => d.id === slot.id ? { ...d, status: 'error', error: 'Larger than 40 MB' } : d));
        continue;
      }
      try {
        const res = await extractTextFromFile(file);
        if (!res.text.trim()) throw new Error('No readable text');
        setDocs(prev => prev.map(d => d.id === slot.id
          ? { ...d, text: res.text, pages: res.pageCount, truncated: res.truncated, kind: res.kind, status: 'ready' } : d));
        saved.push({
          id: slot.id, name: file.name, kind: res.kind || 'text', size: file.size,
          text: res.text, pages: res.pageCount, truncated: res.truncated,
          analysis: null, source: 'tutor', createdAt: new Date(), updatedAt: new Date(),
        });
      } catch (err: any) {
        setDocs(prev => prev.map(d => d.id === slot.id
          ? { ...d, status: 'error', error: err?.message || 'Could not read this file' } : d));
      }
    }
    if (saved.length > 0) addDocuments?.(saved);
  }, [addDocuments, addToast, docs.length, setCurrentView, unlocked]);

  /** Start a blank conversation without touching the history panel. */
  const resetThread = useCallback(() => {
    cancelPending();
    setMessages([]); setDocs([]); setInput('');
    setActiveId(newThreadId());
    createdAtRef.current = Date.now();
  }, [cancelPending]);

  const newConversation = useCallback(() => {
    resetThread();
    setHistoryOpen(false);
  }, [resetThread]);

  /** Reopen a conversation from the history. */
  const openThread = useCallback((thread: ChatThread) => {
    cancelPending();
    setMessages(thread.messages.map(m => ({ id: m.id, role: m.role, text: m.text })));
    setActiveId(thread.id);
    createdAtRef.current = thread.createdAt;
    // Attachments belong to the conversation they were added to; they must not
    // follow the student into a different one and be sent with the next
    // question as though they had been attached there.
    setDocs([]); setInput('');
    setHistoryOpen(false);
  }, [cancelPending]);

  const forgetThread = useCallback((id: string) => {
    chats.remove(id);
    // Deleting the conversation you are reading leaves the page blank rather
    // than showing text that is no longer stored. The panel stays open: the
    // student is browsing history, and closing it under them is not a delete.
    if (id === activeId) resetThread();
  }, [activeId, chats.remove, resetThread]); // eslint-disable-line react-hooks/exhaustive-deps

  const usePrompt = useCallback((prompt: string) => {
    setInput(prompt);
    requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.setSelectionRange(prompt.length, prompt.length);
    });
  }, []);

  const composer = (
    <div
      className={`sw-chat-composer${dragging ? ' is-dragging' : ''}`}
      onDragOver={e => { e.preventDefault(); setDragging(true); }}
      onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false); }}
      onDrop={e => {
        e.preventDefault(); setDragging(false);
        void onFiles(Array.from(e.dataTransfer.files ?? []));
      }}
    >
      <div className="sw-chat-editor">
        <textarea
          ref={inputRef}
          className="sw-chat-input"
          rows={1}
          aria-label="Message Mia"
          placeholder={docs.length ? 'Ask Mia about your documents…' : 'Ask Mia anything…'}
          value={input}
          onChange={e => setInput(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault(); void send(input);
            }
          }}
        />
        <div className="sw-chat-toolbar">
          <button
            type="button" className="sw-chat-attach" onClick={openFilePicker}
            aria-label="Attach documents" title="Attach documents — PDF, DOCX, PPTX, images or text"
          ><IconPlus size={18} /></button>
          <span className="sw-chat-attach-label">
            {docs.length ? `${docs.filter(d => d.status === 'ready').length} of ${docs.length} files ready` : 'Add documents'}
          </span>
          <span className="sw-chat-toolbar-spacer" />
          <span className="sw-chat-enter">Enter to send</span>
          <button
            type="button" className="sw-chat-send" onClick={() => void send(input)}
            disabled={busy || !input.trim()} aria-label="Send message" title="Send message"
          ><IconSend size={16} /></button>
        </div>
      </div>
      {docs.length > 0 && (
        <div className="sw-chat-attachments" aria-label="Attached documents">
          {docs.map(doc => (
            <div key={doc.id} className={`sw-chat-attachment ${doc.status}`} title={doc.error || doc.name}>
              <span className="sw-chat-attachment-icon">
                {doc.status === 'reading' ? <IconSpinner size={13} /> : <IconFile size={13} />}
              </span>
              <span className="sw-chat-attachment-name">{doc.name}</span>
              <span className="sw-chat-attachment-meta">
                {doc.status === 'reading' ? 'Reading' : doc.status === 'error' ? (doc.error || 'Unreadable') : formatBytes(doc.size)}
              </span>
              <button
                type="button" className="sw-chat-attachment-remove"
                onClick={() => setDocs(prev => prev.filter(d => d.id !== doc.id))}
                aria-label={`Remove ${doc.name}`} title={`Remove ${doc.name}`}
              ><IconClose size={12} /></button>
            </div>
          ))}
        </div>
      )}
      <input
        ref={fileRef} className="sw-chat-file-input" type="file" multiple
        accept={TUTOR_DOCUMENT_ACCEPT} aria-label="Choose documents"
        onChange={e => { void onFiles(Array.from(e.target.files ?? [])); e.target.value = ''; }}
      />
      {dragging && <div className="sw-chat-drop-label">Drop files to study them together</div>}
    </div>
  );

  return (
    <div className={`sw-chat${hasConversation ? ' has-messages' : ' is-welcome'}`}>
      <div className="sw-chat-head">
        <div className="sw-chat-brand">
          <span className="sw-chat-mark"><IconSparkles size={16} /></span>
          <div><h2 className="sw-chat-title">Mia</h2><span className="sw-chat-subtitle">Your tutor</span></div>
        </div>
        <div className="sw-chat-head-actions">
          {/* Which level she is teaching at. The tutor reads this from the
              account on every request, so a student who cannot see it has no
              way to tell whether she is tutoring at their level or at
              nobody's — and "she stopped tutoring at my level" is only
              fixable once it is visible. */}
          <button
            type="button"
            className={`sw-chat-level${teachingLevel ? ' is-set' : ''}`}
            onClick={() => setCurrentView('settings')}
            title={teachingLevel
              ? `Mia is teaching at ${teachingLevel}. Change it in Settings.`
              : 'Set your level and course of study so Mia teaches at the right depth'}
          >
            {teachingLevel ? `Teaching: ${teachingLevel}` : 'Set your level'}
          </button>
          {/* Tutor mode is the page's own switch: this is where the student is
              studying, so it is where "listen to me work" belongs. */}
          {onTutorModeChange && (
            <button
              type="button"
              className={`sw-chat-mode${tutorMode ? ' on' : ''}`}
              onClick={() => onTutorModeChange(!tutorMode)}
              aria-pressed={tutorMode}
              title={tutorMode
                ? 'Tutor mode is on — Mia is teaching here, out loud. Click to go back to the copilot.'
                : 'Turn on the interactive tutor: Mia listens, writes the conversation down and speaks her answers'}
            >
              <IconMic size={14} /> {tutorMode ? 'Tutor mode on' : 'Tutor mode'}
            </button>
          )}
          {busy && (
            <button type="button" className="sw-chat-stop" onClick={cancelPending}>
              <span className="sw-chat-stop-square" /> Stop
            </button>
          )}

          {/* Past conversations. A tutor you can only ask once is not a tutor:
              the answer you were given last night is the thing you come back
              for, and it has to be one click away rather than somewhere in a
              settings page. */}
          <div className="sw-chat-history-wrap" ref={historyMenuRef}>
            <button
              type="button"
              className={`sw-chat-history-btn${historyOpen ? ' on' : ''}`}
              onClick={() => setHistoryOpen(o => !o)}
              aria-expanded={historyOpen}
              aria-haspopup="dialog"
              title="Past conversations"
            >
              <IconClock size={14} /> History
            </button>
            {historyOpen && (
              <div className="sw-chat-history" role="dialog" aria-label="Past conversations">
                <div className="sw-chat-history-head">
                  <p className="sw-chat-history-title-row">Past conversations</p>
                  <button type="button" className="sw-chat-history-new" onClick={newConversation}>
                    <IconPlus size={13} /> New chat
                  </button>
                </div>
                {chats.threads.length === 0 ? (
                  <p className="sw-chat-history-empty">
                    Nothing yet. Everything you ask her is kept here.
                  </p>
                ) : (
                  <ul className="sw-chat-history-list">
                    {chats.threads.map(thread => (
                      <li
                        key={thread.id}
                        className={`sw-chat-history-item${thread.id === activeId ? ' is-active' : ''}`}
                      >
                        <button
                          type="button"
                          className="sw-chat-history-open"
                          onClick={() => openThread(thread)}
                          title={thread.title}
                        >
                          <span className="sw-chat-history-name">{thread.title}</span>
                          <span className="sw-chat-history-meta">
                            {when(thread.updatedAt)} · {thread.messages.length}{' '}
                            {thread.messages.length === 1 ? 'message' : 'messages'}
                          </span>
                        </button>
                        <button
                          type="button"
                          className="sw-chat-history-del"
                          onClick={() => forgetThread(thread.id)}
                          aria-label={`Delete ${thread.title}`}
                          title="Delete this conversation"
                        >
                          <IconTrash size={13} />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>

          {hasConversation && !busy && (
            <button type="button" className="sw-chat-new" onClick={newConversation}>
              <IconPlus size={14} /> New chat
            </button>
          )}
        </div>
      </div>
      <div className="sw-chat-scroll" ref={scrollRef}>
        {!hasConversation ? (
          <div className="sw-chat-welcome">
            <div className="sw-chat-hero">
              <span className="sw-chat-hero-mark"><IconSparkles size={23} /></span>
              <h1>What are we learning today?</h1>
              <p>Ask a question, untangle a difficult idea, or attach a document to work through it together.</p>
            </div>
            {composer}
            <div className="sw-chat-suggestions" aria-label="Ways to begin">
              <button type="button" onClick={() => usePrompt('Explain this topic to me step by step, with an example: ')}>
                <IconBook size={14} /> Explain a topic
              </button>
              <button type="button" onClick={openFilePicker}><IconFile size={14} /> Study a document</button>
              <button type="button" onClick={() => usePrompt('Help me prepare for my exam on ')}>
                <IconNotes size={14} /> Prepare for an exam
              </button>
            </div>
            <p className="sw-chat-privacy">
              Everything you ask is written here and kept, so you can come back to it. Files are
              read on your device and shared with Mia only when you ask.
            </p>
          </div>
        ) : (
          <div className="sw-chat-thread">
            {messages.map(m => (
              <div key={m.id} className={`sw-chat-msg ${m.role}`}>
                {m.role === 'mia' && <span className="sw-chat-answer-mark"><IconSparkles size={14} /></span>}
                <div className="sw-chat-bubble">{m.role === 'mia' ? <MiaText text={m.text} /> : m.text}</div>
              </div>
            ))}
            {busy && (
              <div className="sw-chat-msg mia">
                <span className="sw-chat-answer-mark"><IconSparkles size={14} /></span>
                <div className="sw-chat-bubble sw-chat-thinking"><IconSpinner size={14} /> Thinking through it…</div>
              </div>
            )}
          </div>
        )}
      </div>
      {hasConversation && (
        <div className="sw-chat-dock">
          {composer}
          <p className="sw-chat-hint">Say <strong>Mia</strong> to speak or interrupt · Shift + Enter for a new line</p>
        </div>
      )}
    </div>
  );
}
