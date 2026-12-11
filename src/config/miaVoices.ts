/**
 * miaVoices.ts — who Mia sounds like, and how fast she talks.
 *
 * These are Gemini's prebuilt speech voices. The character word next to each is
 * the API's own one-word description, which is the only reliable guide to how a
 * voice sounds without hearing it.
 *
 * Sulafat is the default because the app is a tutor rather than a narrator: a
 * student who is stuck needs warm and unhurried, not bright and quick. The
 * others are here because which of those is right is a matter of taste, and a
 * student who finds her flat should be able to change one chip instead of
 * asking for a build. Sulafat is the only one the API calls "warm"; Sadachbia
 * ("lively") and Achird ("friendly") are the ones nearest the cheerful end.
 *
 * There is no voice called "Sola" in this set — the API rejects a voice name it
 * does not know, which would be a silent fall back to the browser voice rather
 * than an error anyone notices. Only names from the published list belong here.
 */
export interface MiaVoice {
  /** The `voiceName` sent to the API. */
  id: string;
  /** How the API describes it, and so how it is offered on screen. */
  character: string;
}

export const MIA_VOICES: MiaVoice[] = [
  { id: 'Sulafat', character: 'warm' },
  { id: 'Sadachbia', character: 'lively' },
  { id: 'Achird', character: 'friendly' },
  { id: 'Aoede', character: 'breezy' },
  { id: 'Zephyr', character: 'bright' },
  { id: 'Vindemiatrix', character: 'gentle' },
];

export const DEFAULT_MIA_VOICE = 'Sulafat';

/**
 * How fast she talks.
 *
 * The speech API has no numeric rate parameter — the only way to ask for a
 * faster delivery in the request is a style string, and that changes the voice
 * rather than the speed. So pace is applied at playback, by resampling the
 * rendered line.
 *
 * That has one honest consequence: resampling a voice faster also raises its
 * pitch, because Web Audio cannot stretch time without it. At these values the
 * shift is under a semitone and reads as "brighter", which is close enough to
 * "more cheerful" to be a feature — but it is a shift, and it is why the
 * default is the smallest step rather than the largest.
 */
export interface MiaPace {
  id: string;
  label: string;
  /** Multiplier on the rendered line. 1 is exactly as the model spoke it. */
  rate: number;
}

export const MIA_PACES: MiaPace[] = [
  { id: 'unhurried', label: 'Unhurried', rate: 1 },
  { id: 'brisk', label: 'Brisk', rate: 1.06 },
  { id: 'quick', label: 'Quick', rate: 1.12 },
];

export const DEFAULT_MIA_PACE = 'brisk';

/** The multiplier for a pace id, falling back to the default rather than 1. */
export function rateForPace(id: string | null | undefined): number {
  return MIA_PACES.find(p => p.id === id)?.rate ?? MIA_PACES.find(p => p.id === DEFAULT_MIA_PACE)!.rate;
}

export function isKnownPace(id: string | null | undefined): boolean {
  return MIA_PACES.some(p => p.id === id);
}

/** The voice name to ask for, or undefined to let the server choose. */
export function voiceForId(id: string | null | undefined): string | undefined {
  const known = MIA_VOICES.find(v => v.id === id);
  return known ? known.id : undefined;
}
