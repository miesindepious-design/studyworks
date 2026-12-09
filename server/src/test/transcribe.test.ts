/**
 * The transcriber, as a client of the key pool.
 *
 * Transcription used to be a bare fetch in the route with the user's single
 * key — one attempt, no rotation, no fallback model. Tutor mode transcribes
 * every sentence, so it was the first call in the app to meet a free-tier
 * 429, and the first failure the app could not describe.
 *
 * These pin the two things that changed: the audio really is sent as inline
 * data, and a busy key is stepped over exactly like every other AI call.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';

import { getServerKeyPool, resetServerKeyPool } from '../lib/aiKeyPool.js';
import { transcribeRecording, ProviderError } from '../lib/aiProvider.js';

const AUDIO = Buffer.from('not really audio');
const TRANSCRIPT = { candidates: [{ content: { parts: [{ text: 'what is a fraction' }] } }] };

/** Stub fetch so each key gets its own answer, and remember what was sent. */
function stubGemini(responses: Record<string, { status: number; message: string; details?: any } | 'ok'>) {
  const calls: string[] = [];
  const bodies: any[] = [];
  const original = globalThis.fetch;

  globalThis.fetch = (async (url: any, init: any) => {
    const key = String(url).split('key=')[1]?.split('&')[0] ?? '';
    calls.push(key);
    if (init?.body) bodies.push(JSON.parse(init.body));

    const res = responses[key] ?? 'ok';
    if (res === 'ok') {
      return { ok: true, status: 200, json: async () => TRANSCRIPT } as any;
    }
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

describe('transcribeRecording', () => {
  it('sends the recording as inline audio and returns the words', async () => {
    const gemini = stubGemini({});
    try {
      const text = await transcribeRecording({
        model: 'm', apiKey: 'user-key', audio: AUDIO, mimeType: 'audio/webm',
      });

      expect(text).toBe('what is a fraction');

      const parts = gemini.bodies[0].contents[0].parts;
      expect(parts[0].inline_data.mime_type).toBe('audio/webm');
      expect(parts[0].inline_data.data).toBe(AUDIO.toString('base64'));
      // The instruction is what stops the model answering instead of
      // transcribing, so it has to travel with the audio.
      expect(parts[1].text).toMatch(/write down/i);
    } finally {
      gemini.restore();
    }
  });

  it('steps over a throttled key to the next one', async () => {
    process.env.AI_API_KEYS = 'key-a';
    resetServerKeyPool();
    expect(getServerKeyPool().size).toBeGreaterThan(0);

    const gemini = stubGemini({
      'user-key': { status: 429, message: 'Resource has been exhausted.' },
    });
    try {
      const text = await transcribeRecording({
        model: 'm', apiKey: 'user-key', audio: AUDIO, mimeType: 'audio/webm',
      });
      expect(text).toBe('what is a fraction');
      expect(gemini.calls).toEqual(['user-key', 'key-a']);
    } finally {
      gemini.restore();
    }
  });

  it('carries the provider’s own wait when every key is busy', async () => {
    // This is the delay the route turns into retryAfterMs, and the app backs
    // off for exactly this long instead of retrying into the same wall.
    const gemini = stubGemini({
      'user-key': {
        status: 429,
        message: 'Resource has been exhausted.',
        details: [{ retryDelay: '27s' }],
      },
    });
    try {
      const error = await transcribeRecording({
        model: 'm', apiKey: 'user-key', audio: AUDIO, mimeType: 'audio/webm',
      }).catch(e => e);

      expect(error).toBeInstanceOf(ProviderError);
      expect((error as ProviderError).kind).toBe('rate-limited');
      expect((error as ProviderError).retryDelayMs).toBe(27_000);
    } finally {
      gemini.restore();
    }
  });

  it('tells a refused key apart from a busy one', async () => {
    const gemini = stubGemini({
      'user-key': { status: 400, message: 'API key not valid. Please pass a valid API key.' },
    });
    try {
      const error = await transcribeRecording({
        model: 'm', apiKey: 'user-key', audio: AUDIO, mimeType: 'audio/webm',
      }).catch(e => e);

      expect((error as ProviderError).kind).toBe('auth');
    } finally {
      gemini.restore();
    }
  });
});
