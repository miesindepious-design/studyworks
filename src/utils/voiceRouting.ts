/**
 * What a spoken turn is allowed to do, and where it is allowed to land.
 *
 * Both rules here were wrong in the same release, in the same direction: the
 * voice was treated as a way of getting the student *into* the tutor rather
 * than as an assistant that works where they already are. Asking her anything
 * navigated to the tutor page, and once there the thread absorbed whatever was
 * said next — including sentences said while the student was reading something
 * else entirely.
 *
 * Stated once, as data, so the two can be tested instead of inferred from a
 * switch statement:
 *
 *   A question is answered in place. Only an explicit instruction moves the
 *   page. This is structural — `planVoiceTurn` has no way to turn an `ask`
 *   into a `navigate`.
 *
 *   The tutor thread is a conversation the student opened. A spoken turn is
 *   written into it only when that page is open *and* tutor mode is on.
 */
import { parseCommand } from './appCommands';
import type { CopilotActionId } from '../config/copilot';

/** What one spoken turn should actually do. */
export type VoiceTurn =
  /** Answer out loud, without moving the student. */
  | { kind: 'answer'; question: string }
  /** Go somewhere, optionally leaving a question waiting there. */
  | { kind: 'navigate'; view: string; ask: string | null; say: string }
  /** Run a copilot action (which may itself change the page). */
  | { kind: 'act'; action: CopilotActionId; say: string }
  /** Say something and change nothing. */
  | { kind: 'say'; say: string };

/**
 * Turn a transcript into what should happen.
 *
 * Note what is *not* here: no path from a question to a navigation. That is
 * the fix, expressed as a type rather than a comment — the old code reached
 * for the tutor page because that was the only place an answer could be shown.
 */
export function planVoiceTurn(text: string): VoiceTurn | null {
  const trimmed = text.trim();
  if (!trimmed) return null;

  const command = parseCommand(trimmed);

  switch (command.kind) {
    case 'navigate':
      return { kind: 'navigate', view: command.view, ask: command.ask ?? null, say: command.say };
    case 'action':
      return { kind: 'act', action: command.action, say: command.say };
    case 'ask':
      return { kind: 'answer', question: command.text };
    case 'guide':
    case 'locate':
      return { kind: 'say', say: command.say };
  }
}

/** May a spoken turn be written into the tutor conversation? */
export function recordsInTutorThread(opts: { view: string; tutorMode: boolean }): boolean {
  return opts.view === 'tutor' && opts.tutorMode;
}
