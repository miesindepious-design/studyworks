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
 * Same shape as the other settings stores (see useTimerSettings) so there is
 * one way this app persists a preference.
 */

import { useCallback, useSyncExternalStore } from 'react';

export interface VoiceSettings {
  enabled: boolean;
}

export const DEFAULT_VOICE_SETTINGS: VoiceSettings = {
  enabled: false,
};

const STORAGE_KEY = 'studyworks:voiceSettings';

let cache: VoiceSettings | null = null;
const listeners = new Set<() => void>();

function readStorage(): VoiceSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<VoiceSettings>;
      return { ...DEFAULT_VOICE_SETTINGS, enabled: parsed.enabled === true };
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

export function useVoiceSettings() {
  const settings = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  const setEnabled = useCallback((enabled: boolean) => {
    write({ enabled });
  }, []);

  return { settings, setEnabled };
}
