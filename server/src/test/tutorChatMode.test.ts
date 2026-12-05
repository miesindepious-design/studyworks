/**
 * The tutor's conversation mode.
 *
 * Quill talks to the student now, so the request schema has to accept the
 * mode the conversation panel sends. A rejected mode means the student
 * speaks into the tutor and nothing comes back.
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

describe("the tutor's conversation mode", () => {
  beforeEach(() => {
    prismaMock.aISettings.findUnique.mockResolvedValue(OWN_KEY_SETTINGS as any);
  });

  it('accepts chat as a mode', async () => {
    const { request, login } = await buildTestApp();
    login({ id: 'u1', email: 'a@b.com', name: 'A', tier: 'FREE' });

    const fetchMock = vi.fn().mockResolvedValue(geminiTextReply('Paris is the capital of France.'));
    const restoreFetch = withFetch(fetchMock);
    try {
      const res = await request('/api/ai/tutor', {
        method: 'POST',
        body: JSON.stringify({
          topic: 'what is the capital of France',
          mode: 'chat',
          educationLevel: 'secondary',
          history: [],
          documents: [],
        }),
      });
      // A 400 means the mode is missing from the schema — the student speaks
      // into the tutor and nothing comes back.
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.response).toContain('Paris');
    } finally {
      restoreFetch();
    }
  });

  it('still rejects a mode that does not exist', async () => {
    const { request, login } = await buildTestApp();
    login({ id: 'u1', email: 'a@b.com', name: 'A', tier: 'FREE' });
    const res = await request('/api/ai/tutor', {
      method: 'POST',
      body: JSON.stringify({ topic: 'anything', mode: 'not-a-mode' }),
    });
    expect(res.status).toBe(400);
  });
});
