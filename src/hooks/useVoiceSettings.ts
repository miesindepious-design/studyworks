/**
 * Whether the microphone is on — a device preference, not a server setting.
 *
 * Voice used to start on mount, for everybody, before they had asked for it.
 * That cost a browser permission prompt on first open, opened the browser's
 * speech service for people who never speak, and left the wake model running
 * for every user whether or not they used it. None of that is defensible in a
 * paid product, so the microphone is now off until it is turned on.
 *
 * Per device on purpose: which microphone exists, and whether the room is
 * quiet enough to use it, are properties of the machine rather than the
 * account. It is deliberately *not* tied to the tier — the paywall belongs on
 * the assistant's answers, not on whether a button remembers being pressed.
 *
 * The same store holds who she sounds like and how fast she talks, for the same
 * reason: both are about this machine's speakers and this student's ear, not
 * about the account. They are resolved here rather than at the call site so
 * that the player never has to know about pace ids or voice lists.
 *
 * Same shape as the other settings stores (see useTimerSettings) so there is
 * one way this app persists a preference.
 */

import { useCallback, useSyncExternalStore } from 'react';

import {
  DEFAULT_MIA_PACE, DEFAULT_MIA_VOICE,
  isKnownPace, rateForPace, voiceForId,
} from '../config/miaVoices';

export interface VoiceSettings {
  enabled: boolean;
  /** A `MIA_VOICES` id. Stored as an id so a renamed voice is still readable. */
  voice: string;
  /** A `MIA_PACES` id. */
  pace: string;
}

export const DEFAULT_VOICE_SETTINGS: VoiceSettings = {
  enabled: false,
  voice: DEFAULT_MIA_VOICE,
  pace: DEFAULT_MIA_PACE,
};

const STORAGE_KEY = 'studyworks:voiceSettings';

let cache: VoiceSettings | null = null;
const listeners = new Set<() => void>();

function readStorage(): VoiceSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<VoiceSettings>;
      return {
        enabled: parsed.enabled === true,
        // An unknown id means the stored value predates this list, or the list
        // changed under it. Fall back rather than send a name the API rejects.
        voice: voiceForId(parsed.voice) ?? DEFAULT_MIA_VOICE,
        pace: isKnownPace(parsed.pace) ? parsed.pace! : DEFAULT_MIA_PACE,
      };
    }
  } catch {
    /* private mode, corrupt value — fall through to the default */
  }
  return DEFAULT_VOICE_SETTINGS;
}

function getSnapshot(): VoiceSettings {
  if (cache === null) cache = readStorage();
  return cache;
}

function getServerSnapshot(): VoiceSettings {
  return DEFAULT_VOICE_SETTINGS;
}

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange);

  const onStorage = (e: StorageEvent) => {
    if (e.key !== STORAGE_KEY) return;
    cache = null;
    onChange();
  };
  window.addEventListener('storage', onStorage);

  return () => {
    listeners.delete(onChange);
    window.removeEventListener('storage', onStorage);
  };
}

function write(next: VoiceSettings) {
  cache = next;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    /* private mode / quota — the choice just will not survive a reload */
  }
  listeners.forEach(l => l());
}

/** The stored choice, for callers that are not React components. */
export function readVoiceSettings(): VoiceSettings {
  return getSnapshot();
}

/**
 * The choice as the player needs it: a voice name and a multiplier.
 *
 * Kept next to the store so that a component and the speech path cannot
 * disagree about what "brisk" means.
 */
export function resolvedVoice(settings: VoiceSettings = getSnapshot()): {
  voice: string | undefined;
  rate: number;
} {
  return { voice: voiceForId(settings.voice), rate: rateForPace(settings.pace) };
}

export function useVoiceSettings() {
  const settings = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  const setEnabled = useCallback((enabled: boolean) => {
    write({ ...getSnapshot(), enabled });
  }, []);

  const setVoice = useCallback((voice: string) => {
    write({ ...getSnapshot(), voice: voiceForId(voice) ?? DEFAULT_MIA_VOICE });
  }, []);

  const setPace = useCallback((pace: string) => {
    write({ ...getSnapshot(), pace });
  }, []);

  return { settings, setEnabled, setVoice, setPace };
}
