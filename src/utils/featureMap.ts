/**
 * featureMap.ts — where every feature lives, and how to say so.
 *
 * Two jobs:
 *   1. Answer "where is the study room?" without asking the model — the
 *      answer is known exactly, so it is instant, free, and always right.
 *   2. Give Quill the map of the app, so when a student asks anything about
 *      the app ("how do I make flashcards in here?"), the answer can point
 *      at the real thing.
 */
import { NAV_GROUPS, type View } from '../config/nav';

export interface FeatureEntry {
  /** The name in the sidebar. */
  label: string;
  /** The group it sits under. */
  group: string;
  view: View;
  /** Extra words students use for it. */
  also: string[];
}

const EXTRA_WORDS: Partial<Record<View, string[]>> = {
  dashboard: ['home', 'overview', 'main screen'],
  plan: ['study plan', 'revision plan', 'exam plan', 'what should i study'],
  notes: ['note', 'notebook', 'knowledge base', 'library'],
  collab: ['study group', 'shared notes', 'group', 'collaboration'],
  contacts: ['people', 'contacts', 'classmates', 'professors', 'friends'],
  flashcards: ['flash card', 'cards', 'spaced repetition', 'revision cards'],
  recall: ['recall notes', 'recall', 'active recall'],
  timer: ['timer', 'pomodoro', 'focus', 'focus session', 'stopwatch'],
  grades: ['grade', 'marks', 'result', 'cgpa', 'gpa'],
  citations: ['citation', 'reference', 'bibliography', 'sources'],
  leaderboard: ['leader board', 'ranking', 'rank', 'league table'],
  tutor: ['quill', 'ai tutor', 'assistant', 'chat', 'ask'],
  lobby: ['lobby', 'rooms', 'find people'],
  studyRoom: ['study room', 'voice chat', 'voice', 'call', 'room'],
  multiplayer: ['quiz battle', 'quiz', 'multiplayer', 'class quiz'],
  duel: ['duel', 'one on one', 'head to head', 'challenge'],
  pricing: ['pricing', 'plan', 'subscription', 'upgrade', 'pro'],
  settings: ['setting', 'preferences', 'account', 'profile', 'shortcuts'],
};

export const FEATURE_MAP: FeatureEntry[] = NAV_GROUPS.flatMap(group =>
  group.items.map(item => ({
    label: item.label,
    group: group.label,
    view: item.view,
    also: EXTRA_WORDS[item.view] ?? [],
  })),
);

/** The map as plain text, for Quill's context. */
export function featureMapText(): string {
  return NAV_GROUPS
    .map(group => `${group.label}: ${group.items.map(i => i.label).join(', ')}`)
    .join('\n');
}

/**
 * Is this a question about where something is?
 *
 * Only the "where" shapes are matched: a question like "how do I make
 * flashcards" is a real study question and must go to the model, not be
 * answered with a location.
 */
export function isLocationQuestion(text: string): boolean {
  const t = text.toLowerCase().trim();
  return /\b(where is|where can i|where do i|how do i find|how can i find|show me where|go to|open the)\b/.test(t);
}

/**
 * The feature a location question is about, if it is about one.
 */
export function findFeature(text: string): FeatureEntry | null {
  const t = text.toLowerCase();
  // The longest label wins: "study room" before "room", "leaderboard"
  // before "board".
  const candidates = FEATURE_MAP
    .flatMap(f => [f.label.toLowerCase(), ...f.also.map(a => a.toLowerCase())])
    .sort((a, b) => b.length - a.length);

  for (const word of candidates) {
    if (t.includes(word)) {
      const entry = FEATURE_MAP.find(f =>
        f.label.toLowerCase() === word || f.also.some(a => a.toLowerCase() === word));
      if (entry) return entry;
    }
  }
  return null;
}

/** The sentence Quill says when a student asks where something is. */
export function featureLocationAnswer(feature: FeatureEntry): string {
  return `${feature.label} is in the left sidebar, under ${feature.group}.`;
}
