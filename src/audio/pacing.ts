/**
 * pacing.ts — how long the silence is between two spoken lines.
 *
 * Nothing here can change how a sentence sounds. A gap is applied *between*
 * rendered lines, so every sample the model returned is played untouched; the
 * only thing that varies is the silence after it.
 *
 * Why vary at all: a flat gap is the most mechanical thing about a synthesised
 * voice. When every join is exactly the same length, a comma gets the same
 * breath as a full stop, and a one-word "Right." gets as much air as the
 * paragraph that follows it. Nobody speaks like that — a person barely pauses
 * at a comma and comes to rest at the end of a thought.
 *
 * The ceiling is the beat the student approved, so every rule below returns
 * something at or under it. This work can only ever make a join shorter than
 * the version that already sounded right; it can never make one longer.
 */
export const MAX_PAUSE_S = 0.18;

/** A clause join. The sentence is still going; this is a breath, not a stop. */
const CLAUSE_PAUSE_S = 0.06;

/** A dash or an ellipsis — held longer than a comma, released before a stop. */
const HELD_PAUSE_S = 0.11;

/** A heading, a list label, or a line that ended without punctuation at all. */
const FRAGMENT_PAUSE_S = 0.09;

/** A line of three words or fewer is already over; do not linger on it. */
const SHORT_LINE_PAUSE_S = 0.12;
const SHORT_LINE_WORDS = 3;

/** Trailing closers belong to the sentence, not to the sound that ends it. */
const TRAILING_CLOSERS = /["'”’)\]]+$/;

/** The last character that carries the pause, or '' for a blank line. */
function finalMark(line: string): string {
  const text = line.trim().replace(TRAILING_CLOSERS, '').trimEnd();
  return text ? text[text.length - 1] : '';
}

/**
 * The silence to leave after this line, in seconds.
 *
 * Called with the line that has just finished, not the one about to start: the
 * pause belongs to the end of what was said.
 */
export function pauseAfter(line: string): number {
  const mark = finalMark(line);

  // A comma, semicolon or colon ends a phrase, not a thought.
  if (mark === ',' || mark === ';' || mark === ':') return CLAUSE_PAUSE_S;

  // A dash or ellipsis is a held breath — between a comma and a full stop.
  if (mark === '—' || mark === '–' || mark === '…') return HELD_PAUSE_S;

  // A question or an exclamation is a real boundary and always gets the full
  // beat: the student is being asked something, or being told something.
  if (mark === '?' || mark === '!') return MAX_PAUSE_S;

  if (mark === '.') {
    // "Right." "Yes." "So." — the line is already over, and a person is
    // already moving on to the next one.
    const words = line.trim().split(/\s+/).filter(Boolean).length;
    return words <= SHORT_LINE_WORDS ? SHORT_LINE_PAUSE_S : MAX_PAUSE_S;
  }

  // No terminal punctuation: a heading, a bullet label, a fragment.
  return FRAGMENT_PAUSE_S;
}
