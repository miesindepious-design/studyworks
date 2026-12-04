/**
 * TutorChat — the conversation with Quill.
 *
 * This is the tutor as an agent you talk to, not a form that writes a
 * document:
 *   - a conversation that keeps its thread;
 *   - documents the student can attach to work on together;
 *   - and a voice that listens when the student says "tutor Quill", so a
 *     reply can interrupt an answer that is still being spoken.
 *
 * Making notes from a document is a different feature now — the Note
 * maker (src/components/TutorView.tsx) does that.
 */
import { useCallback, useEffect, useRef, useState } from 'react';

import { IconBot, IconClose, IconPaperclip, IconSend, IconSpinner } from './icons';
import TutorDocuments, { type AttachedDoc } from './TutorDocuments';
import { serverTutor } from '../api/ai';
import { extractTextFromFile } from '../utils/extractText';

interface Props {
  tier: string;
  aiUnlocked?: boolean;
  addToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
  setCurrentView: (view: any) => void;
  /** A question the student spoke. It is asked as soon as it arrives. */
  pendingQuestion?: string | null;
  /** Called once the spoken question has been asked. */
  onPendingQuestionConsumed?: () => void;
  /** Bumped when the student interrupts with "tutor Quill". */
  interruptSignal?: number;
  /** The student's level, so Quill pitches itself. */
  level?: string | null;
  /** Save uploaded files into the document library under Notes. */
  addDocuments?: (docs: any[]) => void;
}

interface Message {
  id: string;
  role: 'you' | 'quill';
  text: string;
}

const MAX_DOC_BYTES = 40 * 1024 * 1024;

export default function TutorChat({
  tier, aiUnlocked, addToast, setCurrentView,
  pendingQuestion, onPendingQuestionConsumed, interruptSignal, level, addDocuments,
}: Props) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [docs, setDocs] = useState<AttachedDoc[]>([]);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const historyRef = useRef<Message[]>([]);
  historyRef.current = messages;

  const unlocked = aiUnlocked ?? tier === 'pro';

  // Keep the newest message in view.
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, busy]);

  const send = useCallback(async (text: string) => {
    const ask = text.trim();
    if (!ask || busy) return;
    if (!unlocked) {
      addToast('Connect your free Quill key in Settings to use Quill.', 'info');
      setCurrentView('settings');
      return;
    }

    const mine: Message = { id: `m${Date.now()}`, role: 'you', text: ask };
    setMessages(prev => [...prev, mine]);
    setInput('');
    setBusy(true);

    // The documents the student attached are the tutor's context.
    const context = docs
      .filter(d => d.status === 'ready' && d.text)
      .map(d => ({ name: d.name, text: d.text }));

    try {
      const res = await serverTutor({
        topic: ask,
        mode: 'chat',
        educationLevel: level ?? null,
        history: historyRef.current
          .filter(m => m.id !== mine.id)
          .map(m => ({ role: m.role === 'you' ? 'user' : 'assistant', content: m.text })),
        documents: context,
      });
      setMessages(prev => [...prev, { id: `m${Date.now()}q`, role: 'quill', text: res.response }]);
    } catch (err: any) {
      addToast(err?.message || 'Quill could not answer that.', 'error');
    } finally {
      setBusy(false);
    }
  }, [addToast, busy, docs, level, setCurrentView, unlocked]);

  // A question the student spoke arrives here.
  useEffect(() => {
    const q = pendingQuestion?.trim();
    if (!q) return;
    onPendingQuestionConsumed?.();
    void send(q);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingQuestion]);

  // "tutor Quill" during an answer: stop it and listen.
  useEffect(() => {
    if (!interruptSignal) return;
    // The reply already arrived by the time the signal lands, so all that
    // is left is to make sure nothing is still speaking.
    try { window.speechSynthesis.cancel(); } catch {}
    setBusy(false);
  }, [interruptSignal]);

  const onFiles = useCallback(async (files: File[]) => {
    if (!unlocked) {
      addToast('Connect your free Quill key in Settings to work with files.', 'info');
      setCurrentView('settings');
      return;
    }
    const slots: AttachedDoc[] = files.map((file, i) => ({
      id: `d${Date.now()}_${i}`,
      name: file.name,
      size: file.size,
      text: '',
      truncated: false,
      status: 'reading' as const,
    }));
    setDocs(prev => [...prev, ...slots]);

    const saved: any[] = [];
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      const slot = slots[i];
      if (file.size > MAX_DOC_BYTES) {
        setDocs(prev => prev.map(d => d.id === slot.id
          ? { ...d, status: 'error', error: 'File is larger than 40 MB.' }
          : d));
        continue;
      }
      try {
        const res = await extractTextFromFile(file);
        if (!res.text.trim()) throw new Error('No readable text in this file.');
        setDocs(prev => prev.map(d => d.id === slot.id
          ? { ...d, text: res.text, pages: res.pageCount, truncated: res.truncated, kind: res.kind, status: 'ready' }
          : d));
        saved.push({
          id: slot.id, name: file.name, kind: res.kind || 'text', size: file.size,
          text: res.text, pages: res.pageCount, truncated: res.truncated,
          analysis: null, source: 'tutor', createdAt: new Date(), updatedAt: new Date(),
        });
      } catch (err: any) {
        setDocs(prev => prev.map(d => d.id === slot.id
          ? { ...d, status: 'error', error: err?.message || 'Could not read this file.' }
          : d));
      }
    }
    if (saved.length > 0) addDocuments?.(saved);
  }, [addDocuments, addToast, setCurrentView, unlocked]);

  const removeDoc = useCallback((id: string) => {
    setDocs(prev => prev.filter(d => d.id !== id));
  }, []);

  return (
    <div className="sw-chat">
      <div className="sw-chat-head">
        <div>
          <span className="sw-label">Quill</span>
          <h2 className="sw-chat-title">Talk it through</h2>
          <p className="text-sm text-muted" style={{ margin: '0.25rem 0 0' }}>
            Ask anything. Say <strong>tutor Quill</strong> to talk instead of typing, or to interrupt an answer.
          </p>
        </div>
        {busy && (
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => { try { window.speechSynthesis.cancel(); } catch {} setBusy(false); }}
          >
            <IconClose size={13} /> Stop
          </button>
        )}
      </div>

      <div className="sw-chat-scroll" ref={scrollRef}>
        {messages.length === 0 && (
          <div className="sw-chat-empty">
            <IconBot size={26} />
            <p>
              Ask a question, or attach a file and work through it with Quill.
            </p>
            <p className="text-xs text-muted">
              Notes and documents are not shared with anyone else.
            </p>
          </div>
        )}

        {messages.map(m => (
          <div key={m.id} className={`sw-chat-msg ${m.role}`}>
            <div className="sw-chat-bubble">{m.text}</div>
          </div>
        ))}

        {busy && (
          <div className="sw-chat-msg quill">
            <div className="sw-chat-bubble sw-chat-thinking">
              <IconSpinner size={14} /> Quill is thinking…
            </div>
          </div>
        )}
      </div>

      <div className="sw-chat-composer">
        <TutorDocuments
          docs={docs}
          onFiles={onFiles}
          onRemove={removeDoc}
          onAnalyze={() => {}}
          analyzing={false}
          disabled={!unlocked}
          disabledReason="Connect your free Quill key in Settings to work with files."
        />

        <div className="sw-chat-input-row">
          <textarea
            ref={inputRef}
            className="textarea sw-chat-input"
            rows={1}
            placeholder="Ask Quill anything…"
            value={input}
            onChange={e => setInput(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void send(input);
              }
            }}
          />
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => void send(input)}
            disabled={busy || !input.trim()}
            aria-label="Send"
            title="Send"
          >
            <IconSend size={15} />
          </button>
        </div>
        <p className="sw-chat-hint">
          <IconPaperclip size={12} /> Attach a file to work on it together · say <strong>tutor Quill</strong> to speak
        </p>
      </div>
    </div>
  );
}
