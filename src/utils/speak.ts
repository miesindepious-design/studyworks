/**
 * Say something out loud.
 *
 * Used by the voice assistant and the tutor, so the answers come back the
 * same way whichever way the student asked.
 */
export function speakText(text: string, rate = 1.03) {
  if (!text || typeof window === 'undefined') return;
  try {
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.rate = rate;
    utterance.lang = 'en-US';
    window.speechSynthesis.speak(utterance);
  } catch {
    // No speech synthesis here — the answer is still on screen.
  }
}
