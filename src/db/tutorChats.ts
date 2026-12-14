/**
 * tutorChats — the tutor's conversations, kept between visits.
 *
 * The tutor page used to hold its thread in component state, which meant
 * navigating away threw the conversation away. That is wrong for a tutor: the
 * whole value of asking is being able to come back to the answer tomorrow.
 *
 * localStorage rather than IndexedDB, deliberately. A conversation is text and
 * nothing else, the writes are small and synchronous, and the app already keeps
 * its device preferences there. IndexedDB would buy durability we do not need
 * in exchange for a schema version bump on a database that is hard to migrate
 * safely.
 *
 * The caps are the price of that choice: a store that can grow without limit
 * will eventually hit the quota and take every *other* preference down with it.
 * Forty conversations of four hundred messages is far more than a student
 * scrolls back through, and the oldest is dropped rather than the newest.
 */

export interface ChatMessage {
  id: string;
  role: 'you' | 'mia';
  text: string;
}

export interface ChatThread {
  id: string;
  /** The first thing the student said, shortened. Shown in the history list. */
  title: string;
  messages: ChatMessage[];
  createdAt: number;
  updatedAt: number;
}

const STORAGE_KEY = 'studyworks:tutorChats';
const MAX_THREADS = 40;
const MAX_MESSAGES = 400;
const TITLE_MAX = 60;

/** A new conversation id. Not a UUID: it only has to be unique on this device. */
export function newThreadId(): string {
  return `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * A name for the conversation, taken from what the student actually asked.
 *
 * Markdown is stripped because a title is shown on one line in a list, and
 * "## Osmosis" with the hashes reads like a bug. A conversation that has no
 * question yet has no title.
 */
export function threadTitle(messages: ChatMessage[]): string {
  const first = messages.find(m => m.role === 'you' && m.text.trim());
  if (!first) return 'New conversation';
  const line = first.text
    .replace(/^\s*#{1,6}\s+/gm, '')
    .replace(/[*_`>#]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!line) return 'New conversation';
  return line.length > TITLE_MAX ? `${line.slice(0, TITLE_MAX - 1)}…` : line;
}

function isMessage(value: unknown): value is ChatMessage {
  const m = value as ChatMessage;
  return !!m && typeof m.text === 'string' && (m.role === 'you' || m.role === 'mia');
}

/** Read every conversation, newest first. A corrupt store reads as empty. */
export function loadThreads(): ChatThread[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((t: any) => t && typeof t.id === 'string' && Array.isArray(t.messages))
      .map((t: any) => ({
        id: t.id,
        title: typeof t.title === 'string' && t.title ? t.title : threadTitle(t.messages),
        messages: t.messages.filter(isMessage),
        createdAt: Number(t.createdAt) || Date.now(),
        updatedAt: Number(t.updatedAt) || Date.now(),
      }))
      .filter(t => t.messages.length > 0)
      .sort((a, b) => b.updatedAt - a.updatedAt);
  } catch {
    // Private mode, a half-written value, or a store from another version.
    // An unreadable history is a disappointment; a thrown error on launch is a
    // blank screen.
    return [];
  }
}

function persist(threads: ChatThread[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(threads));
  } catch {
    /* quota or private mode — the conversation survives until the app closes */
  }
}

/** Add or replace one conversation, keeping the newest and dropping the rest. */
export function saveThread(thread: ChatThread): ChatThread[] {
  const trimmed: ChatThread = {
    ...thread,
    messages: thread.messages.slice(-MAX_MESSAGES),
    updatedAt: Date.now(),
  };
  const rest = loadThreads().filter(t => t.id !== thread.id);
  const next = [trimmed, ...rest]
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, MAX_THREADS);
  persist(next);
  return next;
}

export function deleteThread(id: string): ChatThread[] {
  const next = loadThreads().filter(t => t.id !== id);
  persist(next);
  return next;
}

export function clearThreads(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* nothing to clear */
  }
}
