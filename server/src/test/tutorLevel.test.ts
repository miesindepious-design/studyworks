/**
 * The tutor has to teach at the level and the course the student signed up
 * with.
 *
 * This is the complaint that started it: "the AI tutor is no longer tutored
 * to the level of education and course of study the user inputted". Nothing
 * had broken loudly — the profile was still on the account, the route still
 * read it — but the phrases that reached the model were wrong, and the
 * spoken path had stopped going through the tutor at all.
 *
 * Three things are pinned here:
 *
 *   The level and the course reach the prompt, in words a tutor would use.
 *   The article is not doubled ("for a a university student").
 *   A spoken answer comes from the tutor, not from the room copilot.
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

/** The body of the nth provider call. */
function bodyOf(mock: ReturnType<typeof vi.fn>, index = 0): any {
  const call = mock.mock.calls[index];
  return JSON.parse((call[1] as any).body as string);
}

/** The system instruction of the nth provider call. */
function systemOf(mock: ReturnType<typeof vi.fn>, index = 0): string {
  const body = bodyOf(mock, index);
  const sys = body.systemInstruction;
  if (sys) return sys.parts.map((p: any) => p.text).join('\n');
  // The chat-style path puts the system message first in `messages`.
  const first = (body.messages ?? body.contents ?? [])[0];
  return String(first?.content ?? first?.parts?.[0]?.text ?? '');
}

async function askTutor(body: Record<string, unknown>, profile?: Record<string, string | null>) {
  const { request, login } = await buildTestApp();
  login({ id: 'u1', email: 'a@b.com', name: 'A', tier: 'FREE', profile });
  return request('/api/ai/tutor', { method: 'POST', body: JSON.stringify(body) });
}

async function askAmbient(body: Record<string, unknown>, profile?: Record<string, string | null>) {
  const { request, login } = await buildTestApp();
  login({ id: 'u1', email: 'a@b.com', name: 'A', tier: 'FREE', profile });
  return request('/api/ai/ambient', { method: 'POST', body: JSON.stringify(body) });
}

describe('the tutor teaches at the level the student signed up with', () => {
  beforeEach(() => {
    prismaMock.aISettings.findUnique.mockResolvedValue(OWN_KEY_SETTINGS as any);
  });

  it('names the year and the course of study in the tutor prompt', async () => {
    const fetchMock = vi.fn().mockResolvedValue(geminiTextReply('Photosynthesis makes glucose.'));
    const restore = withFetch(fetchMock);
    try {
      const res = await askTutor(
        { topic: 'photosynthesis', mode: 'chat' },
        {
          educationLevel: 'university',
          schoolStage: 'university',
          universityYear: 'Year 2',
          department: 'Computer Science',
        },
      );
      expect(res.status).toBe(200);
      const system = systemOf(fetchMock);
      expect(system).toContain('university student in Year 2 studying Computer Science');
      // And the instruction that makes the model use it.
      expect(system).toMatch(/Match your vocabulary|Tailor vocabulary/);
    } finally {
      restore();
    }
  });

  it('never doubles the article', async () => {
    const fetchMock = vi.fn().mockResolvedValue(geminiTextReply('Photosynthesis makes glucose.'));
    const restore = withFetch(fetchMock);
    try {
      await askTutor(
        { topic: 'photosynthesis', mode: 'lesson' },
        {
          educationLevel: 'university',
          schoolStage: 'university',
          universityYear: 'Year 2',
          department: 'Computer Science',
        },
      );
      const system = systemOf(fetchMock);
      expect(system).not.toMatch(/\ba a\b/);
      expect(system).not.toMatch(/student\. The student/);
    } finally {
      restore();
    }
  });

  it('uses the exact class for a school student', async () => {
    const fetchMock = vi.fn().mockResolvedValue(geminiTextReply('A fraction is part of a whole.'));
    const restore = withFetch(fetchMock);
    try {
      await askTutor(
        { topic: 'fractions', mode: 'chat' },
        {
          educationLevel: 'high-school',
          schoolStage: 'secondary',
          schoolClass: 'SS 2',
        },
      );
      expect(systemOf(fetchMock)).toContain('secondary school student in SS 2');
    } finally {
      restore();
    }
  });

  it('falls back to the level the student picked when there is no profile', async () => {
    const fetchMock = vi.fn().mockResolvedValue(geminiTextReply('A gradient is the slope.'));
    const restore = withFetch(fetchMock);
    try {
      await askTutor({ topic: 'gradients', mode: 'chat' }, { educationLevel: 'graduate' });
      expect(systemOf(fetchMock)).toContain('a graduate student');
    } finally {
      restore();
    }
  });

  it('names the level and the course in the room copilot too', async () => {
    const fetchMock = vi.fn().mockResolvedValue(geminiTextReply(
      JSON.stringify({ relevant: true, reply: 'A pointer stores an address.' }),
    ));
    const restore = withFetch(fetchMock);
    try {
      await askAmbient(
        { utterance: 'what is a pointer' },
        {
          educationLevel: 'university',
          schoolStage: 'university',
          universityYear: 'Year 2',
          department: 'Computer Science',
        },
      );
      const system = systemOf(fetchMock);
      expect(system).toContain('university student in Year 2 studying Computer Science');
      expect(system).not.toMatch(/\ba a\b/);
    } finally {
      restore();
    }
  });

  it('answers a spoken question in the tutor, not as a room aside', async () => {
    // The spoken mode is the tutor with the written furniture taken off: no
    // key-points panel, no markdown, and a length that fits a spoken answer.
    const fetchMock = vi.fn().mockResolvedValue(geminiTextReply(
      'A pointer is a variable that holds a memory address.',
    ));
    const restore = withFetch(fetchMock);
    try {
      const res = await askTutor(
        { topic: 'what is a pointer', mode: 'speak' },
        {
          educationLevel: 'university',
          schoolStage: 'university',
          universityYear: 'Year 2',
          department: 'Computer Science',
        },
      );
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.response).toBe('A pointer is a variable that holds a memory address.');
      // A spoken answer has nobody to render a panel for.
      expect(body.keyPoints ?? []).toEqual([]);

      const system = systemOf(fetchMock);
      expect(system).toContain('Speak, do not write');
      expect(system).toContain('university student in Year 2 studying Computer Science');
      expect(system).not.toContain('<<<KEY_POINTS>>>');
      // It must not ask for a diagram or a table — they are read as noise.
      expect(system).not.toMatch(/Use an SVG/);
    } finally {
      restore();
    }
  });
});
