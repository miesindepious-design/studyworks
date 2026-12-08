/**
 * wakePhrases.ts — did the student address the assistant?
 *
 * The on-device detector answers a different question: "does this window
 * sound like the phrase?" It is a starter model with no speaker gate, and its
 * own cross-validation puts other-voice false wakes at 32%. So the acoustic
 * score proposes and the transcript disposes — the words are what decide
 * whether an assistant answers.
 *
 * That makes this file the difference between "the microphone lit up and
 * nothing happened" and a reply. It used to be an exact prefix match on a
 * normalised string, which quietly dropped real wakes whenever the
 * transcriber spelled the name differently:
 *
 *   Hi Quill      → matched
 *   Hey Quill     → matched (the model was trained on this one)
 *   High Quill    → dropped
 *   Hi Quil       → dropped
 *   Hi Q          → dropped
 *   um, hi quill  → dropped
 *
 * Every one of those is the same two syllables. A student who says the wake
 * word and gets silence concludes the feature is broken, and they are right
 * to: the app heard them and then discarded it over a spelling.
 *
 * What stays strict is the *shape*: a greeting followed by the name, at the
 * start of the utterance. That is what "addressed" means, and it is what
 * keeps ordinary conversation — and talk *about* the wake word — from opening
 * an assistant. "Quill" alone is still not a wake word: the name is a common
 * noun and the app should not spring to life because somebody mentioned a
 * quill.
 */

/** Which assistant a wake phrase asks for. */
export type WakeTarget = 'assistant' | 'tutor';

export interface WakeMatch {
  target: WakeTarget;
  /** The words after the name, with their original spelling intact. */
  rest: string;
}

/**
 * Sounds a transcriber puts in front of a sentence. Allowed before the
 * greeting, and only there — "okay quill" is still not a wake word, because
 * nothing greets the assistant.
 */
const FILLERS = new Set([
  'um', 'uh', 'erm', 'er', 'ah', 'oh', 'hmm', 'mm',
  'so', 'and', 'well', 'okay', 'ok', 'like', 'there',
]);

/**
 * The greeting. "high" is here because it is the homophone a transcriber
 * reaches for when the student says "Hi" and the model hears an H.
 */
const GREETINGS = new Set(['hi', 'hey', 'hello', 'hiya', 'yo', 'high']);

/** The most filler words worth stepping over before a greeting. */
const MAX_FILLERS = 2;

interface Token {
  word: string;
  start: number;
  end: number;
}

/**
 * Words with their offsets, so the question can be cut out of the original
 * string rather than rebuilt from the tokens — digits, punctuation, accents
 * and mathematical notation all survive that way.
 */
function tokenise(text: string): Token[] {
  const out: Token[] = [];
  const re = /[\p{L}\p{N}]+(?:['\u2019][\p{L}]+)*/gu;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text))) {
    out.push({
      // Apostrophes are dropped so "quill's" compares as "quills".
      word: match[0].toLowerCase().replace(/['\u2019]/g, ''),
      start: match.index,
      end: match.index + match[0].length,
    });
  }
  return out;
}

/** Levenshtein distance, for the one spelling slip a name can survive. */
export function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + cost);
    }
    previous = current;
  }
  return previous[b.length];
}

/**
 * Does this word name the assistant?
 *
 * One edit is tolerated, which covers the transcriber's habits: "quil",
 * "quills", "quill's", "quilk". "q" is accepted on its own because "Hi Q" is
 * how a three-syllable name often comes back.
 */
function isName(word: string, name: 'quill' | 'tutor'): boolean {
  if (word === name) return true;
  if (name === 'quill' && word === 'q') return true;
  // A four-letter word one edit away from "quill" is "quil"/"qill" — still the
  // name. Anything shorter is a different word.
  if (word.length < name.length - 1) return false;
  return editDistance(word, name) <= 1;
}

/**
 * The wake phrase this utterance starts with, and what came after it.
 *
 * Returns null when the student is not addressing an assistant. The tutor is
 * only reachable while its page is open, so the two never answer over each
 * other.
 */
export function matchWake(text: string, tutorActive = false): WakeMatch | null {
  if (!text) return null;
  const tokens = tokenise(text);

  let i = 0;
  while (i < tokens.length && i < MAX_FILLERS && FILLERS.has(tokens[i].word)) i += 1;
  if (i >= tokens.length) return null;
  if (!GREETINGS.has(tokens[i].word)) return null;
  i += 1;
  // One more filler is allowed here so "hey there, Quill" is not a miss. It
  // cannot be "okay Quill": that has no greeting in front of it, and the
  // greeting is what makes it an address rather than a mention.
  if (i < tokens.length && FILLERS.has(tokens[i].word)) i += 1;
  if (i >= tokens.length) return null;

  const name = tokens[i];
  const target: WakeTarget | null = isName(name.word, 'quill')
    ? 'assistant'
    : tutorActive && isName(name.word, 'tutor')
      ? 'tutor'
      : null;
  if (!target) return null;

  // Cut from the original string so the question keeps its own spelling.
  const rest = text
    .slice(name.end)
    .replace(/^[\s,;:.!?\u2013\u2014-]+/, '')
    .trim();
  return { target, rest };
}

/** Which assistant should answer, if the student addressed one. */
export function detectWake(text: string, tutorActive = false): WakeTarget | null {
  return matchWake(text, tutorActive)?.target ?? null;
}

/** The words after the wake phrase — what the student actually asked. */
export function stripWake(text: string, tutorActive = false): string {
  const match = matchWake(text, tutorActive);
  return match ? match.rest : text.trim();
}
