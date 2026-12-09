/**
 * wakePhrases.ts — did the student address Mia?
 *
 * The on-device detector answers a different question: "does this window
 * sound like the name?" It is a starter model with no speaker gate, so the
 * acoustic score proposes and the transcript disposes — the words are what
 * decide whether Mia answers.
 *
 * That makes this file the difference between "the microphone lit up and
 * nothing happened" and a reply. It used to be an exact prefix match on a
 * normalised string, which quietly dropped real wakes whenever the
 * transcriber spelled the name differently. So the name is matched against a
 * small set of spellings a transcriber actually produces, and the words in
 * front of it are allowed to be messy.
 *
 * What stays strict is the *shape*: the name at the start of the utterance,
 * either with a greeting in front of it ("hey mia") or — while tutor mode is
 * on — on its own ("mia, what is a fraction"). That is what "addressed"
 * means, and it is what keeps ordinary conversation from opening an
 * assistant. Talking *about* Mia ("I told Mia that already") is still not
 * addressing her.
 *
 * Why a spelling list instead of one edit of tolerance: "mia" is three
 * letters, and one edit of a three-letter word is half the language. "hi my",
 * "hi via", "hey min" are all one edit away, and a wake word that fires on
 * "hi my name is" is worse than no wake word at all. Four letters and up can
 * afford the tolerance; three cannot.
 */

export interface WakeMatch {
  /** The words after the name, with their original spelling intact. */
  rest: string;
  /** True when the name came on its own, with no greeting in front of it. */
  bare: boolean;
}

/**
 * Sounds a transcriber puts in front of a sentence. Allowed before the
 * greeting, and only there — "okay mia" is still not an address, because
 * nothing greets her.
 */
const FILLERS = new Set([
  'um', 'uh', 'erm', 'er', 'ah', 'oh', 'hmm', 'mm',
  'so', 'and', 'well', 'okay', 'ok', 'like', 'there',
]);

/** The greeting. "high" is the homophone a transcriber reaches for. */
const GREETINGS = new Set(['hi', 'hey', 'hello', 'hiya', 'yo', 'high']);

/**
 * How the name comes back from a transcriber. "mya" and "miya" are the two
 * phonetic spellings; "mía" is what an accented keyboard produces; "miah" is
 * a common mis-hearing of a trailing H.
 */
const NAMES = new Set(['mia', 'mya', 'miya', 'mía', 'miah', 'mias']);

/**
 * The same set minus the possessive. "Mia's coat is on the table" starts
 * with the name and is not an address, so the possessive only counts when a
 * greeting is in front of it.
 */
const BARE_NAMES = new Set(['mia', 'mya', 'miya', 'mía', 'miah']);

/** The most filler words worth stepping over before a greeting. */
const MAX_FILLERS = 2;

/**
 * After a bare name, these words mean the student is talking *about* Mia to
 * somebody else — "Mia said she would call". Only reporting verbs go here.
 * Anything wider would swallow real requests, because "Mia can you help" is
 * an address and "can" is exactly the kind of word a blocklist would catch.
 */
const REPORTING = new Set(['said', 'says', 'told']);

interface Token {
  word: string;
  start: number;
  end: number;
}

/**
 * Words with their offsets, so the request can be cut out of the original
 * string rather than rebuilt from the tokens — digits, punctuation, accents
 * and mathematical notation all survive that way.
 */
function tokenise(text: string): Token[] {
  const out: Token[] = [];
  const re = /[\p{L}\p{N}]+(?:['\u2019][\p{L}]+)*/gu;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text))) {
    out.push({
      // Apostrophes are dropped so "mia's" compares as "mias".
      word: match[0].toLowerCase().replace(/['\u2019]/g, ''),
      start: match.index,
      end: match.index + match[0].length,
    });
  }
  return out;
}

/** Levenshtein distance. Kept for the diagnostics that compare spellings. */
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
 * The address this utterance starts with, and what came after it.
 *
 * `tutorMode` decides whether the bare name counts. With tutor mode on, Mia
 * is already listening to the room, so "Mia" alone is how the student turns
 * her attention to them — and a false positive costs nothing, because the
 * relevance filter still decides whether anything gets said. With it off, the
 * name has to be greeted, or every mention of a person called Mia would wake
 * the app.
 */
export function matchWake(text: string, tutorMode = false): WakeMatch | null {
  if (!text) return null;
  const tokens = tokenise(text);

  let i = 0;
  while (i < tokens.length && i < MAX_FILLERS && FILLERS.has(tokens[i].word)) i += 1;
  if (i >= tokens.length) return null;

  const greeted = GREETINGS.has(tokens[i].word);
  if (greeted) {
    i += 1;
    // One more filler is allowed here so "hey there, Mia" is not a miss.
    if (i < tokens.length && FILLERS.has(tokens[i].word)) i += 1;
    if (i >= tokens.length) return null;
    const name = tokens[i];
    if (!NAMES.has(name.word)) return null;
    return { rest: cut(text, name.end), bare: false };
  }

  if (!tutorMode) return null;
  const name = tokens[i];
  if (!BARE_NAMES.has(name.word)) return null;
  // "Mia said she would call" is the student talking about her, not to her.
  if (i + 1 < tokens.length && REPORTING.has(tokens[i + 1].word)) return null;
  return { rest: cut(text, name.end), bare: true };
}

/** The words after the name, with leading punctuation trimmed. */
function cut(text: string, from: number): string {
  return text
    .slice(from)
    .replace(/^[\s,;:.!?\u2013\u2014-]+/, '')
    .trim();
}

/** Did the student address Mia? */
export function detectWake(text: string, tutorMode = false): boolean {
  return matchWake(text, tutorMode) !== null;
}

/** The words after the name — what the student actually asked. */
export function stripWake(text: string, tutorMode = false): string {
  const match = matchWake(text, tutorMode);
  return match ? match.rest : text.trim();
}
