/**
 * pronounce.ts — the spellings the voice needs, which are not the spellings the
 * reader needs.
 *
 * "Mia" is three letters and it is also, to a speech model with no context, a
 * string of initials. Asked to say it on its own — which is exactly what
 * happens, because "Mia here." is one sentence and gets its own request — the
 * model sometimes reads it out as "em, eye, ay". The reader sees the name and
 * hears the alphabet.
 *
 * "Mya" is the same name with the ambiguity removed: no reading of those three
 * letters produces anything but "MEE-ah". So the model is handed "Mya" and the
 * screen keeps "Mia".
 *
 * This is a spelling change, not a voice change. Nothing here alters how she
 * sounds; it only stops one word being read as letters. It applies to the text
 * on its way to the voice, never to text that is displayed or stored.
 */

/**
 * Words whose written form a voice can misread, and what to hand it instead.
 *
 * Word boundaries, not plain replacement: "Miami" and "Maria" both contain the
 * letters and neither is her name. `\b` treats the apostrophe in "Mia's" as a
 * boundary, so the possessive is covered by the same rule.
 */
const RESPOKEN: [RegExp, string][] = [
  [/\bMia\b/g, 'Mya'],
];

/** The text to hand the voice, with the ambiguous spellings resolved. */
export function forSpeech(text: string): string {
  let out = text;
  for (const [pattern, replacement] of RESPOKEN) {
    out = out.replace(pattern, replacement);
  }
  return out;
}
