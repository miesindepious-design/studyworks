/**
 * What a spoken turn is allowed to do, and where it is allowed to land.
 *
 * Two decisions have been made here, in opposite directions, and the second
 * one is the current rule.
 *
 * The first: a question used to be answered by *navigating* to the tutor page
 * and leaving the question there, which moved the page out from under the
 * student. It was fixed by answering in place instead.
 *
 * The second, and what this file now says: the copilot is not a tutor. Its job
 * is the app — where a feature lives, what a task does — and it must not
 * answer study questions at all. A study question is *handed over*: the tutor
 * page opens, the question is written into the thread, the answer appears on
 * screen, and the copilot says only that the answer has arrived. It never
 * reads the answer out.
 *
 * Stated once, as data, so the two can be tested instead of inferred from a
 * switch statement:
 *
 *   Tutor mode off → a question is a handoff. Tutor mode on → a question is
 *   an answer, because in tutor mode the student is talking to the tutor
 *   rather than to the copilot.
 *
 *   Only an explicit instruction moves the page by itself. A handoff moves it
 *   too, but it always carries the question — there is no constructor here for
 *   "go to the tutor and say nothing".
 *
 *   The tutor thread is a conversation the student opened. A spoken turn is
 *   written into it only when that page is open *and* tutor mode is on.
 */
import { parseCommand } from './appCommands';
import type { CopilotActionId } from '../config/copilot';

/** What one spoken turn should actually do. */
export type VoiceTurn =
  /** Answer out loud, on the tutor page, because tutor mode is on. */
  | { kind: 'answer'; question: string }
  /** Open the tutor, ask it there, and do not read the answer out. */
  | { kind: 'handoff'; question: string }
  /** Go somewhere, optionally leaving a question waiting there. */
  | { kind: 'navigate'; view: string; ask: string | null; say: string }
  /** Run a copilot action (which may itself change the page). */
  | { kind: 'act'; action: CopilotActionId; say: string }
  /** Turn the interactive tutor on or off. */
  | { kind: 'tutorMode'; on: boolean; say: string }
  /** Say something and change nothing. */
  | { kind: 'say'; say: string };

export interface VoiceContext {
  /** The interactive tutor is on. The student is talking to the tutor. */
  tutorMode?: boolean;
}

/**
 * Turn a transcript into what should happen.
 *
 * Note what is *not* here: no path from a question to a silent navigation.
 * A question either gets answered (tutor mode) or gets handed over — and a
 * handoff always carries the question with it.
 */
export function planVoiceTurn(text: string, context: VoiceContext = {}): VoiceTurn | null {
  const trimmed = text.trim();
  if (!trimmed) return null;

  const command = parseCommand(trimmed);

  switch (command.kind) {
    case 'navigate':
      return { kind: 'navigate', view: command.view, ask: command.ask ?? null, say: command.say };
    case 'action':
      return { kind: 'act', action: command.action, say: command.say };
    case 'tutorMode':
      return { kind: 'tutorMode', on: command.on, say: command.say };
    case 'ask':
      return context.tutorMode
        ? { kind: 'answer', question: command.text }
        : { kind: 'handoff', question: command.text };
    case 'guide':
    case 'locate':
      return { kind: 'say', say: command.say };
  }
}

/** May a spoken turn be written into the tutor conversation? */
export function recordsInTutorThread(opts: { view: string; tutorMode: boolean }): boolean {
  return opts.view === 'tutor' && opts.tutorMode;
}
