/**
 * appCommands.ts — what a spoken phrase means.
 *
 * The Copilot already knows every feature: where it lives, what it does,
 * and which task it can run (src/config/copilot.ts). This turns what the
 * student said into something the app can do:
 *
 *   "open my notes"        → go to Notes
 *   "start a study room"   → go to Study Room
 *   "start a timer"        → run the timer task
 *   "where are my cards"   → say where they live
 *   "what is photosynthesis" → ask Mia
 *
 * It is the same knowledge the Copilot panel uses, so the two can never
 * drift apart: one matcher, one set of articles, one set of actions.
 */
import {
  matchCopilot,
  type CopilotActionId,
} from '../config/copilot';
import { NAV_GROUPS, type View } from '../config/nav';
import { FEATURE_MAP, findFeature } from './featureMap';

export type VoiceCommand =
  | { kind: 'navigate'; view: View; label: string; say: string; ask?: string }
  | { kind: 'action';   action: CopilotActionId; label: string; say: string }
  | { kind: 'guide';    view?: View; label: string; say: string }
  | { kind: 'locate';   label: string; group: string; say: string }
  | { kind: 'tutorMode'; on: boolean; label: string; say: string }
  | { kind: 'ask';      text: string; say: string };

/** The words that mean "do it" rather than "tell me about it". */
const IMPERATIVE = /\b(open|go to|go to the|show me|show the|launch|start|begin|create|write|make|sync|export|take me to|navigate to|switch to|put up|bring up)\b/;

/** The words that mean "where is it". */
const LOCATION = /\b(where is|where are|where can i|where do i|how do i find|how can i find|find the|locate)\b/;

/** What each view is called, taken from the nav so it never drifts. */
function viewLabel(view: View): string {
  for (const group of NAV_GROUPS) {
    const item = group.items.find(i => i.view === view);
    if (item) return item.label;
  }
  return view;
}

/** The words a student uses for each view, on top of the nav label. */
const VIEW_WORDS: Partial<Record<View, string[]>> = {
  dashboard: ['home', 'main screen', 'overview', 'start page'],
  plan: ['study plan', 'revision plan', 'exam plan'],
  notes: ['note', 'notes', 'notebook', 'knowledge base', 'library'],
  collab: ['study group', 'shared notes', 'group notes', 'group'],
  contacts: ['people', 'contact', 'contacts', 'classmates', 'professors'],
  flashcards: ['flashcard', 'flashcards', 'cards', 'deck', 'decks', 'spaced repetition'],
  recall: ['recall notes', 'recall', 'active recall'],
  timer: ['timer', 'pomodoro', 'focus', 'focus session', 'stopwatch'],
  grades: ['grade', 'grades', 'marks', 'result', 'results', 'cgpa', 'gpa'],
  citations: ['citation', 'citations', 'reference', 'references', 'bibliography', 'sources'],
  leaderboard: ['leaderboard', 'leader board', 'ranking', 'rank', 'league table'],
  tutor: ['mia', 'tutor', 'ai tutor', 'assistant', 'chat'],
  lobby: ['lobby', 'rooms', 'room list', 'find people'],
  studyRoom: ['study room', 'voice chat', 'voice', 'call', 'room', 'group call'],
  multiplayer: ['quiz battle', 'quiz', 'multiplayer', 'class quiz'],
  duel: ['duel', 'duels', 'one on one', 'head to head', 'challenge'],
  pricing: ['pricing', 'plan', 'plans', 'subscription', 'upgrade', 'pro'],
  settings: ['setting', 'settings', 'preferences', 'account', 'profile', 'shortcuts'],
};

/**
 * The view a phrase is asking for, if any.
 *
 * The longest match wins, so "study room" beats "room" and "flashcards"
 * beats "cards".
 */
export function findView(text: string): View | null {
  return findViewMatch(text)?.view ?? null;
}

/**
 * The view a phrase names, and the word that named it.
 *
 * The word matters: "study room" is an explicit name and must beat a
 * looser match, while "room" on its own is a weaker signal than the
 * Copilot's own knowledge.
 */
export function findViewMatch(text: string): { view: View; word: string } | null {
  const t = text.toLowerCase();
  const candidates: { view: View; word: string }[] = [];
  for (const group of NAV_GROUPS) {
    for (const item of group.items) {
      candidates.push({ view: item.view, word: item.label.toLowerCase() });
      for (const w of VIEW_WORDS[item.view] ?? []) candidates.push({ view: item.view, word: w });
    }
  }
  candidates.sort((a, b) => b.word.length - a.word.length);
  for (const c of candidates) {
    if (t.includes(c.word)) return c;
  }
  return null;
}

/**
 * Work out what the student wants.
 *
 * The order matters: a command to do something beats a question about
 * where it is, and a question about the app beats a general question.
 */
export function parseCommand(raw: string): VoiceCommand {
  const text = raw.trim();
  const lower = text.toLowerCase();

  // 0. Tutor mode is a mode, not a page. It is the one instruction that
  // changes what the assistant *is*, so it is read before anything that could
  // mistake "tutor mode" for the tutor page. A question *about* the mode
  // ("how do I turn on tutor mode") is excluded — that is the copilot's own
  // subject and belongs to the guide, not to the switch.
  if (/\btutor\s+mode\b/.test(lower) && !/^(where|how|what|why|when)\b/.test(lower)) {
    const off = /\b(off|stop|end|disable|exit|leave|quit|no)\b/.test(lower);
    return {
      kind: 'tutorMode',
      on: !off,
      label: 'Tutor mode',
      say: off
        ? 'Tutor mode is off. I am back to being the copilot.'
        : 'Tutor mode is on. Opening the tutor.',
    };
  }

  // 1. "Where is X?" — say where it is, and do not move the student.
  if (LOCATION.test(lower) && !IMPERATIVE.test(lower)) {
    const feature = findFeature(text);
    if (feature) {
      return {
        kind: 'locate',
        label: feature.label,
        group: feature.group,
        say: `${feature.label} is in the left sidebar, under ${feature.group}.`,
      };
    }
    // The Copilot may know about something that is not a nav entry.
    const matches = matchCopilot(text);
    const top = matches[0]?.article;
    if (top?.view) {
      const label = viewLabel(top.view);
      const group = NAV_GROUPS.find(g => g.items.some(i => i.view === top.view))?.label ?? '';
      return {
        kind: 'locate',
        label,
        group,
        say: `${label} is in the left sidebar, under ${group}.`,
      };
    }
  }

  // 2. A question about using StudyWorks belongs to Copilot. A confidence
  // threshold keeps ordinary study questions on the tutor instead.
  const matches = matchCopilot(text);
  const top = matches[0];
  if (
    top?.score >= 20 &&
    /^(how|what|why|when|tell me|explain)\b/.test(lower)
  ) {
    const firstStep = top.article.steps?.[0];
    return {
      kind: 'guide',
      view: top.article.view,
      label: top.article.title,
      say: `${top.article.summary}${firstStep ? ` Start here: ${firstStep}` : ''}`,
    };
  }

  // 3. A command to do something: "open the notes", "start a study room".
  if (IMPERATIVE.test(lower)) {
    const named = findViewMatch(text);
    // An action article only wins when the phrase asks for the action:
    // "start a timer" runs one, "open the timer" opens the page. The verb
    // test is the whole rule — without it "open the tutor" ran the Copilot's
    // "how do I ask Mia a question?" action instead of opening Mia, because
    // the page's own name is "Mia" and "tutor" is only a synonym for it.
    const actionVerb = /\b(start|begin|create|write|make|sync|export|new)\b/.test(lower);
    if (top?.article.action && actionVerb) {
      const label = top.article.title;
      return { kind: 'action', action: top.article.action, label, say: `Done — ${top.article.cta ?? label}.` };
    }
    // A page the student named beats an article about that page: "open the
    // study room" is the Study Room, not a guide to study groups.
    if (named) {
      const label = viewLabel(named.view);
      // "open the tutor and search for fractions" is one instruction, not
      // two: open the page, then ask the question that came with it.
      const ask = named.view === 'tutor' ? trailingRequest(text, named.word) : null;
      return {
        kind: 'navigate', view: named.view, label,
        say: `Done — ${label} is open.`,
        ...(ask ? { ask } : {}),
      };
    }
    if (top?.article.view) {
      const label = viewLabel(top.article.view);
      return { kind: 'navigate', view: top.article.view, label, say: `Done — ${label} is open.` };
    }
  }

  // 4. "Open the notes" without an imperative word, said plainly.
  const view = findView(text);
  if (view && lower.split(/\s+/).length <= 4) {
    const label = viewLabel(view);
    return { kind: 'navigate', view, label, say: `Done — ${label} is open.` };
  }

  // 5. Anything else is a question for Mia.
  return { kind: 'ask', text, say: '' };
  // eslint-disable-next-line no-unreachable
}

/**
 * The request that follows "open the tutor and …", if there is one.
 *
 * The page is named first and the question after it, which is how a student
 * speaks: "Mia, open the tutor and explain fractions". Only a question verb
 * counts as the second half — "open the notes and the timer" is not a
 * question, and guessing that it is would put the wrong words in the chat.
 */
const TRAILING_REQUEST = /\b(?:and|then)\s+((?:search|look up|find|explain|tell me|help me|show me|solve|work through|quiz me|teach me|summari[sz]e)\b.*)$/i;

function trailingRequest(text: string, after: string): string | null {
  const at = text.toLowerCase().indexOf(after.toLowerCase());
  if (at < 0) return null;
  const match = text.slice(at + after.length).match(TRAILING_REQUEST);
  return match ? match[1].trim() : null;
}

/**
 * Whether a sentence is an instruction to the app rather than a question
 * about a subject.
 *
 * Tutor mode hears every sentence in the room, so this is what keeps "open
 * the notes" from being asked of the tutor as though it were a topic. Only
 * navigation and tasks qualify: a study question that happens to mention a
 * page still belongs to the tutor.
 */
export function isAppCommand(text: string): boolean {
  const command = parseCommand(text);
  return command.kind === 'navigate'
    || command.kind === 'action'
    || command.kind === 'tutorMode';
}

/** Every view the voice can navigate to, for the tests and the help text. */
export const COMMANDABLE_VIEWS: View[] = NAV_GROUPS.flatMap(g => g.items.map(i => i.view));

/** The features the voice can locate. */
export const LOCATABLE_FEATURES = FEATURE_MAP.length;
