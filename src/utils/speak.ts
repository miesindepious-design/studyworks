/**
 * Shared speech output for the tutor and Copilot.
 *
 * Every assistant uses the same natural, female-preferred voice and speaks in
 * sentence-sized chunks. Starting a new reply interrupts the previous one so
 * the app never talks over the student's latest request.
 */
import { pickBestVoice, splitForSpeech, stripEmoji } from './speech';
import type { WakeTarget } from '../hooks/useQuillVoice';

/** A short, personal spoken acknowledgement for a wake word. */
export function personalGreeting(userName: string, target: WakeTarget): string {
  const firstName = userName.trim().split(/\s+/)[0] || 'there';
  const assistant = target === 'tutor' ? 'Quill' : 'Copilot';
  return `Hi ${firstName}. ${assistant} here. How can I help you?`;
}

/**
 * Which reply is current.
 *
 * Voices load asynchronously, so the first sentence of a session is often
 * spoken a few hundred milliseconds late. If a second reply arrives in that
 * window, the first must be dropped rather than read out on top of it.
 */
let generation = 0;

/** Stop any assistant speech immediately when a new wake word interrupts it. */
export function stopSpeaking() {
  generation += 1;
  if (typeof window === 'undefined') return;
  try {
    window.speechSynthesis?.cancel();
  } catch {
    // Speech synthesis is unavailable; there is nothing to interrupt.
  }
}

/** Remove formatting that sounds wrong when read literally. */
function cleanForSpeech(text: string): string {
  return stripEmoji(text)
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s*[-+*]\s+/gm, '')
    .replace(/^\s*\d+[.)]\s+/gm, '')
    .replace(/[*_`>#]/g, '')
    .trim();
}

export function speakText(text: string, rate = 0.98) {
  if (!text || typeof window === 'undefined') return;
  try {
    const synth = window.speechSynthesis;
    if (!synth) return;
    const chunks = splitForSpeech(cleanForSpeech(text));
    if (!chunks.length) return;

    // The latest answer wins; never queue it behind an older monologue.
    synth.cancel();
    const mine = ++generation;

    const say = (voices: SpeechSynthesisVoice[]) => {
      if (mine !== generation) return;
      const preferred = pickBestVoice(voices, 'en-US');
      for (const chunk of chunks) {
        const utterance = new SpeechSynthesisUtterance(chunk);
        utterance.rate = rate;
        utterance.pitch = 1.03;
        utterance.lang = preferred?.lang || 'en-US';
        if (preferred) utterance.voice = preferred;
        synth.speak(utterance);
      }
    };

    const voices = typeof synth.getVoices === 'function' ? synth.getVoices() : [];
    if (voices.length) {
      say(voices);
      return;
    }

    // Chromium fills the voice list asynchronously: the first getVoices()
    // after a load is an empty array, and speaking with no voice picked can
    // come out silent. That is one of the ways a wake word "gets a response"
    // and the student still hears nothing — the very first greeting of a
    // session is exactly the call that hits this.
    let settled = false;
    const settle = () => {
      if (settled) return;
      settled = true;
      try { synth.removeEventListener?.('voiceschanged', settle); } catch {}
      say(typeof synth.getVoices === 'function' ? synth.getVoices() : []);
    };
    try { synth.addEventListener?.('voiceschanged', settle); } catch {}
    // If the list never arrives, speak anyway: the platform default may work,
    // and waiting for ever would be a worse silence than a plain voice.
    window.setTimeout(settle, 400);
  } catch {
    // No speech synthesis here — the answer is still on screen.
  }
}
