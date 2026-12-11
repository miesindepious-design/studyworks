/**
 * The speaker, as a client of the key pool.
 *
 * Speech out is the mirror of speech in, and it must not repeat the mistake
 * the transcriber made: a bare fetch with one key, one attempt, and every
 * failure reported identically. These pin the three things that matter:
 *
 *   - the request is a speech request, not a chat request, and it asks for a
 *     named voice rather than the model's default;
 *   - a busy key is stepped over, exactly like every other AI call;
 *   - the chat fallback models are never tried, because a text model cannot
 *     answer `responseModalities: AUDIO` and would only waste the attempt.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';

import { getServerKeyPool, resetServerKeyPool } from '../lib/aiKeyPool.js';
import { speakWithGemini, TTS_MODEL, TTS_MODELS, TTS_VOICE, ProviderError } from '../lib/aiProvider.js';

/** 1 second of silence at 24 kHz, as the API returns it: base64 PCM. */
const PCM = Buffer.alloc(48_000).toString('base64');

const SPOKEN = {
  candidates: [{
    content: {
      parts: [{ inlineData: { mimeType: 'audio/L16;codec=pcm;rate=24000', data: PCM } }],
    },
  }],
};

function stubGemini(
  responses: Record<string, { status: number; message: string; details?: unknown } | 'ok'>,
  body: unknown = SPOKEN,
) {
  const calls: { key: string; model: string }[] = [];
  const bodies: any[] = [];
  const original = globalThis.fetch;

  globalThis.fetch = (async (url: unknown, init: any) => {
    const raw = String(url);
    const key = raw.split('key=')[1]?.split('&')[0] ?? '';
    const model = /models\/([^:]+):/.exec(raw)?.[1] ?? '';
    calls.push({ key, model });
    if (init?.body) bodies.push(JSON.parse(init.body));

    const res = responses[key] ?? 'ok';
    if (res === 'ok') return { ok: true, status: 200, json: async () => body } as any;

    return {
      ok: false,
      status: res.status,
      statusText: 'stub',
      json: async () => ({ error: { message: res.message, details: res.details } }),
    } as any;
  }) as any;

  return { calls, bodies, restore: () => { globalThis.fetch = original; } };
}

const SAVED_ENV = { ...process.env };

afterEach(() => {
  process.env = { ...SAVED_ENV };
  resetServerKeyPool();
  vi.restoreAllMocks();
});

describe('speakWithGemini', () => {
  it('asks the speech model for audio in the named voice', async () => {
    const gemini = stubGemini({});
    try {
      const spoken = await speakWithGemini({ text: 'Hello there.', apiKey: 'user-key' });

      const sent = gemini.bodies[0];
      expect(sent.generationConfig.responseModalities).toEqual(['AUDIO']);
      expect(sent.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName)
        .toBe(TTS_VOICE);
      expect(gemini.calls[0].model).toBe(TTS_MODEL);

      // The mimeType is where the sample rate comes from; the client needs it
      // to build a playable buffer at the right speed.
      expect(spoken.sampleRate).toBe(24_000);
      expect(spoken.audio.length).toBe(48_000);
    } finally {
      gemini.restore();
    }
  });

  it('honours a voice the caller chose over the default', async () => {
    const gemini = stubGemini({});
    try {
      await speakWithGemini({ text: 'Hi.', apiKey: 'user-key', voice: 'Aoede' });
      expect(gemini.bodies[0].generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName)
        .toBe('Aoede');
    } finally {
      gemini.restore();
    }
  });

  it('steps over a busy key instead of failing the sentence', async () => {
    process.env.AI_API_KEYS = 'pool-a,pool-b';
    const gemini = stubGemini({ 'pool-a': { status: 429, message: 'quota exceeded', details: [{ retryDelay: '7s' }] } });
    try {
      const spoken = await speakWithGemini({ text: 'Hello.', apiKey: 'pool-a' });

      expect(gemini.calls.map(c => c.key)).toEqual(['pool-a', 'pool-b']);
      expect(spoken.sampleRate).toBe(24_000);
    } finally {
      gemini.restore();
    }
  });

  it('never falls back to a text model', async () => {
    // A chat model cannot answer a speech request; trying one would burn an
    // attempt and then report the wrong reason.
    const gemini = stubGemini({
      'user-key': { status: 400, message: 'responseModalities AUDIO is not supported' },
    });
    try {
      await expect(speakWithGemini({ text: 'Hi.', apiKey: 'user-key' })).rejects.toBeInstanceOf(ProviderError);
      expect(gemini.calls.every(c => c.model === TTS_MODEL)).toBe(true);
    } finally {
      gemini.restore();
    }
  });

  it('moves on when a preview model name has been retired', async () => {
    // Speech models carry `preview` in the name and those names get retired.
    // A 404 must cost one round trip, not the whole feature.
    const original = globalThis.fetch;
    const models: string[] = [];
    globalThis.fetch = (async (url: unknown) => {
      const model = /models\/([^:]+):/.exec(String(url))?.[1] ?? '';
      models.push(model);
      if (models.length === 1) {
        return { ok: false, status: 404, statusText: 'not found', json: async () => ({ error: { message: 'model not found' } }) } as any;
      }
      return { ok: true, status: 200, json: async () => SPOKEN } as any;
    }) as any;

    try {
      const spoken = await speakWithGemini({ text: 'Hi.', apiKey: 'user-key' });
      expect(models).toEqual([TTS_MODELS[0], TTS_MODELS[1]]);
      expect(spoken.sampleRate).toBe(24_000);
    } finally {
      globalThis.fetch = original;
    }
  });

  it('refuses to report silence as success', async () => {
    // No inline audio came back: that is a failure, not a quiet success —
    // reporting it as success would leave the student in silence.
    const gemini = stubGemini({}, { candidates: [{ content: { parts: [{ text: 'no audio here' }] } }] });
    try {
      await expect(speakWithGemini({ text: 'Hi.', apiKey: 'user-key' })).rejects.toBeInstanceOf(ProviderError);
    } finally {
      gemini.restore();
    }
  });

  it('reports a refused key as an auth failure the app can act on', async () => {
    const gemini = stubGemini({ 'user-key': { status: 400, message: 'API key not valid' } });
    try {
      const err = await speakWithGemini({ text: 'Hi.', apiKey: 'user-key' }).catch(e => e);
      expect(err).toBeInstanceOf(ProviderError);
      expect((err as ProviderError).kind).toBe('auth');
    } finally {
      gemini.restore();
    }
  });
});

/** A complete WAV file, which is what unary generateContent returns now. */
function wav(samples: Buffer, { rate = 24_000, channels = 1 } = {}): Buffer {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + samples.length, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);                 // linear PCM
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * channels * 2, 28); // byte rate
  header.writeUInt16LE(channels * 2, 32);        // block align
  header.writeUInt16LE(16, 34);                  // bits per sample
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(samples.length, 40);
  return Buffer.concat([header, samples]);
}

function asSpoken(bytes: Buffer, mimeType: string) {
  return {
    candidates: [{
      content: { parts: [{ inlineData: { mimeType, data: bytes.toString('base64') } }] },
    }],
  };
}

describe('speakWithGemini — the audio format', () => {
  it('strips the WAV container instead of playing the header as samples', async () => {
    // Unary generateContent returns a complete WAV file (16-bit, 24 kHz,
    // mono). Passing those bytes through as if they were samples would play
    // the 44-byte header as a click and then run at the wrong length.
    const samples = Buffer.alloc(48_000);
    const gemini = stubGemini({}, asSpoken(wav(samples), 'audio/wav'));
    try {
      const spoken = await speakWithGemini({ text: 'Hi.', apiKey: 'user-key' });
      expect(spoken.audio.length).toBe(48_000);
      expect(spoken.sampleRate).toBe(24_000);
    } finally {
      gemini.restore();
    }
  });

  it('folds stereo down rather than playing it at double speed', async () => {
    // Interleaved stereo read as mono runs at double speed and half the pitch.
    const frames = 1_000;
    const stereo = Buffer.alloc(frames * 2 * 2);
    for (let i = 0; i < frames; i += 1) {
      stereo.writeInt16LE(1_000, i * 4);       // left
      stereo.writeInt16LE(-1_000, i * 4 + 2);  // right
    }
    const gemini = stubGemini({}, asSpoken(wav(stereo, { channels: 2 }), 'audio/wav'));
    try {
      const spoken = await speakWithGemini({ text: 'Hi.', apiKey: 'user-key' });
      expect(spoken.audio.length).toBe(frames * 2);
      // Opposite phases average to silence rather than to full scale.
      expect(spoken.audio.readInt16LE(0)).toBe(0);
    } finally {
      gemini.restore();
    }
  });

  it('treats an unreadable WAV as a failure, not as noise to play', async () => {
    const garbage = Buffer.concat([Buffer.from('RIFF', 'ascii'), Buffer.alloc(40, 7)]);
    const gemini = stubGemini({}, asSpoken(garbage, 'audio/wav'));
    try {
      await expect(speakWithGemini({ text: 'Hi.', apiKey: 'user-key' }))
        .rejects.toBeInstanceOf(ProviderError);
    } finally {
      gemini.restore();
    }
  });
});
