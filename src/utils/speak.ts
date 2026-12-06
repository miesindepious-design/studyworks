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

/** Stop any assistant speech immediately when a new wake word interrupts it. */
export function stopSpeaking() {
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
    const voices = typeof synth.getVoices === 'function' ? synth.getVoices() : [];
    const preferred = pickBestVoice(voices, 'en-US');

    for (const chunk of chunks) {
      const utterance = new SpeechSynthesisUtterance(chunk);
      utterance.rate = rate;
      utterance.pitch = 1.03;
      utterance.lang = preferred?.lang || 'en-US';
      if (preferred) utterance.voice = preferred;
      synth.speak(utterance);
    }
  } catch {
    // No speech synthesis here — the answer is still on screen.
  }
}
