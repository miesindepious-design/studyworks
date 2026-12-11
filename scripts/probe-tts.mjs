/**
 * scripts/probe-tts.mjs
 *
 * Ask the speech model the questions the ear cannot answer reliably: is this
 * the same voice, is it saying the name or spelling it, and is it faster.
 *
 * Three measurements, all from the returned audio itself:
 *
 *   seconds per character — a tempo proxy. Spelled-out "M I A" is roughly
 *                          three times the audio of the spoken name, so this
 *                          shows a spelling bug without listening.
 *   mean pitch (F0)      — brightness. A voice that lost its warmth usually
 *                          reads as a higher, flatter mean.
 *   pitch variation      — liveliness. Cheerful speech swings more.
 *
 * Usage:
 *   node scripts/probe-tts.mjs                 # default matrix
 *   node scripts/probe-tts.mjs --voices        # does this voice name exist
 *
 * Reads AI_API_KEY from server/.env.
 */
import { readFileSync, writeFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function apiKey() {
  const env = readFileSync(resolve(root, 'server/.env'), 'utf8');
  const line = env.split(/\r?\n/).find(l => /^AI_API_KEY=/.test(l));
  if (!line) throw new Error('AI_API_KEY not found in server/.env');
  return line.slice('AI_API_KEY='.length).trim().replace(/^["']|["']$/g, '');
}

const KEY = apiKey();

async function speak({ model, voice, text }) {
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${KEY}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text }] }],
        generationConfig: {
          responseModalities: ['AUDIO'],
          speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } },
        },
      }),
    },
  );
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    return { error: `${res.status}: ${body?.error?.message ?? res.statusText}` };
  }
  const part = (body?.candidates?.[0]?.content?.parts ?? []).find(p => p?.inlineData?.data);
  if (!part) return { error: 'no audio returned' };
  return { bytes: Buffer.from(part.inlineData.data, 'base64'), mime: part.inlineData.mimeType };
}

/** The 16-bit mono samples and rate, from either a WAV container or bare PCM. */
function decode(bytes, mime) {
  if (bytes.toString('ascii', 0, 4) !== 'RIFF') {
    const rate = Number(/rate=(\d+)/.exec(mime ?? '')?.[1] ?? 24000);
    return { samples: int16(bytes, 0), rate };
  }
  let offset = 12, rate = 24000, channels = 1, start = -1, length = 0;
  while (offset + 8 <= bytes.length) {
    const id = bytes.toString('ascii', offset, offset + 4);
    const size = bytes.readUInt32LE(offset + 4);
    const body = offset + 8;
    if (id === 'fmt ') {
      channels = bytes.readUInt16LE(body + 2);
      rate = bytes.readUInt32LE(body + 4);
    } else if (id === 'data') {
      start = body;
      length = Math.min(size, bytes.length - body);
      break;
    }
    offset = body + size + (size % 2);
  }
  if (start < 0) throw new Error('no data chunk');
  const samples = int16(bytes.subarray(start, start + length), channels);
  return { samples, rate };
}

/** Interleaved 16-bit little-endian → mono floats, folded across channels. */
function int16(buf, channels) {
  const frames = Math.floor(buf.length / (2 * channels));
  const out = new Float32Array(frames);
  for (let i = 0; i < frames; i += 1) {
    let sum = 0;
    for (let c = 0; c < channels; c += 1) sum += buf.readInt16LE((i * channels + c) * 2);
    out[i] = sum / channels / 32768;
  }
  return out;
}

/**
 * Mean and spread of the fundamental, by autocorrelation.
 *
 * Good enough to tell one voice from another and to tell liveliness from
 * monotone; not a substitute for listening.
 */
function pitch({ samples, rate }) {
  const frame = Math.round(rate * 0.04);
  const hop = Math.round(rate * 0.02);
  const minLag = Math.floor(rate / 400);
  const maxLag = Math.floor(rate / 70);
  const found = [];

  for (let start = 0; start + frame < samples.length; start += hop) {
    let energy = 0;
    for (let i = 0; i < frame; i += 1) energy += samples[start + i] ** 2;
    if (energy / frame < 1e-4) continue; // unvoiced or silence

    let best = 0, bestLag = 0;
    for (let lag = minLag; lag <= maxLag; lag += 1) {
      let sum = 0;
      for (let i = 0; i < frame - lag; i += 1) sum += samples[start + i] * samples[start + i + lag];
      const norm = sum / (frame - lag);
      if (norm > best) { best = norm; bestLag = lag; }
    }
    if (bestLag && best / (energy / frame) > 0.3) found.push(rate / bestLag);
  }

  if (found.length < 3) return null;
  found.sort((a, b) => a - b);
  // Drop the extreme deciles: octave errors at the edges are not the voice.
  const trimmed = found.slice(Math.floor(found.length * 0.1), Math.ceil(found.length * 0.9));
  const mean = trimmed.reduce((a, b) => a + b, 0) / trimmed.length;
  const sd = Math.sqrt(trimmed.reduce((a, b) => a + (b - mean) ** 2, 0) / trimmed.length);
  return { mean, sd, voiced: found.length };
}

const rows = [];

async function measure(label, opts) {
  const got = await speak(opts);
  if (got.error) {
    rows.push({ label, voice: opts.voice, model: opts.model, note: got.error });
    return;
  }
  const audio = decode(got.bytes, got.mime);
  const seconds = audio.samples.length / audio.rate;
  const p = pitch(audio);
  rows.push({
    label,
    voice: opts.voice,
    model: opts.model.replace('gemini-3.8-flash-', ''),
    seconds: +seconds.toFixed(2),
    perChar: +(seconds / opts.text.length).toFixed(3),
    hz: p ? Math.round(p.mean) : null,
    swing: p ? Math.round(p.sd) : null,
  });
  console.log(`· ${label.padEnd(34)} ${seconds.toFixed(2)}s  ${p ? Math.round(p.mean) + 'Hz' : '—'}`);
}

const TTS = 'gemini-3.8-flash-tts';
const LITE = 'gemini-3.8-flash-lite-tts';

// 1. Is the name being spelled out? "Mya" is unambiguous, so the difference in
//    seconds-per-character between the two spellings is the tell.
await measure('name: "Mia here."', { model: TTS, voice: 'Sulafat', text: 'Mia here.' });
await measure('name: "Mya here."', { model: TTS, voice: 'Sulafat', text: 'Mya here.' });
await measure('name in a full greeting', {
  model: TTS, voice: 'Sulafat', text: 'Hi Sam. Mia here. How can I help you?',
});

// 2. Is the lite model a different voice? It is the fallback, so if it sounds
//    unlike Sulafat then a throttled key silently changes who is speaking.
const line = 'Think of a fraction as a slice of a cake, and the bottom number tells you how many slices there are.';
await measure('primary vs lite (line)', { model: TTS, voice: 'Sulafat', text: line });
await measure('primary vs lite (line)', { model: LITE, voice: 'Sulafat', text: line });

console.log('\n' + JSON.stringify(rows, null, 1));
writeFileSync(resolve(root, 'probe-tts.json'), JSON.stringify(rows, null, 1));
