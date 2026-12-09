/**
 * Tutor mode's one request per sentence.
 *
 * The decision and the answer come back together on purpose: two calls per
 * sentence would double the cost of listening, and the classifier and the
 * answerer would disagree about what counts as on-topic.
 *
 * The failure that matters here is a *fabricated* answer. Silence is a missed
 * sentence; an invented reply is Mia talking over a student who said nothing
 * to her, in a room with other people in it.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';

import { buildTestApp, prismaMock } from './helpers.js';
import { encryptApiKey } from '../lib/encryption.js';

function geminiTextReply(text: string) {
  return new Response(
    JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }),
    { status: 200 },
  );
}

function withFetch(mock: ReturnType<typeof vi.fn>) {
  const saved = globalThis.fetch;
  globalThis.fetch = mock as any;
  return () => { globalThis.fetch = saved; };
}

const OWN_KEY_SETTINGS = {
  id: 's1', userId: 'u1',
  provider: 'gemini', model: 'gemini-4-hydrogen',
  enabled: true,
  encryptedApiKey: encryptApiKey('AIzaSyFakeKeyForTest0000000'),
  customSummaryPrompt: null, customFlashcardPrompt: null, customQAPrompt: null,
};

async function ask(body: Record<string, unknown>) {
  const { request, login } = await buildTestApp();
  login({ id: 'u1', email: 'a@b.com', name: 'A', tier: 'FREE' });
  return request('/api/ai/ambient', { method: 'POST', body: JSON.stringify(body) });
}

describe('tutor mode', () => {
  beforeEach(() => {
    prismaMock.aISettings.findUnique.mockResolvedValue(OWN_KEY_SETTINGS as any);
  });

  it('answers a sentence that is about the subject', async () => {
    const fetchMock = vi.fn().mockResolvedValue(geminiTextReply(
      JSON.stringify({ relevant: true, reply: 'A fraction is part of a whole.' }),
    ));
    const restore = withFetch(fetchMock);
    try {
      const res = await ask({ utterance: 'what is a fraction', topic: 'fractions' });
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.relevant).toBe(true);
      expect(body.reply).toBe('A fraction is part of a whole.');
    } finally {
      restore();
    }
  });

  it('stays quiet for a sentence that is none of her business', async () => {
    const fetchMock = vi.fn().mockResolvedValue(geminiTextReply(
      JSON.stringify({ relevant: false, reply: null }),
    ));
    const restore = withFetch(fetchMock);
    try {
      const res = await ask({ utterance: 'do you want a coffee' });
      const body = await res.json();
      expect(body.relevant).toBe(false);
      expect(body.reply).toBeNull();
    } finally {
      restore();
    }
  });

  it('treats an unreadable answer as silence, not as a reply', async () => {
    const fetchMock = vi.fn().mockResolvedValue(geminiTextReply('I am not sure what to say.'));
    const restore = withFetch(fetchMock);
    try {
      const res = await ask({ utterance: 'hmm' });
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.reply).toBeNull();
      expect(body.relevant).toBe(false);
    } finally {
      restore();
    }
  });

  it('reads a fenced JSON block, which the model sometimes returns', async () => {
    const fetchMock = vi.fn().mockResolvedValue(geminiTextReply(
      '```json\n{"relevant": true, "reply": "Multiply the two sides."}\n```',
    ));
    const restore = withFetch(fetchMock);
    try {
      const body = await (await ask({ utterance: 'how do I get the area' })).json();
      expect(body.reply).toBe('Multiply the two sides.');
    } finally {
      restore();
    }
  });

  it('treats the string "null" as silence', async () => {
    const fetchMock = vi.fn().mockResolvedValue(geminiTextReply(
      JSON.stringify({ relevant: true, reply: 'null' }),
    ));
    const restore = withFetch(fetchMock);
    try {
      const body = await (await ask({ utterance: 'okay' })).json();
      expect(body.reply).toBeNull();
    } finally {
      restore();
    }
  });

  it('rejects an empty sentence', async () => {
    const res = await ask({ utterance: '' });
    expect(res.status).toBe(400);
  });
});
