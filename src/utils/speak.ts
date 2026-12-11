/**
 * Shared speech output for Mia.
 *
 * One assistant, one voice: the tutor, the app guide and tutor mode all speak
 * with the same voice and in sentence-sized chunks. Starting a new reply
 * interrupts the previous one so she never talks over the student's latest
 * request.
 *
 * There are two ways to speak, and the order matters:
 *
 *   The model first. Gemini's speech model sounds like a person, and it is
 *   the only way to get that sound here: `speechSynthesis` can only use the
 *   voices installed on the machine, and a stock Windows install has the
 *   legacy SAPI set and nothing else. That is why the app used to read
 *   answers in Microsoft Hazel.
 *
 *   The browser voice second. It needs no key, no network and no download,
 *   so it is the correct answer whenever the model cannot speak — a
 *   free-tier throttle, an offline laptop, a key that was never added. A
 *   worse voice is a disappointment; silence is a bug.
 */
import {
  BROWSER_CHUNK_MAX, MODEL_CHUNK_MAX,
  pickBestVoice, splitForSpeech, stripEmoji,
} from './speech';
import { forSpeech } from '../audio/pronounce';
import { speakWithModel, stopModelSpeech } from '../audio/tts';
import { readVoiceSettings, resolvedVoice } from '../hooks/useVoiceSettings';

/** A short, personal spoken acknowledgement for a wake word. */
export function personalGreeting(userName: string): string {
  const firstName = userName.trim().split(/\s+/)[0] || 'there';
  return `Hi ${firstName}. Mia here. How can I help you?`;
}

/**
 * Which reply is current.
 *
 * Both paths are asynchronous — voices load late, and a sentence has to be
 * rendered before it can be played — so the first sentence of a session is
 * often spoken a few hundred milliseconds after it was requested. If a second
 * reply arrives in that window, the first must be dropped rather than read
 * out on top of it.
 */
let generation = 0;

/** Stop any assistant speech immediately when a new wake word interrupts it. */
export function stopSpeaking() {
  generation += 1;
  stopModelSpeech();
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

/**
 * Read the chunks with whatever voice the machine has.
 *
 * Only reached when the model could not speak, so this must work with no
 * network and no key — which it does, because it is the same code path the
 * app had before the model existed.
 */
function speakWithBrowser(chunks: string[], rate: number, current: () => boolean): void {
  try {
    const synth = window.speechSynthesis;
    if (!synth) return;

    const say = (voices: SpeechSynthesisVoice[]) => {
      if (!current()) return;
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

export function speakText(text: string, rate = 0.98) {
  if (!text || typeof window === 'undefined') return;

  // `forSpeech` last, so the markdown and emoji stripping above cannot
  // reassemble anything it was meant to fix. It only respells words the voice
  // would misread — the screen keeps the real spelling.
  const clean = forSpeech(cleanForSpeech(text));

  // Who she sounds like and how fast she talks are device preferences, read at
  // the moment of speaking so a change in Settings applies to the next
  // sentence rather than to the next launch.
  const { voice, rate: pace } = resolvedVoice(readVoiceSettings());

  // The model gets whole sentences: its ceiling is high enough that a normal
  // sentence is never broken at a comma, so the pacing inside it is the
  // model's own rather than several fragments stitched together with gaps.
  const chunks = splitForSpeech(clean, MODEL_CHUNK_MAX);
  if (!chunks.length) return;

  // The latest answer wins; never queue it behind an older monologue.
  const mine = ++generation;
  const current = () => mine === generation;

  stopModelSpeech();
  try { window.speechSynthesis?.cancel(); } catch {}

  void speakWithModel(chunks, { voice, rate: pace })
    .then((spoke) => {
      if (!current()) return;
      // Nothing was audible, so nothing has been lost by starting over in the
      // browser's voice — and that voice has a lower ceiling, so it gets its
      // own chunks rather than inheriting the model's longer ones. It also
      // takes the pace, so a student who chose "Quick" does not get a slow
      // reading just because the model was busy.
      if (!spoke) {
        speakWithBrowser(splitForSpeech(clean, BROWSER_CHUNK_MAX), rate * pace, current);
      }
    })
    .catch(() => {
      if (current()) {
        speakWithBrowser(splitForSpeech(clean, BROWSER_CHUNK_MAX), rate * pace, current);
      }
    });
}
