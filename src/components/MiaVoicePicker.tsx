/**
 * Who Mia sounds like, and how fast she talks.
 *
 * Two rows of chips and a button that speaks, because the only way to choose a
 * voice is to hear it. The preview goes through the real speech path — same
 * request, same pacing rules, same player — so what is heard here is what she
 * will sound like when answering, not an approximation of it.
 *
 * The pace note is not decoration. Resampling a voice faster raises its pitch,
 * and a student who chose "Quick" and then finds her thin should know that is
 * the trade rather than a fault.
 */
import { useState } from 'react';

import { MIA_PACES, MIA_VOICES } from '../config/miaVoices';
import { useVoiceSettings } from '../hooks/useVoiceSettings';
import { speakText, stopSpeaking } from '../utils/speak';

/** Long enough to judge a voice, short enough not to be a wait. */
const SAMPLE =
  'Hi. Mia here. Think of a fraction as a slice of cake — the bottom number tells you how many slices there are.';

export function MiaVoicePicker() {
  const { settings, setVoice, setPace } = useVoiceSettings();
  const [trying, setTrying] = useState(false);
  const chosen = MIA_VOICES.find(v => v.id === settings.voice);
  const chosenPace = MIA_PACES.find(p => p.id === settings.pace);

  const preview = () => {
    stopSpeaking();
    setTrying(true);
    try {
      speakText(SAMPLE);
    } finally {
      // The player has no completion callback; this only releases the button,
      // it does not claim the audio has finished.
      window.setTimeout(() => setTrying(false), 600);
    }
  };

  return (
    <div style={{ marginTop: '1rem' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 }}>
        <label className="form-label" style={{ margin: 0 }}>Mia&rsquo;s voice</label>
        <button className="btn btn-secondary btn-sm" onClick={preview} disabled={trying}>
          {trying ? 'Speaking…' : 'Hear it'}
        </button>
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
        {MIA_VOICES.map(v => (
          <button
            key={v.id}
            type="button"
            className={`btn btn-sm ${settings.voice === v.id ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => setVoice(v.id)}
            title={`${v.id} — ${v.character}`}
          >
            {v.character}
          </button>
        ))}
      </div>

      <label className="form-label" style={{ marginTop: 10, display: 'block' }}>Pace</label>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
        {MIA_PACES.map(p => (
          <button
            key={p.id}
            type="button"
            className={`btn btn-sm ${settings.pace === p.id ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => setPace(p.id)}
          >
            {p.label}
          </button>
        ))}
      </div>

      {/* The choice is the default, not a one-off: it is stored on this
          machine and read at the moment of speaking, so it applies to every
          answer until it is changed here. Saying so is the difference between
          a preference and a guess. */}
      <p className="text-xs text-muted" style={{ marginTop: 8 }}>
        {chosen
          ? <>Mia speaks as <strong>{chosen.character}</strong> ({chosen.id}), <strong>{chosenPace?.label.toLowerCase()}</strong>, every time you open StudyWorks — until you change it here.</>
          : 'Mia uses her default voice every time you open StudyWorks.'}
      </p>

      <p className="text-xs text-muted" style={{ marginTop: 6 }}>
        Faster is also slightly higher — the voice is resampled rather than
        stretched, and there is no way to do one without the other. Unhurried is
        exactly as the model spoke it.
      </p>
    </div>
  );
}
