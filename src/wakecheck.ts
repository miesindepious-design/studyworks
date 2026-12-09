/**
 * The only measurement that counts: the real detector, on labelled clips.
 *
 * The Python scorer trims a clip to its speech and maxes over every window.
 * The detector does neither — it gates the newest 1.7 s and scores ONE vector
 * from the loudest 1.48 s. On the same audio the two disagree by a mile, so
 * every number in this project comes from here.
 */
import { createWakeDetector, type WakeWordDetector } from './audio/wakeWord';

interface Label { label: string; text: string; voice: string }
type Labels = Record<string, Label>;

/** 16-bit PCM mono WAV → float samples. */
function decodeWav(buffer: ArrayBuffer): Float32Array {
  const view = new DataView(buffer);
  const rate = view.getUint32(24, true);
  const channels = view.getUint16(22, true);
  const bits = view.getUint16(34, true);

  let at = 12;
  let dataAt = -1;
  let dataLen = 0;
  while (at + 8 <= buffer.byteLength) {
    const id = String.fromCharCode(
      view.getUint8(at), view.getUint8(at + 1), view.getUint8(at + 2), view.getUint8(at + 3),
    );
    const size = view.getUint32(at + 4, true);
    if (id === 'data') { dataAt = at + 8; dataLen = size; break; }
    at += 8 + size + (size % 2);
  }
  if (dataAt < 0) throw new Error('no data chunk');
  if (bits !== 16) throw new Error(`unexpected bit depth ${bits}`);
  // The benchmark is written at the detector's own rate; a resample here would
  // be a second place for the measurement to go wrong.
  if (rate !== 16_000) throw new Error(`unexpected sample rate ${rate}`);

  const frames = Math.floor(dataLen / (2 * channels));
  const out = new Float32Array(frames);
  for (let i = 0; i < frames; i++) {
    out[i] = view.getInt16(dataAt + i * 2 * channels, true) / 32768;
  }
  return out;
}

/**
 * Room tone, seeded.
 *
 * Digital zeros are not silence to a mel spectrogram — this family of model
 * answers about 0.93 to them, and to real room tone as well. Seeded so two
 * runs of the same comparison measure the model and not the noise.
 */
function roomTone(seconds: number, seed = 12345): Float32Array {
  const n = Math.round(seconds * 16_000);
  const out = new Float32Array(n);
  const amp = Math.pow(10, -52 / 20) * Math.SQRT2;
  let x = seed;
  for (let i = 0; i < n; i++) {
    x = (x * 1103515245 + 12345) & 0x7fffffff;
    out[i] = ((x / 0x7fffffff) * 2 - 1) * amp;
  }
  return out;
}

interface Row { peak: number; fires: number }

/** Push a clip through the detector at its real 10 Hz cadence. */
async function scoreClip(detector: WakeWordDetector, samples: Float32Array): Promise<Row> {
  detector.reset();
  const tone = roomTone(1.2);
  const audio = new Float32Array(tone.length + samples.length);
  audio.set(tone, 0);
  audio.set(samples, tone.length);

  let peak = 0;
  let fires = 0;
  let clock = 0;
  for (let i = 0; i < audio.length; i += 1600) {
    detector.push(audio.subarray(i, Math.min(i + 1600, audio.length)));
    clock += 100;
    const score = await detector.analyse(clock);
    if (score.phrase > peak) peak = score.phrase;
    if (score.fired) fires += 1;
  }
  return { peak, fires };
}

export async function run() {
  try {
    const labels: Labels = await (await fetch('/wake-samples/labels.json')).json();
    const detector = await createWakeDetector({ basePath: '/' });
    const names = Object.keys(labels).sort();
    const rows: Record<string, Row & { label: string }> = {};

    for (const name of names) {
      const res = await fetch(`/wake-samples/${name}`);
      const samples = decodeWav(await res.arrayBuffer());
      const row = await scoreClip(detector, samples);
      rows[name] = { ...row, label: labels[name].label };
    }
    detector.close();

    const by: Record<string, { n: number; fired: number; peaks: number[] }> = {};
    for (const row of Object.values(rows)) {
      const b = (by[row.label] ||= { n: 0, fired: 0, peaks: [] });
      b.n += 1;
      if (row.fires > 0) b.fired += 1;
      b.peaks.push(Number(row.peak.toFixed(3)));
    }
    (window as any).__wakeResults = { names, rows, by, phrase: detector.phrase };
  } catch (err: any) {
    (window as any).__wakeResults = { error: String(err?.message || err) };
  }
}

void run();
