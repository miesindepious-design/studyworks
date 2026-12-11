/**
 * The store is small, but it decides two things a student will notice: who is
 * speaking and how fast. The rules worth pinning:
 *
 *   - a stored id the list no longer has must fall back, never be sent to the
 *     API — an unknown voice name is a 400, and a 400 here is a silent fall to
 *     the browser voice rather than an error anyone sees;
 *   - a pace the list no longer has must fall back to the *default* pace, not
 *     to 1, so a corrupt setting cannot quietly undo the choice;
 *   - turning the microphone on must not reset the voice.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_MIA_PACE, DEFAULT_MIA_VOICE, rateForPace, voiceForId } from '../config/miaVoices';

const KEY = 'studyworks:voiceSettings';

/** A store with no module cache behind it, so a read is a real read. */
async function freshStore() {
  vi.resetModules();
  return await import('./useVoiceSettings');
}

beforeEach(() => {
  localStorage.clear();
});

describe('useVoiceSettings store', () => {
  it('starts on the warm voice at the pace that was asked for', async () => {
    const store = await freshStore();
    const settings = store.readVoiceSettings();

    expect(settings.voice).toBe(DEFAULT_MIA_VOICE);
    expect(settings.pace).toBe(DEFAULT_MIA_PACE);
    expect(settings.enabled).toBe(false);

    // Resolved, not raw: the player wants a name and a multiplier.
    expect(store.resolvedVoice(settings)).toEqual({ voice: 'Sulafat', rate: 1.06 });
  });

  it('reads back what was stored', async () => {
    localStorage.setItem(KEY, JSON.stringify({ enabled: true, voice: 'Zephyr', pace: 'quick' }));
    const store = await freshStore();

    expect(store.readVoiceSettings()).toEqual({ enabled: true, voice: 'Zephyr', pace: 'quick' });
    expect(store.resolvedVoice().rate).toBe(1.12);
  });

  it('falls back when the stored voice no longer exists', async () => {
    // A voice removed from the list would otherwise be sent verbatim and
    // rejected by the API, which looks like a broken microphone.
    localStorage.setItem(KEY, JSON.stringify({ voice: 'Sola', pace: 'brisk' }));
    const store = await freshStore();

    expect(store.readVoiceSettings().voice).toBe(DEFAULT_MIA_VOICE);
    expect(store.resolvedVoice().voice).toBe('Sulafat');
  });

  it('falls back to the default pace, not to unchanged, when the id is unknown', async () => {
    localStorage.setItem(KEY, JSON.stringify({ voice: 'Sulafat', pace: 'sprinting' }));
    const store = await freshStore();

    expect(store.readVoiceSettings().pace).toBe(DEFAULT_MIA_PACE);
    expect(store.resolvedVoice().rate).toBe(rateForPace(DEFAULT_MIA_PACE));
  });

  it('survives a corrupt value', async () => {
    localStorage.setItem(KEY, 'not json');
    const store = await freshStore();
    expect(store.readVoiceSettings().voice).toBe(DEFAULT_MIA_VOICE);
  });
});

describe('voice and pace ids', () => {
  it('maps a known id to the name the API expects', () => {
    expect(voiceForId('Sadachbia')).toBe('Sadachbia');
    expect(voiceForId('Sola')).toBeUndefined();
    expect(voiceForId(undefined)).toBeUndefined();
  });

  it('offers an unhurried pace that is exactly as the model spoke it', () => {
    expect(rateForPace('unhurried')).toBe(1);
  });

  it('never returns a rate of 1 for an unknown pace', () => {
    // Falling back to 1 would silently undo a choice the student made.
    expect(rateForPace('nonsense')).toBeGreaterThan(1);
  });
});
