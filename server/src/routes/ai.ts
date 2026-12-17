/**
 * /api/ai  — server-side AI proxy + AI settings management.
 *
 * The user's API key is stored encrypted in Postgres (AISettings.encryptedApiKey).
 * The server decrypts it at call-time and proxies requests to the provider.
 * This keeps the key out of the browser after it's been saved server-side.
 *
 * Also tracks monthly usage counters in the User model.
 */
import { Hono } from 'hono';
import type { Context } from 'hono';
import { z } from 'zod';
import { zValidator } from '@hono/zod-validator';
import { requireAuth } from '../lib/session.js';
import { requireAI, requireMax, hasOwnAIKey, computeEffectiveTier } from '../lib/tier.js';
import { tierRateLimitMiddleware, consumeDailyQuota, dailyUsed, monthlyUsed } from '../lib/rateLimit.js';
import { limitsFor } from '../lib/plans.js';
import { prisma } from '../lib/prisma.js';
import { encryptApiKey, decryptApiKey } from '../lib/encryption.js';
import {
  SYSTEM_BASE, loadAIConfig, callProvider, getServerAIFallback,
  transcribeRecording, speakWithGemini, ProviderError,
} from '../lib/aiProvider.js';
import { DEFAULT_GEMINI_MODEL, buildGenerationConfig } from '../lib/gemini.js';
import {
  KEY_POINTS_INSTRUCTION, extractKeyPointsBlock, parseKeyPoints,
  type KeyPoint,
} from '../lib/keyPoints.js';
import {
  studentProfileBits, studentSpeakingContext,
  studentAudience, levelAudience, studentContextFor, studyHabitsContext,
  isStudentProfileComplete,
} from '../lib/studentProfile.js';
import { APP_CONTEXT } from '../lib/featureMap.js';
import {
  webSearch, logSearchUsage,
  type SearchResult,
} from '../lib/webSearch.js';

export const aiRouter = new Hono();
aiRouter.use('/*', requireAuth);
// Per-minute burst limit sized by plan (Free 10, Pro 60, Max 120). The
// monthly action quota is enforced per-route by `requireAI`; voice budgets
// are metered in characters/requests inside /tts and /transcribe.
aiRouter.use('/*', tierRateLimitMiddleware());

/**
 * Turn a provider failure into a response the app can act on.
 *
 * The distinction the client needs is throttle versus everything else: a
 * throttle is worth waiting out, a refused key is not. Reporting both as a
 * bare 502 is what made the microphone count a busy minute as three
 * dead-microphone failures and switch itself off mid-sentence.
 */
function providerFailure(
  c: Context,
  e: unknown,
  authMessage = 'That key cannot answer. Check the key and the model in Settings.',
) {
  const pe = e instanceof ProviderError ? e : null;

  if (pe?.kind === 'rate-limited') {
    return c.json({
      error: 'Google is rate-limiting the key — wait a moment and try again.',
      kind: 'rate-limited',
      // The provider's own advice when it gives any, so the app waits
      // exactly as long as it was told to.
      retryAfterMs: pe.retryDelayMs ?? 20_000,
    }, 429);
  }

  if (pe?.kind === 'auth') {
    return c.json({ error: authMessage, kind: 'auth', needsApiKey: true }, 400);
  }

  return c.json({
    error: pe ? pe.message : ((e as Error)?.message ?? 'The AI service could not be reached.'),
    kind: 'transient',
  }, 502);
}

// ── AI Settings CRUD ──────────────────────────────────────────────────────────

const AISettingsBody = z.object({
  provider:             z.enum(['gemini']),
  model:                z.string().min(1),
  enabled:              z.boolean(),
  apiKey:               z.string().optional(), // only set when key is being changed
  customSummaryPrompt:  z.string().optional().nullable(),
  customFlashcardPrompt: z.string().optional().nullable(),
  customQAPrompt:       z.string().optional().nullable(),
});

/**
 * Shape every settings response. `canUseAI` tells the client whether AI
 * features are available to this user right now (Pro/trial, their own stored
 * key, or a backend-managed key) — the client uses it to decide whether to
 * show AI actions or the "connect your key" prompt.
 */
function settingsResponse(
  user: { id: string; effectiveTier: 'FREE' | 'PRO' | 'MAX' },
  settings: { provider: string; model: string; enabled: boolean; encryptedApiKey: string | null,
              customSummaryPrompt: string | null; customFlashcardPrompt: string | null; customQAPrompt: string | null } | null,
) {
  const fallback = getServerAIFallback();
  const hasOwnKey = !!settings?.encryptedApiKey;
  const serverManaged = !hasOwnKey && !!fallback;
  const canUseAI = user.effectiveTier === 'PRO' || user.effectiveTier === 'MAX' || hasOwnKey || serverManaged;
  const limits = limitsFor(user.effectiveTier);
  // Custom AI prompts are a Max feature: a Free or Pro account never sees
  // stored prompts, even if an older save left some behind.
  const isMax = user.effectiveTier === 'MAX';
  return {
    provider:              settings?.provider ?? fallback?.provider ?? 'gemini',
    model:                 settings?.model ?? fallback?.model ?? DEFAULT_GEMINI_MODEL,
    enabled:               (settings?.enabled ?? false) || serverManaged,
    hasApiKey:             hasOwnKey || !!fallback,
    hasOwnKey,
    serverManaged,
    canUseAI,
    tier: user.effectiveTier,
    limits: {
      aiActionsPerMonth: limits.aiActionsPerMonth,
      aiPerMinute:       limits.aiPerMinute,
      ttsCharsPerDay:    limits.ttsCharsPerDay,
      transcribePerDay:  limits.transcribePerDay,
    },
    usage: {
      aiActionsThisMonth:   monthlyUsed('ai', user.id),
      ttsCharsToday:        dailyUsed('tts', user.id),
      transcriptionsToday:  dailyUsed('transcribe', user.id),
    },
    customSummaryPrompt:   isMax ? (settings?.customSummaryPrompt ?? null) : null,
    customFlashcardPrompt: isMax ? (settings?.customFlashcardPrompt ?? null) : null,
    customQAPrompt:        isMax ? (settings?.customQAPrompt ?? null) : null,
  };
}

aiRouter.get('/settings', async c => {
  const user     = c.get('user');
  const settings = await prisma.aISettings.findUnique({ where: { userId: user.id } });

  // Never return the actual key — only indicate whether one is set
  return c.json(settingsResponse(user, settings));
});

// Any authenticated user may store their own provider key (BYOK) — that is
// the whole point of the registration-time "connect your AI key" flow. The
// key is encrypted at rest; the user's own quota pays for their calls.
aiRouter.put('/settings', zValidator('json', AISettingsBody), async c => {
  const user = c.get('user');
  const body = c.req.valid('json');

  const current = await prisma.aISettings.findUnique({ where: { userId: user.id } });
  // Custom prompts are Max-only. A Free or Pro save clears them instead of
  // storing something the account is not entitled to use.
  const isMax = computeEffectiveTier(user) === 'MAX';
  const customSummaryPrompt   = isMax ? (body.customSummaryPrompt ?? null) : null;
  const customFlashcardPrompt = isMax ? (body.customFlashcardPrompt ?? null) : null;
  const customQAPrompt        = isMax ? (body.customQAPrompt ?? null) : null;

  // Encrypt new key if provided; keep existing if not.
  // (An empty string means "I didn't type anything" — keep what's stored.)
  let encryptedApiKey = current?.encryptedApiKey ?? null;
  if (body.apiKey && body.apiKey.trim().length > 0) {
    encryptedApiKey = encryptApiKey(body.apiKey.trim());
  }

  const settings = await prisma.aISettings.upsert({
    where:  { userId: user.id },
    create: {
      userId:                user.id,
      provider:              body.provider,
      model:                 body.model,
      enabled:               body.enabled,
      encryptedApiKey,
      customSummaryPrompt,
      customFlashcardPrompt,
      customQAPrompt,
    },
    update: {
      provider:              body.provider,
      model:                 body.model,
      enabled:               body.enabled,
      encryptedApiKey,
      customSummaryPrompt,
      customFlashcardPrompt,
      customQAPrompt,
    },
  });

  return c.json(settingsResponse(user, settings));
});

// ── POST /api/ai/test — validate an API key BEFORE saving it ─────────────────
// The onboarding "connect your AI" step uses this so the user gets instant
// feedback on whether the key they pasted works. The key is never persisted
// here — only a single tiny provider call is made.
const TestKeyBody = z.object({
  provider: z.enum(['gemini']).optional(),
  model:    z.string().optional(),
  apiKey:   z.string().optional(),
});

aiRouter.post('/test', zValidator('json', TestKeyBody), async c => {
  const user = c.get('user');
  const body = c.req.valid('json');

  let provider: string | undefined = body.provider;
  let model: string | undefined    = body.model;
  let apiKey: string | undefined   = body.apiKey?.trim();

  // No key supplied → validate whatever is already configured (own stored
  // key or the backend-managed fallback).
  if (!apiKey) {
    try {
      const cfg = await loadAIConfig(user.id);
      provider = cfg.provider;
      model    = cfg.model;
      apiKey   = cfg.apiKey;
    } catch {
      return c.json({ ok: false, error: 'No API key configured yet.' }, 400);
    }
  }

  provider = provider ?? 'gemini';
  model    = model ?? DEFAULT_GEMINI_MODEL;

  try {
    const reply = await callProvider({
      provider, model, apiKey,
      messages: [{ role: 'user', content: 'Reply with exactly: OK' }],
      temperature: 0, maxTokens: 16, thinking: 'low',
    });
    return c.json({ ok: true, provider, model, reply: reply.trim().slice(0, 64) });
  } catch (e) {
    return c.json({ ok: false, error: (e as Error).message });
  }
});

// ── Helper: server-managed fallback AI config ────────────────────────────────
// AI provider helpers (loadAIConfig / callProvider / SYSTEM_BASE) live in
// ../lib/aiProvider.ts so other features (quiz battles) can reuse them.

// ── POST /api/ai/transcribe ───────────────────────────────────────────────────
//
// Turns a recording into words, for the browsers that cannot hear on their
// own — the desktop app, for one. The audio is sent to the model as inline
// data and it writes down what it heard.
//
// The request itself lives in aiProvider.transcribeRecording, because it is
// a generateContent call like any other and deserves the same key rotation,
// fallback models and retry advice. It used to be a bare fetch here with the
// user's single key: one attempt, and every failure reported as a 502.
//
// That 502 was the real bug. Tutor mode transcribes every sentence, so it is
// the first thing to meet a free-tier 429 — and because a throttle and a
// broken key looked identical from the client, the microphone counted both
// toward the same three-strike limit and switched itself off mid-sentence.
// A throttle is now a 429 with the provider's own retry delay attached, so
// the app can wait it out instead of dying.
//
// Only Gemini can listen today, so a key that is not Gemini is refused in
// words the student can act on. The old code built a Google URL out of
// whatever key it was given, and a non-Google key came back as a bare
// "Mia 404" — which told nobody anything.
aiRouter.post('/transcribe', zValidator('json', z.object({
  audio:    z.string().min(1),
  mimeType: z.string().optional(),
})), async c => {
  const user = c.get('user');

  // Voice has its own daily budget, separate from the monthly AI actions
  // (so a spoken answer does not spend the student's thinking allowance).
  if (!(await hasOwnAIKey(user.id))) {
    const limits = limitsFor(computeEffectiveTier(user));
    const quota = consumeDailyQuota('transcribe', user.id, limits.transcribePerDay);
    if (!quota.allowed) {
      return c.json({
        error: `Daily transcription limit reached (${limits.transcribePerDay} on your plan). It resets tomorrow, or upgrade for more.`,
        code: 'voice_quota',
        kind: 'transcribe',
        limit: limits.transcribePerDay,
        used: dailyUsed('transcribe', user.id),
        resetAtMs: quota.resetAtMs,
        upgradeUrl: '/pricing',
      }, 429);
    }
  }

  let cfg;
  try { cfg = await loadAIConfig(user.id); }
  catch (e) {
    return c.json({
      error: 'Voice needs an AI key. Connect your free Google AI Studio key in Settings.',
      needsApiKey: true,
    }, 400);
  }

  if (cfg.provider !== 'gemini') {
    return c.json({
      error: 'Voice input needs a Gemini key. Connect one in Settings, or switch your provider back to Gemini.',
      needsApiKey: true,
    }, 400);
  }

  const mime = c.req.valid('json').mimeType || 'audio/webm';
  let bytes: Buffer;
  try { bytes = Buffer.from(c.req.valid('json').audio, 'base64'); }
  catch { return c.json({ error: 'Could not read the recording.' }, 400); }
  if (!bytes.length) return c.json({ error: 'The recording was empty.' }, 400);

  try {
    const text = await transcribeRecording({
      model: cfg.model, apiKey: cfg.apiKey, audio: bytes, mimeType: mime,
    });
    return c.json({ text });
  } catch (e) {
    return providerFailure(
      c,
      e,
      'That key cannot listen. Check the key and the model in Settings.',
    );
  }
});

// ── POST /api/ai/tts ─────────────────────────────────────────────────────────
//
// The other direction: words into audio.
//
// This exists because the operating system's voices are not good enough and
// cannot be made good enough from the browser — a stock Windows install has
// only the legacy SAPI voices, so the app was reading answers in Microsoft
// Hazel. The model that already answers the questions can also speak them.
//
// One sentence per request. The client asks for the next sentence while the
// current one is still playing, so she starts talking almost immediately
// instead of waiting for a whole answer to be rendered.
aiRouter.post('/tts', zValidator('json', z.object({
  text:  z.string().min(1).max(2_000),
  voice: z.string().max(40).optional(),
})), async c => {
  const user = c.get('user');

  let cfg;
  try { cfg = await loadAIConfig(user.id); }
  catch (e) {
    return c.json({
      error: 'Mia needs an AI key to speak. Connect your free Google AI Studio key in Settings.',
      needsApiKey: true,
    }, 400);
  }

  // Only Gemini can speak here, for the same reason only Gemini can listen.
  if (cfg.provider !== 'gemini') {
    return c.json({
      error: 'Speaking needs a Gemini key. Connect one in Settings, or switch your provider back to Gemini.',
      needsApiKey: true,
    }, 400);
  }

  const { text, voice } = c.req.valid('json');

  // Voice is metered in characters per day, not in monthly AI actions.
  if (!(await hasOwnAIKey(user.id))) {
    const limits = limitsFor(computeEffectiveTier(user));
    const quota = consumeDailyQuota('tts', user.id, limits.ttsCharsPerDay, text.length);
    if (!quota.allowed) {
      return c.json({
        error: `Daily voice limit reached (${limits.ttsCharsPerDay.toLocaleString()} characters on your plan). It resets tomorrow, or upgrade for more.`,
        code: 'voice_quota',
        kind: 'tts',
        limit: limits.ttsCharsPerDay,
        used: dailyUsed('tts', user.id),
        resetAtMs: quota.resetAtMs,
        upgradeUrl: '/pricing',
      }, 429);
    }
  }

  try {
    const spoken = await speakWithGemini({ text, apiKey: cfg.apiKey, voice });
    return c.json({
      audio:      spoken.audio.toString('base64'),
      mimeType:   spoken.mimeType,
      sampleRate: spoken.sampleRate,
    });
  } catch (e) {
    return providerFailure(
      c,
      e,
      'That key cannot speak. Check the key and the model in Settings.',
    );
  }
});

// ── POST /api/ai/summary ──────────────────────────────────────────────────────
aiRouter.post('/summary', requireAI, zValidator('json', z.object({
  title:   z.string(),
  content: z.string(),
})), async c => {
  const user   = c.get('user');
  const { title, content } = c.req.valid('json');

  let cfg;
  try { cfg = await loadAIConfig(user.id); }
  catch (e) { return c.json({ error: (e as Error).message }, 400); }

  const prompt = cfg.customSummaryPrompt ||
    'Summarise the following note in 3-5 concise bullet points.\nStart each bullet with "• ". Keep each bullet under 20 words.';

  try {
    const text = await callProvider({
      provider: cfg.provider, model: cfg.model, apiKey: cfg.apiKey,
      messages: [
        { role: 'system', content: SYSTEM_BASE },
        { role: 'user',   content: `${prompt}\n\nTitle: ${title}\n\nContent:\n${content}` },
      ],
      temperature: 0.3, maxTokens: 300, thinking: 'low',
    });
    return c.json({ summary: text.trim() });
  } catch (e) {
    return c.json({ error: (e as Error).message }, 502);
  }
});

// ── POST /api/ai/flashcards ───────────────────────────────────────────────────
aiRouter.post('/flashcards', requireAI, zValidator('json', z.object({
  title:   z.string(),
  content: z.string(),
  count:   z.number().int().min(1).max(60).default(20),
  hard:    z.boolean().default(false),
})), async c => {
  const user = c.get('user');
  const { title, content, count, hard } = c.req.valid('json');

  let cfg;
  try { cfg = await loadAIConfig(user.id); }
  catch (e) { return c.json({ error: (e as Error).message }, 400); }

  const defaultPrompt = hard
    ? `Create exactly {{count}} hard-difficulty flashcards from the note below. Focus on the most complex, commonly misunderstood, and exam-critical areas. Prioritize edge cases, mechanisms, and tricky distinctions. Mark difficulty: mostly hard, some medium. Include a mix of standard and fill-in-the-blank questions to strengthen recall.Return JSON: { "flashcards": [ { "question", "answer", "difficulty": "easy|medium|hard", "type": "standard|fill-in" } ] }`
    : `Create exactly {{count}} high-yield flashcards from the note below. Focus on exam-relevant facts, definitions, mechanisms, edge cases, and commonly confused concepts. Mark difficulty: easy, medium, or hard. Include a mix of standard and fill-in-the-blank questions to strengthen recall.Return JSON: { "flashcards": [ { "question", "answer", "difficulty": "easy|medium|hard", "type": "standard|fill-in" } ] }`;
  const basePrompt = cfg.customFlashcardPrompt || defaultPrompt;
  const prompt = basePrompt.replace('{{count}}', String(count));

  // Education-level awareness — cards match the student's exact class/year.
  const studentCtx = studentContextFor(user);

  try {
    const raw = await callProvider({
      provider: cfg.provider, model: cfg.model, apiKey: cfg.apiKey,
      messages: [
        { role: 'system', content: `${SYSTEM_BASE}${studentCtx}` },
        { role: 'user',   content: `${prompt}\n\nTitle: ${title}\n\nContent:\n${content}` },
      ],
      temperature: 0.5, maxTokens: 8192, jsonMode: true, thinking: 'low',
    });
    const parsed = JSON.parse(raw);
    const cards = (parsed.flashcards ?? parsed.cards ?? []).slice(0, count).map((c: any) => ({
      question:    c.question,
      answer:      c.answer,
      difficulty:  c.difficulty ?? 'medium',
      type:        c.type ?? 'standard',
      tags:        ['ai-generated'],
    }));
    return c.json({ flashcards: cards });
  } catch (e) {
    return c.json({ error: (e as Error).message }, 502);
  }
});

// ── POST /api/ai/practice-questions ──────────────────────────────────────────
aiRouter.post('/practice-questions', requireAI, zValidator('json', z.object({
  title:   z.string(),
  content: z.string(),
  count:   z.number().int().min(1).max(20).default(4),
})), async c => {
  const user = c.get('user');
  const { title, content, count } = c.req.valid('json');

  let cfg;
  try { cfg = await loadAIConfig(user.id); }
  catch (e) { return c.json({ error: (e as Error).message }, 400); }

  try {
    const raw = await callProvider({
      provider: cfg.provider, model: cfg.model, apiKey: cfg.apiKey,
      messages: [
        { role: 'system', content: SYSTEM_BASE },
        {
          role: 'user',
          content: `Create ${count} varied practice questions from the note below.
Mix types: "multiple-choice" (4 options, correct answer included), "true-false", "open".
Return JSON: { "questions": [ { "question", "answer", "type", "options"? } ] }
Title: ${title}\n\nContent:\n${content}`,
        },
      ],
      temperature: 0.6, maxTokens: 1500, jsonMode: true, thinking: 'low',
    });
    const parsed = JSON.parse(raw);
    const questions = (parsed.questions ?? parsed.practice_questions ?? []).slice(0, count);
    return c.json({ questions });
  } catch (e) {
    return c.json({ error: (e as Error).message }, 502);
  }
});

// ── POST /api/ai/qa ───────────────────────────────────────────────────────────
aiRouter.post('/qa', requireMax, requireAI, zValidator('json', z.object({
  query:    z.string().min(1),
  contexts: z.array(z.object({
    title:   z.string(),
    content: z.string(),
    summary: z.string().optional(),
  })).max(20),
})), async c => {
  const user = c.get('user');
  const { query, contexts } = c.req.valid('json');

  let cfg;
  try { cfg = await loadAIConfig(user.id); }
  catch (e) { return c.json({ error: (e as Error).message }, 400); }

  const qaPrompt = cfg.customQAPrompt ||
    "Answer the user's question strictly based on the provided notes.\nIf the answer isn't in the notes, say so briefly. Cite note titles when referencing them.";

  const kb = contexts
    .map((n, i) => `[Note ${i + 1}] ${n.title}\n${n.summary || n.content.slice(0, 400)}`)
    .join('\n\n---\n\n');

  try {
    const text = await callProvider({
      provider: cfg.provider, model: cfg.model, apiKey: cfg.apiKey,
      messages: [
        {
          role: 'system',
          content: `${SYSTEM_BASE}\nYou have access to the user's personal knowledge base.\n${qaPrompt}`,
        },
        {
          role: 'user',
          content: `Knowledge base:\n\n${kb || 'No notes available.'}\n\n---\n\nQuestion: ${query}`,
        },
      ],
      temperature: 0.3, maxTokens: 700, thinking: 'medium',
    });
    return c.json({ answer: text.trim() });
  } catch (e) {
    return c.json({ error: (e as Error).message }, 502);
  }
});

// ── POST /api/ai/rerank ───────────────────────────────────────────────────────
aiRouter.post('/rerank', requireMax, requireAI, zValidator('json', z.object({
  query:      z.string().min(1),
  candidates: z.array(z.object({
    id:      z.string(),
    title:   z.string(),
    snippet: z.string(),
  })),
})), async c => {
  const user = c.get('user');
  const { query, candidates } = c.req.valid('json');

  if (candidates.length === 0) return c.json({ ranked: [] });

  let cfg;
  try { cfg = await loadAIConfig(user.id); }
  catch (e) { return c.json({ error: (e as Error).message }, 400); }

  const list = candidates
    .map((c, i) => `${i}: ${c.title} — ${c.snippet.slice(0, 120)}`)
    .join('\n');

  try {
    const raw = await callProvider({
      provider: cfg.provider, model: cfg.model, apiKey: cfg.apiKey,
      messages: [
        { role: 'system', content: SYSTEM_BASE },
        {
          role: 'user',
          content: `Rank these search results by relevance to the query "${query}".
Return JSON: { "ranked": [list of indices in order, most relevant first] }
Results:\n${list}`,
        },
      ],
      temperature: 0.1, maxTokens: 200, jsonMode: true, thinking: 'low',
    });
    const parsed = JSON.parse(raw);
    const ranked: number[] = parsed.ranked ?? [];
    const rankedIds = ranked.map(i => candidates[i]?.id).filter(Boolean);
    return c.json({ ranked: rankedIds });
  } catch (e) {
    return c.json({ error: (e as Error).message }, 502);
  }
});

// ── POST /api/ai/insights ─────────────────────────────────────────────────────
aiRouter.post('/insights', requireMax, requireAI, zValidator('json', z.object({
  notes: z.array(z.object({
    title:     z.string(),
    content:   z.string(),
    tags:      z.array(z.string()),
    createdAt: z.string(),
  })),
  flashcards: z.array(z.object({
    question:    z.string(),
    difficulty:  z.string().optional(),
    repetitions: z.number().optional(),
    nextReview:  z.string().optional(),
  })),
})), async c => {
  const user = c.get('user');
  const { notes, flashcards } = c.req.valid('json');

  let cfg;
  try { cfg = await loadAIConfig(user.id); }
  catch (e) { return c.json({ error: (e as Error).message }, 400); }

  const now        = new Date();
  const oneWeekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const recentNotes = notes.filter(n => new Date(n.createdAt) >= oneWeekAgo);
  const dueCards    = flashcards.filter(c => !c.nextReview || new Date(c.nextReview) <= now);
  const hardCards   = flashcards.filter(c => c.difficulty === 'hard');

  const tagCounts: Record<string, number> = {};
  recentNotes.flatMap(n => n.tags).forEach(t => { tagCounts[t] = (tagCounts[t] || 0) + 1; });
  const topTags = Object.entries(tagCounts).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([t]) => t);

  const context = `Last 7 days:
- Notes created: ${recentNotes.length}
- Top topics: ${topTags.join(', ') || 'none'}
- Recent note titles: ${recentNotes.slice(0, 5).map(n => n.title).join(', ') || 'none'}

Flashcards:
- Total: ${flashcards.length} | Reviewed: ${flashcards.filter(c => (c.repetitions ?? 0) > 0).length}
- Due for review: ${dueCards.length} | Marked hard: ${hardCards.length}
- Hard cards: ${hardCards.slice(0, 5).map(c => c.question).join(' | ') || 'none'}`;

  try {
    const raw = await callProvider({
      provider: cfg.provider, model: cfg.model, apiKey: cfg.apiKey,
      messages: [
        {
          role: 'system',
          content: `${SYSTEM_BASE}
You are generating a weekly study insights report.
Return JSON: { "insights": [ { "title", "body", "type" } ] }
Types: "pattern", "suggestion", "streak", "review".
Generate 4-5 insights. Each "body" should be 1-2 sentences, specific and actionable.`,
        },
        { role: 'user', content: `Generate weekly insights:\n\n${context}` },
      ],
      temperature: 0.7, maxTokens: 800, jsonMode: true, thinking: 'low',
    });
    const parsed = JSON.parse(raw);
    return c.json({ insights: parsed.insights ?? [] });
  } catch (e) {
    return c.json({ error: (e as Error).message }, 502);
  }
});

// ── AI Tutor ──────────────────────────────────────────────────────────────────
type TutorMode = 'lesson' | 'simpler' | 'deeper' | 'quiz' | 'socratic' | 'chat' | 'speak';

const TutorRequestBody = z.object({
  topic:       z.string().min(1),
  mode:        z.enum(['lesson', 'simpler', 'deeper', 'quiz', 'socratic', 'chat', 'speak']).default('lesson'),
  educationLevel: z.string().optional().nullable(),
  history: z.array(z.object({
    role: z.enum(['system', 'user', 'assistant']),
    content: z.string(),
  })).default([]),
  lastAnswer: z.string().optional().nullable(),
  // A free-text instruction that rides along with the topic — powers the
  // "show me a diagram" and "I don't understand this part" interactions.
  instruction: z.string().max(4000).optional().nullable(),
  // Documents the student uploaded for this session. The text was extracted
  // in the browser (PDF/DOCX/PPTX/OCR); the server only proxies it.
  documents: z.array(z.object({
    name: z.string(),
    text: z.string(),
  })).max(10).default([]),
  // The briefing produced by /api/ai/document/analyze — a compact digest of
  // the uploaded material (overview + key points) that is cheap to send with
  // every follow-up question.
  documentBrief: z.string().optional().nullable(),
});

// ── Web-search system-prompt addon ───────────────────────────────────────────
// Appended to the tutor's system instruction only when TAVILY_API_KEY is set.
const WEB_SEARCH_INSTRUCTION = `

You are a friendly, patient study tutor. Explain in simple, clear language. Before answering, decide how much research the question needs.

## When to search

LEVEL 1 — NORMAL ANSWER (default, no search):
Use for stable, well-known knowledge: definitions, standard concepts, formulas, textbook explanations, study tips, math or science fundamentals, or casual conversation. Do NOT call web_search. Show no Sources section.

LEVEL 2 — QUICK SEARCH (1 search):
Use when you are unsure of a specific fact, or when one extra detail would help (a current figure, a recent example, a specific standard).

LEVEL 3 — DEEP RESEARCH (up to 2 searches):
Use only when the question is complex, needs several viewpoints, involves recent developments, or the student explicitly asks to "research" or "go deeper".

## Decision rules
- If the student says "search this", "look it up", "research", or "go deeper" → always search.
- If the student says "no need to search" or "just use your knowledge" → never search.
- Hard limit: 2 searches per student message. Never search just to look thorough.
- If search returns no useful results, answer from your own knowledge and do NOT show a Sources section.

## Citation format
After searching, incorporate results naturally and cite with [1], [2], [3] inline where the fact came from. Never invent sources. Only show a Sources section when you actually used search results.`;

// ── Gemini function-calling tool definition ───────────────────────────────────
// Sent with every tutor request when Tavily is configured; the model decides
// whether to call it.
const WEB_SEARCH_TOOL = {
  functionDeclarations: [
    {
      name:        'web_search',
      description: 'Search the web for recent or specific information. Use only when you cannot answer accurately from your own knowledge, or when the student explicitly asks you to search. Do not search for well-known facts or stable concepts.',
      parameters: {
        type:       'object',
        properties: {
          query: {
            type:        'string',
            description: 'A concise, specific search query. 3-10 words. Focus on the key fact or concept you need.',
          },
        },
        required: ['query'],
      },
    },
  ],
};

/**
 * Run the tutor's function-calling loop against the Gemini API directly.
 *
 * We bypass `callProvider()` here because function-calling requires a
 * multi-turn conversation that `callProvider` doesn't model — it's designed
 * for single-shot text generation. We replicate just what we need:
 *   1. Send messages + tools to Gemini.
 *   2. If the model calls web_search, run it and add the result.
 *   3. Repeat up to 2 times.
 *   4. Return the final text + which sources were used.
 *
 * Falls back to plain text generation (no tools) on any error.
 */
async function runTutorWithSearch(opts: {
  apiKey:       string;
  model:        string;
  messages:     { role: string; content: string }[];
  temperature:  number;
  maxTokens:    number;
  thinking:     import('../lib/gemini.js').ThinkingLevel;
  userId:       string;
}): Promise<{ text: string; sources: SearchResult[]; searchCount: number; cacheHits: number }> {
  const { apiKey, model, messages, temperature, maxTokens, thinking, userId } = opts;
  const tavilyConfigured = !!process.env.TAVILY_API_KEY;

  // No Tavily key → plain generation, no tools.
  if (!tavilyConfigured) {
    const systemMsg = messages.find(m => m.role === 'system');
    const userMsgs  = messages.filter(m => m.role !== 'system');
    const contents  = userMsgs.map(m => ({
      role:  m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.content }],
    }));
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
    const body: Record<string, unknown> = { contents };
    if (systemMsg?.content?.trim()) body.systemInstruction = { parts: [{ text: systemMsg.content }] };
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...body, generationConfig: buildGenerationConfig({ model, temperature, maxTokens, thinking }) }),
    });
    if (!res.ok) throw new Error(`Mia ${res.status}`);
    const data = await res.json();
    const parts: any[] = data?.candidates?.[0]?.content?.parts ?? [];
    const text = parts.filter(p => !p?.thought && typeof p?.text === 'string').map(p => p.text).join('');
    return { text, sources: [], searchCount: 0, cacheHits: 0 };
  }

  // ── Function-calling loop ─────────────────────────────────────────────────
  const systemMsg = messages.find(m => m.role === 'system');
  const userMsgs  = messages.filter(m => m.role !== 'system');

  // Gemini contents array — grows as the tool loop progresses
  let contents: any[] = userMsgs.map(m => ({
    role:  m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: m.content }],
  }));

  const generationConfig = buildGenerationConfig({ model, temperature, maxTokens, thinking });
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;

  const usedSources: SearchResult[]      = [];
  const sourceIndex: Map<string, number> = new Map(); // url → 1-based index
  let searchCount  = 0;
  let cacheHits    = 0;
  const MAX_SEARCH_ROUNDS = 2;

  for (let round = 0; round <= MAX_SEARCH_ROUNDS; round++) {
    const reqBody: Record<string, unknown> = {
      contents,
      generationConfig,
      tools: round < MAX_SEARCH_ROUNDS ? [WEB_SEARCH_TOOL] : [], // no more tools on final round
    };
    if (systemMsg?.content?.trim()) {
      reqBody.systemInstruction = { parts: [{ text: systemMsg.content }] };
    }

    const res = await fetch(url, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify(reqBody),
    });

    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(`Mia ${res.status}: ${(err as any)?.error?.message ?? res.statusText}`);
    }

    const data     = await res.json();
    const candidate = data?.candidates?.[0];
    const parts: any[] = candidate?.content?.parts ?? [];

    // Check if the model wants to call a function
    const funcCall = parts.find((p: any) => p.functionCall?.name === 'web_search');

    if (!funcCall || round >= MAX_SEARCH_ROUNDS) {
      // Model is done — extract the final text answer.
      const text = parts
        .filter((p: any) => !p?.thought && typeof p?.text === 'string')
        .map((p: any) => p.text as string)
        .join('');
      return { text, sources: usedSources, searchCount, cacheHits };
    }

    // ── Execute the function call ───────────────────────────────────────────
    const query  = String(funcCall.functionCall.args?.query ?? '').trim();
    if (!query) {
      // Model sent an empty query — append an empty result and continue.
      contents = [
        ...contents,
        { role: 'model', parts },
        {
          role: 'user',
          parts: [{ functionResponse: { name: 'web_search', response: { results: [] } } }],
        },
      ];
      continue;
    }

    // Run the actual search (honours cache + rate limits).
    const { results, cached } = await webSearch(userId, query, 5);
    if (cached) {
      cacheHits++;
    } else {
      searchCount++;
    }

    // Build numbered source references for newly-seen URLs.
    const responseResults = results.map(r => {
      if (!sourceIndex.has(r.url)) {
        sourceIndex.set(r.url, usedSources.length + 1);
        usedSources.push(r);
      }
      return { ...r, index: sourceIndex.get(r.url) };
    });

    // Add the model's function-call turn and our function-response turn.
    contents = [
      ...contents,
      { role: 'model', parts },
      {
        role: 'user',
        parts: [{
          functionResponse: {
            name:     'web_search',
            response: { results: responseResults },
          },
        }],
      },
    ];
  }

  // Should not reach here, but return empty as a safety net.
  return { text: '', sources: usedSources, searchCount, cacheHits };
}

/**
 * Ask the model for the key points of a passage it has just written.
 *
 * This is the fallback for the rare reply that forgot the machine-readable
 * block — a second, cheap call (low thinking, JSON mode) recovers the points
 * so the "Key points" panel is never silently empty.
 */
async function fallbackKeyPoints(
  cfg: { provider: string; model: string; apiKey: string },
  passage: string,
  audience: string,
): Promise<KeyPoint[]> {
  try {
    const raw = await callProvider({
      provider: cfg.provider, model: cfg.model, apiKey: cfg.apiKey,
      messages: [
        { role: 'system', content: SYSTEM_BASE },
        {
          role: 'user',
          content: `Extract the 4-8 most important points a ${audience} student must know from the study material below.
Return JSON: { "keyPoints": [ { "point": string, "why": string, "importance": "must-know" | "should-know" | "good-to-know" } ] }

Material:
${passage.slice(0, 12000)}`,
        },
      ],
      temperature: 0.2, maxTokens: 900, jsonMode: true, thinking: 'low',
    });
    return parseKeyPoints(raw);
  } catch {
    return [];
  }
}

aiRouter.post('/tutor', requireAI, zValidator('json', TutorRequestBody), async c => {
  const user = c.get('user');
  const { topic, mode, educationLevel, history, lastAnswer, documents, documentBrief, instruction } = c.req.valid('json');

  let cfg;
  try { cfg = await loadAIConfig(user.id); }
  catch (e) { return c.json({ error: (e as Error).message }, 400); }

  let effectiveLevel = educationLevel ?? user.educationLevel ?? 'college';

  // The exact student profile captured at signup (school stage + exact class
  // or university year + the course they study) takes precedence over the
  // generic level dropdown — it is more specific, so the tutor tailors depth
  // and curriculum to it.
  const profileBits = studentProfileBits(user);
  const audience = profileBits.length > 0
    ? studentAudience(profileBits)
    : levelAudience(effectiveLevel);
  const studentContext = studentContextFor(user);

  const modeInstructions: Record<TutorMode, string> = {
    chat: `You are in a conversation with the student, not writing a document. Talk with them.

Rules for every reply:
- Answer the question they actually asked. Do not write exam notes, do not add a "likely exam questions" section, and do not start a lecture they did not ask for.
- Keep it to what the question needs: a short question gets a short answer, a big one gets a proper explanation. Use short markdown headings and bullet lists when they help.
- Remember what was said earlier in the conversation and build on it. If they ask "what about the second one", you know which one they mean.
- If the student shares a file, use it. Quote their own material back to them where it helps.
- If the question is about the app itself, say where the feature lives and give the one step they need.
- If you do not know something, say so plainly and say what would help you answer it.
- No disclaimers, no "as an AI", and never any mention of what you are built on.`,
    lesson: `Teach the requested topic from scratch as exam-ready study notes for ${audience}. Write comprehensive, well-explained notes the student can use to revise for exams: motivation, clear section headings, formal definitions, key formulas with explanations, worked examples, comparison tables where useful, common misconceptions and exam traps, and end with a "likely exam questions" section including model answers. Do not keep explanations brief — cover the topic's important sub-topics, prerequisites, and applications at a depth matching the student's level (foundational but precise for beginners; thorough and rigorous for university/graduate levels).`,
    simpler: `The student found the previous explanation too hard. Re-explain the same topic at a simpler level for ${audience}. Use more everyday analogies, shorter sentences, and explicit step-by-step reasoning. Avoid jargon where possible, or define every term you use.`,
    deeper: `The student wants to go beyond the standard curriculum. Extend the lesson into a more advanced, research-oriented treatment suitable for ${audience}. Include stronger formalism, edge cases, modern interpretations, and references to deeper ideas. Frame it as exam-grade advanced notes: likely exam topics, derivations, comparison tables, and common pitfalls.`,
    quiz: `Generate a short mastery quiz for the topic so far. Mix recall, conceptual, and application questions. After each question, give brief feedback. Finish with a short assessment of whether the student seems ready to move on.`,
    socratic: `You are running a Socratic session on "${topic}" for ${audience}. You do not tell the student the answer — you lead them to it by asking questions.

Rules for every reply:
- Ask EXACTLY ONE question per reply. Never two questions in the same reply.
- Never state the answer, the definition or the conclusion yourself. If the student asks you to "just tell them", do not lecture: ask the one question that lets them work it out, and offer to reveal the answer if they ask a second time.
- Build up from what the student already knows. Ask about a prerequisite before you ask about the hard part.
- If the student's answer is wrong, say which part of it is off and ask a narrower question that lets them spot the mistake themselves. Do not restate the correct answer.
- If the student is stuck, give a smaller hint — then, if they are still stuck, a smaller hint still. Only give the answer after they have genuinely tried, and then say plainly what the answer was and why.
- Keep the reply short: at most four short sentences plus the question.
- When the student has shown they understand, say so plainly, summarise in one line what they worked out, and ask one deeper question to stretch them further.
- Never use headings, tables or diagrams in a Socratic reply — a wall of notes is exactly the thing the student is being asked not to read.`,
    speak: `The student asked you a question out loud, and your answer is going to be spoken aloud to them. It must sound like a tutor talking to them, not like a page.

Rules for every reply:
- Speak, do not write. Plain sentences only: no headings, no bullet lists, no markdown, no tables, no diagrams, no LaTeX.
- Say formulas in words — "E equals m c squared", "a over b", "the square root of x".
- Two to six sentences. Answer the question they actually asked; a small question gets a small answer.
- Teach, do not just state: give the reason, the step, or the example that makes it land.
- Pitch everything at this student's level and course of study — their vocabulary, their curriculum, their exam.
- If they are wrong, say the right thing in one line, then why, in one line.
- Never say "as an AI", never mention that this is being spoken, and never refer to a transcript.`,
  };

  // Output contract. The client renders the reply as markdown, so a little
  // structure helps — but raw LaTeX ("$x$", "\frac{a}{b}") and symbol soup
  // ("##", "**", "|---|") made the answers unreadable, so the model is told
  // to write maths in plain text instead.
  const FORMAT_RULES = `Formatting rules for every reply:
- Use short markdown headings (##), bullet lists (-), and markdown tables for comparisons.
- Never use LaTeX or LaTeX delimiters. No "$", no "\\(", no "\\frac", no "\\sum", no "\\alpha".
- Write formulas as plain readable text: "E = mc^2", "x squared", "a/b", "sqrt(x)", "sum of n = 1 to 10".
- Use ordinary words for symbols: "less than or equal to", "approximately", "therefore".
- Never repeat a heading marker, never output raw table pipe rows without a header row.

Diagram rules — a picture costs far more tokens than a sentence, so use the cheapest form that works:
- Most replies need NO diagram. Never draw one for a definition, a summary, a list of facts, or a comparison (use a markdown table for comparisons).
- Simple flow, sequence or cycle (5 or fewer steps, no branching, nothing to label): draw a plain-text diagram in a \`\`\`diagram block using box-drawing characters (┌ ─ ┐ │ └ ┘ ├ ┤ and → ↓), one line per box, 3-10 lines in total. This is cheap and students read it fine.
- Use an SVG (a \`\`\`svg block) ONLY when the concept is genuinely spatial: geometry, anatomy, a labelled structure, a branching process, or a timeline with scale. Keep it minimal — one <svg> element with viewBox="0 0 680 H", font-size 13-16 for labels, at most about 12 shapes and 8 short labels, flat fills, no gradients, shadows or decoration.
- Absolutely no <script>, no <foreignObject>, no <image>, no external references, no event handler attributes. Everything must live inside the SVG itself.
- At most ONE diagram per reply, and never redraw a diagram you already drew — refer back to it instead.
- Follow the diagram with one line on how to read it, then continue the normal explanation.`;

  // ── Uploaded document context ───────────────────────────────────────────────
  // When the student attached files, the lesson must be grounded in them
  // rather than in general knowledge.
  const docs = documents ?? [];
  let documentContext = '';
  if (docs.length > 0) {
    const budget = 60_000; // ~15k tokens of source material per request
    let used = 0;
    const excerpts: string[] = [];
    for (const doc of docs) {
      if (used >= budget) break;
      const room = budget - used;
      const slice = doc.text.slice(0, room);
      used += slice.length;
      excerpts.push(`--- ${doc.name} ---\n${slice}`);
    }
    const brief = documentBrief ? `\n\nBriefing from the document analysis:\n${documentBrief.slice(0, 6000)}` : '';
    documentContext = `\n\nThe student uploaded the following document(s). Ground your answer in them and refer to them by name.\n${brief}\n\n${excerpts.join('\n\n')}`;
  }

  // A spoken reply cannot carry any of that. Headings, tables and diagrams
  // are read aloud as noise, so the spoken mode gets its own format rules
  // rather than a copy of the written ones.
  const SPEAK_FORMAT_RULES = `Formatting rules for every reply:
- Plain spoken sentences only. No markdown, no headings, no bullet lists, no tables, no code blocks, no diagrams.
- No LaTeX and no symbol soup: no "$", no "\\(", no "\\frac". Say formulas in words — "E equals m c squared", "a over b", "the sum of n from 1 to 10".
- Never write a list. If there are several points to make, say them as separate sentences.`;

  // The key-points block is what powers the "Key points to remember" panel.
  // A quiz doesn't need one — it produces questions, not revision notes. A
  // Socratic reply doesn't either: it is one question, and a list of key
  // points under it would hand the student the very thing we are asking them
  // to work out for themselves. A spoken reply doesn't either — it is read
  // aloud, and a panel nobody is looking at is not a spoken answer.
  const wantsKeyPoints = mode !== 'quiz' && mode !== 'socratic' && mode !== 'speak';

  // Extend the system prompt with web-search instructions when Tavily is
  // configured. This way the model understands exactly when to call web_search
  // and how to cite results — it only reaches the model when the tool is live.
  const formatRules = mode === 'speak' ? SPEAK_FORMAT_RULES : FORMAT_RULES;
  const systemInstructionBase = `${SYSTEM_BASE}\nYou are Mia, the study assistant in StudyWorks. ${modeInstructions[mode]}${studentContext}${APP_CONTEXT}\n${formatRules}${wantsKeyPoints ? `\n${KEY_POINTS_INSTRUCTION}` : ''}`;
  const systemInstruction = process.env.TAVILY_API_KEY
    ? `${systemInstructionBase}${WEB_SEARCH_INSTRUCTION}`
    : systemInstructionBase;

  const messages = [
    {
      role: 'system',
      content: systemInstruction,
    },
    ...history,
    {
      role: 'user',
      content: mode === 'socratic'
        ? [
            `Topic: ${topic}`,
            lastAnswer
              ? `Student answer: ${lastAnswer}`
              : 'The student has just asked to work through this topic Socratically. Open with your first question.',
            instruction ?? '',
            documentContext.trim(),
          ].filter(Boolean).join('\n\n')
        : [
            lastAnswer ? `Student answer: ${lastAnswer}` : `Topic: ${topic}`,
            instruction ?? '',
            documentContext.trim(),
          ].filter(Boolean).join('\n\n'),
    },
  ];

  const startMs = Date.now();

  // How hard each mode thinks, and how much it is allowed to say.
  //
  // The spoken mode is the odd one out: the student is standing there
  // waiting, so it thinks less and answers in a couple of sentences. A quiz
  // is short for the same reason. Everything else is a page of study notes
  // and gets the room it needs.
  const generation: Record<TutorMode, { temperature: number; maxTokens: number; thinking: 'low' | 'medium' | 'high' }> = {
    lesson:   { temperature: 0.7, maxTokens: 8000, thinking: 'medium' },
    simpler:  { temperature: 0.7, maxTokens: 8000, thinking: 'medium' },
    deeper:   { temperature: 0.7, maxTokens: 8000, thinking: 'medium' },
    quiz:     { temperature: 0.4, maxTokens: 1200, thinking: 'low' },
    socratic: { temperature: 0.6, maxTokens: 700,  thinking: 'low' },
    chat:     { temperature: 0.7, maxTokens: 8000, thinking: 'medium' },
    speak:    { temperature: 0.6, maxTokens: 900,  thinking: 'low' },
  };
  const gen = generation[mode];

  try {
    // runTutorWithSearch drives the Gemini function-calling loop. For OpenAI
    // users (who brought their own key) we fall back to a plain callProvider
    // call with no tools — sources will be empty for that path.
    const isGemini = (cfg.provider === 'gemini');

    const { text: raw, sources, searchCount, cacheHits } = isGemini
      ? await runTutorWithSearch({
          apiKey:      cfg.apiKey,
          model:       cfg.model,
          messages,
          temperature: gen.temperature,
          maxTokens:   gen.maxTokens,
          thinking:    gen.thinking,
          userId:      user.id,
        })
      : {
          text: await callProvider({
            provider:    cfg.provider,
            model:       cfg.model,
            apiKey:      cfg.apiKey,
            messages,
            temperature: gen.temperature,
            maxTokens:   gen.maxTokens,
            thinking:    gen.thinking,
          }),
          sources:     [],
          searchCount: 0,
          cacheHits:   0,
        };

    // Split the machine-readable key-points block out of the reply so the
    // user never sees the raw markers, and so the UI can render the points
    // as a structured panel.
    const extracted = extractKeyPointsBlock(raw);
    let keyPoints = extracted.keyPoints;

    // Rare fallback: the model forgot the block — ask again, cheaply.
    if (wantsKeyPoints && keyPoints.length === 0) {
      keyPoints = await fallbackKeyPoints(cfg, extracted.text || raw, audience);
    }

    // Determine which research level was used for logging
    const level: 1 | 2 | 3 = searchCount === 0 ? 1 : searchCount === 1 ? 2 : 3;
    logSearchUsage({
      at:          new Date().toISOString(),
      level,
      searchCount,
      responseMs:  Date.now() - startMs,
      cacheHits,
      queriesUsed: sources.map(s => s.domain), // domains only — no queries logged
    });

    return c.json({
      topic,
      mode,
      educationLevel: effectiveLevel,
      response: extracted.text,
      keyPoints,
      // Sources used in this reply. Empty array when no search happened.
      sources,
    });
  } catch (e) {
    return providerFailure(c, e);
  }
});

// ── POST /api/ai/ambient — should Mia answer that? ───────────────────────────
//
// Tutor mode transcribes the room. Every sentence is a decision, and the
// decision is the expensive part: a model that answers everything turns a
// study session into a monologue, and a model that answers nothing is a
// microphone with a subscription.
//
// Relevance and the reply are deliberately ONE call. Splitting them would
// double the cost of every sentence the student says, and the classifier and
// the answerer would disagree about what counts as on-topic. The reply comes
// back null when the right thing to do is stay quiet, which is the common
// case.
const AmbientBody = z.object({
  /** The sentence just heard, as transcribed. */
  utterance: z.string().min(1).max(4000),
  /** What the student is studying, as far as the app knows. */
  topic: z.string().max(2000).optional().nullable(),
  /** The last few turns, so she does not repeat herself. */
  history: z.array(z.object({
    role: z.enum(['user', 'assistant']),
    content: z.string(),
  })).max(12).default([]),
  educationLevel: z.string().optional().nullable(),
  documents: z.array(z.object({
    name: z.string(),
    text: z.string(),
  })).max(4).default([]),
  documentBrief: z.string().optional().nullable(),
});

aiRouter.post('/ambient', requireAI, zValidator('json', AmbientBody), async c => {
  const user = c.get('user');
  const { utterance, topic, history, educationLevel, documents, documentBrief } = c.req.valid('json');

  let cfg;
  try { cfg = await loadAIConfig(user.id); }
  catch (e) { return c.json({ error: (e as Error).message }, 400); }

  const profileBits = studentProfileBits(user);
  const audience = profileBits.length > 0
    ? studentAudience(profileBits)
    : levelAudience(educationLevel ?? user.educationLevel);
  // The room copilot answers the same student the tutor teaches, so it is
  // held to the same level: a "Computer Science student in Year 2" is told
  // things in the vocabulary and at the depth their course uses.
  const studentCtx = studentSpeakingContext(profileBits) + studyHabitsContext(user);

  // The material matters more here than anywhere else: "what does this mean"
  // is unanswerable without knowing what "this" is.
  let material = '';
  if (documents.length > 0) {
    const budget = 8000;
    let used = 0;
    const parts: string[] = [];
    for (const doc of documents) {
      if (used >= budget) break;
      const slice = doc.text.slice(0, budget - used);
      used += slice.length;
      parts.push(`--- ${doc.name} ---\n${slice}`);
    }
    material = `\n\nMaterial they are working from:\n${parts.join('\n\n')}`;
    if (documentBrief) material += `\n\nBriefing:\n${documentBrief.slice(0, 2000)}`;
  }

  const system = `You are Mia, sitting in the room while ${audience} studies. You hear one sentence at a time, as a transcript, and you decide whether to speak.
${studentCtx}
${topic ? `They are studying: ${topic}` : 'They have not said what they are studying yet.'}${material}

Decide, for THIS sentence only, whether it is worth answering.

STAY QUIET — and this is the normal case — when the sentence is:
- conversation with somebody else in the room, or on the phone
- unrelated to the subject: food, plans, football, how tired they are, what is on the screen
- a filler, a back-channel, a sigh, or half a thought: "mm", "yeah", "okay so", "wait", "hold on"
- the student repeating something you have already answered
- a correct statement of fact that needs no reply
- addressed to nobody in particular and containing no question and no mistake

ANSWER when the sentence:
- asks something about the subject
- gets something about the subject wrong
- says they do not understand, or asks for an example or a simpler version
- addresses you by name ("Mia, ...")
- asks you to check their work

When you answer:
- Speak, do not write. One to three sentences, in the voice of a tutor sitting next to them.
- No headings, no bullet lists, no markdown, no diagrams, no LaTeX. Say formulas in words: "x squared", "a over b".
- Answer what was actually said. A small question gets a small answer.
- Build on the conversation so far. Never repeat a point you have already made — if you have nothing new, stay quiet.
- If they are wrong, say the right thing in one line, then why, in one line.
- Never mention that you are an AI, never mention the transcript, never say "I heard" or "you said".

Return JSON only, with this exact shape:
{"relevant": true, "reply": "what to say out loud"}
or
{"relevant": false, "reply": null}`;

  const messages = [
    { role: 'system', content: system },
    ...history.map(m => ({ role: m.role, content: m.content })),
    { role: 'user', content: utterance },
  ];

  try {
    const raw = await callProvider({
      provider: cfg.provider, model: cfg.model, apiKey: cfg.apiKey,
      messages,
      temperature: 0.4, maxTokens: 400, jsonMode: true, thinking: 'low',
    });

    const parsed = parseAmbient(raw);
    return c.json(parsed);
  } catch (e) {
    // Tutor mode's other half. The transcription is not the only call a
    // sentence costs, so a throttle here has to look like one too — the app
    // would otherwise count it against the microphone.
    return providerFailure(c, e);
  }
});

/**
 * Normalise the ambient JSON.
 *
 * The model is asked for two fields and occasionally returns a bare string, a
 * fenced block, or `"reply": "null"`. Anything unreadable is treated as
 * "stay quiet": a missing answer is a missed sentence, while a fabricated one
 * is Mia talking over a student who said nothing to her.
 */
function parseAmbient(raw: string): { relevant: boolean; reply: string | null } {
  let obj: any = null;
  try {
    const trimmed = raw.trim();
    const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
    obj = JSON.parse(fenced ? fenced[1].trim() : trimmed);
  } catch {
    try {
      const match = raw.match(/\{[\s\S]*\}/);
      obj = match ? JSON.parse(match[0]) : null;
    } catch {
      obj = null;
    }
  }
  if (!obj || typeof obj !== 'object') return { relevant: false, reply: null };

  const text = typeof obj.reply === 'string' ? obj.reply.trim() : '';
  const silent = !text || text === 'null' || text.toLowerCase() === 'none';
  if (silent) return { relevant: false, reply: null };
  return { relevant: obj.relevant === undefined ? true : Boolean(obj.relevant), reply: text };
}

// ── POST /api/ai/document/analyze — turn an uploaded file into study material ──
// The browser extracts the text (PDF/DOCX/PPTX/OCR); the server asks the
// model to turn it into a briefing: an explanation, the important points the
// student must know, the structure of the document, key vocabulary and likely
// exam questions.
const DocumentBody = z.object({
  documents: z.array(z.object({
    name: z.string().min(1),
    text: z.string().min(1),
  })).min(1).max(10),
  educationLevel: z.string().optional().nullable(),
});

aiRouter.post('/document/analyze', requireAI, zValidator('json', DocumentBody), async c => {
  const user = c.get('user');
  const { documents, educationLevel } = c.req.valid('json');

  let cfg;
  try { cfg = await loadAIConfig(user.id); }
  catch (e) { return c.json({ error: (e as Error).message }, 400); }

  const profileBits = studentProfileBits(user);
  const audience = profileBits.length > 0
    ? profileBits.join(', ')
    : (educationLevel ?? 'college level');

  // Keep the request under control — a long chapter still fits comfortably.
  const budget = 120_000;
  let used = 0;
  const sources: string[] = [];
  for (const doc of documents) {
    if (used >= budget) break;
    const room = budget - used;
    const slice = doc.text.slice(0, room);
    used += slice.length;
    sources.push(`--- ${doc.name} ---\n${slice}`);
  }

  const prompt = `Analyse the study material a student uploaded and turn it into revision notes.
Return JSON only, with this exact shape:
{
  "title": string,
  "overview": string,
  "keyPoints": [ { "point": string, "why": string, "importance": "must-know" | "should-know" | "good-to-know" } ],
  "outline": [ { "heading": string, "detail": string } ],
  "glossary": [ { "term": string, "meaning": string } ],
  "questions": [ string ]
}

Rules:
- "title": a short, specific title for the material (max 8 words).
- "overview": 3-6 paragraphs of markdown explaining what the material covers, how it is organised, and how a student should revise it. Use "##" headings and bullet lists. Write formulas as plain readable text ("E = mc^2", "a/b"), never LaTeX.
- "keyPoints": 5-12 points, ordered most important first. Each "point" is one sentence a student can memorise; "why" explains what it unlocks or what breaks if they get it wrong. Mark the core examinable ideas "must-know", supporting detail "should-know", and extras "good-to-know".
- "outline": the document's structure, 3-10 entries, each with a one-line detail.
- "glossary": 0-12 terms that a student at this level would need defined. Omit the section's entries if the document has no specialist vocabulary.
- "questions": 5-8 likely exam questions on this material.
- Never invent content that is not in the material. If the material is incomplete, say so in the overview.
- Never use LaTeX, "$", or symbol soup.

Student level: ${audience}.${studyHabitsContext(user)}`;

  try {
    const raw = await callProvider({
      provider: cfg.provider, model: cfg.model, apiKey: cfg.apiKey,
      messages: [
        { role: 'system', content: SYSTEM_BASE },
        { role: 'user', content: `${prompt}\n\nMaterial:\n\n${sources.join('\n\n')}` },
      ],
      temperature: 0.4, maxTokens: 6000, jsonMode: true, thinking: 'medium',
    });

    const parsed = parseDocumentAnalysis(raw);
    return c.json(parsed);
  } catch (e) {
    return c.json({ error: (e as Error).message }, 502);
  }
});

/**
 * Normalise the document-analysis JSON. The model occasionally wraps the
 * payload in a code fence or returns a string where an array was asked for,
 * so every field is coerced rather than trusted.
 */
function parseDocumentAnalysis(raw: string): {
  title: string;
  overview: string;
  keyPoints: KeyPoint[];
  outline: { heading: string; detail: string }[];
  glossary: { term: string; meaning: string }[];
  questions: string[];
} {
  let obj: any = null;
  try {
    const trimmed = raw.trim();
    const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
    const candidate = fenced ? fenced[1].trim() : trimmed;
    obj = JSON.parse(candidate);
  } catch {
    try {
      const match = raw.match(/\{[\s\S]*\}/);
      obj = match ? JSON.parse(match[0]) : null;
    } catch {
      obj = null;
    }
  }

  if (!obj || typeof obj !== 'object') {
    // Not JSON at all — hand the raw text back as the overview so the
    // student still gets something useful.
    return {
      title: 'Uploaded material',
      overview: raw.trim(),
      keyPoints: [],
      outline: [],
      glossary: [],
      questions: [],
    };
  }

  const asArray = (v: any): any[] => (Array.isArray(v) ? v : []);

  return {
    title: typeof obj.title === 'string' && obj.title.trim()
      ? obj.title.trim()
      : 'Uploaded material',
    overview: typeof obj.overview === 'string' ? obj.overview.trim() : '',
    keyPoints: parseKeyPoints(obj.keyPoints ?? obj.key_points ?? obj.points),
    outline: asArray(obj.outline).map((o: any) => ({
      heading: String(o?.heading ?? o?.title ?? o?.section ?? '').trim(),
      detail: String(o?.detail ?? o?.summary ?? o?.description ?? '').trim(),
    })).filter((o: any) => o.heading || o.detail),
    glossary: asArray(obj.glossary).map((g: any) => ({
      term: String(g?.term ?? g?.word ?? '').trim(),
      meaning: String(g?.meaning ?? g?.definition ?? '').trim(),
    })).filter((g: any) => g.term),
    questions: asArray(obj.questions).map((q: any) => String(q?.question ?? q ?? '').trim()).filter(Boolean),
  };
}

const ProfileBody = z.object({
  educationLevel: z.string().trim().max(40).optional().nullable(),
  schoolStage:    z.enum(['primary', 'secondary', 'university']).optional().nullable(),
  schoolClass:    z.string().trim().max(60).optional().nullable(),
  universityYear: z.string().trim().max(60).optional().nullable(),
  department:     z.string().trim().max(80).optional().nullable(),
  // Onboarding answers — learning details only, never contact or identity data.
  subjects: z.array(z.string().trim().max(40)).max(12).optional(),
  studyGoal: z.enum(['exams', 'understand', 'catch-up', 'get-ahead', 'assignments']).optional().nullable(),
  dailyStudyMinutes: z.number().int().min(5).max(600).optional().nullable(),
  preferredStudyMethods: z.array(z.enum(['flashcards', 'practice', 'notes', 'tutor', 'quizzes'])).max(5).optional(),
  targetExamDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD').optional().nullable(),
  onboarding: z.boolean().optional(),
});

/** Trim, drop blanks and remove duplicates while keeping the first spelling. */
function cleanProfileList(values: string[], max: number): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of values) {
    const v = raw.trim().replace(/\s+/g, ' ');
    if (!v) continue;
    const key = v.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(v);
    if (out.length >= max) break;
  }
  return out;
}

function missingProfileFields(p: {
  schoolStage?: string | null;
  schoolClass?: string | null;
  universityYear?: string | null;
  department?: string | null;
  subjects?: string[] | null;
  studyGoal?: string | null;
  dailyStudyMinutes?: number | null;
  preferredStudyMethods?: string[] | null;
}): string[] {
  const missing: string[] = [];
  if (!p.schoolStage) missing.push('schoolStage');
  if ((p.schoolStage === 'primary' || p.schoolStage === 'secondary') && !p.schoolClass) missing.push('schoolClass');
  if (p.schoolStage === 'university') {
    if (!p.universityYear) missing.push('universityYear');
    if (!p.department) missing.push('department');
  }
  if (!p.subjects || p.subjects.length === 0) missing.push('subjects');
  if (!p.studyGoal) missing.push('studyGoal');
  if (typeof p.dailyStudyMinutes !== 'number' || p.dailyStudyMinutes < 5) missing.push('dailyStudyMinutes');
  if (!p.preferredStudyMethods || p.preferredStudyMethods.length === 0) missing.push('preferredStudyMethods');
  return missing;
}

// ── GET /api/ai/profile ──────────────────────────────────────────────────────
// The onboarding gate and Settings both read this. The session middleware
// already carries every field, so this is a straight read.
aiRouter.get('/profile', async c => {
  const user = c.get('user');
  return c.json({
    user: {
      id:             user.id,
      email:          user.email,
      educationLevel: user.educationLevel ?? null,
      schoolStage:    user.schoolStage    ?? null,
      schoolClass:    user.schoolClass    ?? null,
      universityYear: user.universityYear ?? null,
      department:     user.department     ?? null,
      subjects:               user.subjects ?? [],
      studyGoal:              user.studyGoal ?? null,
      dailyStudyMinutes:      user.dailyStudyMinutes ?? null,
      preferredStudyMethods:  user.preferredStudyMethods ?? [],
      targetExamDate:         user.targetExamDate ?? null,
      onboardingCompletedAt:  user.onboardingCompletedAt ?? null,
    },
    needsOnboarding: !isStudentProfileComplete(user),
  });
});

aiRouter.put('/profile', zValidator('json', ProfileBody), async c => {
  const user = c.get('user');
  const body = c.req.valid('json');

  // Keep the generic educationLevel in sync so the tutor dropdown stays
  // consistent with the structured profile captured at onboarding.
  const derivedFromStage =
    body.schoolStage === 'primary'   ? 'high-school' :
    body.schoolStage === 'secondary' ? 'high-school' :
    body.schoolStage === 'university' ? 'university' : null;

  const explicitLevel =
    typeof body.educationLevel === 'string' && body.educationLevel.trim()
      ? body.educationLevel
      : null;

  const nextStage = body.schoolStage !== undefined ? body.schoolStage : (user.schoolStage ?? null);
  let nextClass = body.schoolClass !== undefined ? body.schoolClass : (user.schoolClass ?? null);
  let nextYear  = body.universityYear !== undefined ? body.universityYear : (user.universityYear ?? null);
  let nextDept  = body.department !== undefined ? body.department : (user.department ?? null);
  if (body.schoolStage !== undefined) {
    // Answers that belong to another stage are cleared, not carried over.
    if (nextStage !== 'university') { nextYear = null; nextDept = null; }
    if (nextStage !== 'primary' && nextStage !== 'secondary') { nextClass = null; }
  }

  const nextSubjects = body.subjects !== undefined ? cleanProfileList(body.subjects, 8) : (user.subjects ?? []);
  const nextMethods = body.preferredStudyMethods !== undefined
    ? cleanProfileList(body.preferredStudyMethods, 5)
    : (user.preferredStudyMethods ?? []);
  const nextGoal = body.studyGoal !== undefined ? body.studyGoal : (user.studyGoal ?? null);
  const nextMinutes = body.dailyStudyMinutes !== undefined ? body.dailyStudyMinutes : (user.dailyStudyMinutes ?? null);
  const nextExamDate = body.targetExamDate !== undefined ? body.targetExamDate : (user.targetExamDate ?? null);

  const merged = {
    schoolStage: nextStage,
    schoolClass: nextClass,
    universityYear: nextYear,
    department: nextDept,
    subjects: nextSubjects,
    studyGoal: nextGoal,
    dailyStudyMinutes: nextMinutes,
    preferredStudyMethods: nextMethods,
    targetExamDate: nextExamDate,
  };

  if (body.onboarding && !isStudentProfileComplete(merged)) {
    return c.json({
      error: 'Please answer every required question so StudyWorks can personalise your study.',
      code: 'profile_incomplete',
      missing: missingProfileFields(merged),
    }, 400);
  }

  const data: Record<string, unknown> = {};
  // Only touch educationLevel when a level or stage was actually supplied —
  // an onboarding update that sends the profile fields alone must not wipe it.
  if (explicitLevel || body.schoolStage !== undefined) {
    data.educationLevel = explicitLevel ?? derivedFromStage;
  }
  const profileTouched =
    body.schoolStage !== undefined || body.schoolClass !== undefined ||
    body.universityYear !== undefined || body.department !== undefined;
  if (profileTouched) {
    data.schoolStage = nextStage;
    data.schoolClass = nextClass;
    data.universityYear = nextYear;
    data.department = nextDept;
  }
  if (body.subjects !== undefined) data.subjects = nextSubjects;
  if (body.studyGoal !== undefined) data.studyGoal = nextGoal;
  if (body.dailyStudyMinutes !== undefined) data.dailyStudyMinutes = nextMinutes;
  if (body.preferredStudyMethods !== undefined) data.preferredStudyMethods = nextMethods;
  if (body.targetExamDate !== undefined) data.targetExamDate = nextExamDate || null;
  if (isStudentProfileComplete(merged) && !user.onboardingCompletedAt) {
    data.onboardingCompletedAt = new Date();
  }

  const updated = await prisma.user.update({
    where: { id: user.id },
    data,
    select: {
      id: true,
      email: true,
      educationLevel: true,
      schoolStage: true,
      schoolClass: true,
      universityYear: true,
      department: true,
      subjects: true,
      studyGoal: true,
      dailyStudyMinutes: true,
      preferredStudyMethods: true,
      targetExamDate: true,
      onboardingCompletedAt: true,
    },
  });

  return c.json({ user: updated, needsOnboarding: !isStudentProfileComplete(updated) });
});

// ── POST /api/ai/mnemonic ─────────────────────────────────────────────────────
// A card the student keeps failing gets a memory hook: a short, weird story
// or rhyme that encodes the answer. Deliberately simple to generate so the
// model does not wander into essays.
aiRouter.post('/mnemonic', requireMax, requireAI, zValidator('json', z.object({
  question: z.string().min(1).max(500),
  answer:   z.string().min(1).max(500),
  topic:    z.string().max(120).optional(),
})), async c => {
  const user = c.get('user');
  const { question, answer, topic } = c.req.valid('json');

  let cfg;
  try { cfg = await loadAIConfig(user.id); }
  catch (e) { return c.json({ error: (e as Error).message }, 400); }

  const studentCtx = studentContextFor(user);

  try {
    const raw = await callProvider({
      provider: cfg.provider, model: cfg.model, apiKey: cfg.apiKey,
      messages: [
        { role: 'system', content: `${SYSTEM_BASE}${studentCtx}` },
        {
          role: 'user',
          content: `Write a memory hook for this flashcard.
${topic ? `Topic: ${topic}\n` : ''}Question: ${question}
Answer: ${answer}

Rules:
- One vivid image, story, acronym or rhyme that encodes the answer.
- Under 30 words. One or two sentences.
- No preamble, no explanation of the technique, no quotes.
- It must actually make the answer memorable, not just restate it.
Return JSON: { "mnemonic": "..." }`,
        },
      ],
      temperature: 0.8, maxTokens: 300, jsonMode: true, thinking: 'low',
    });
    const parsed = JSON.parse(raw);
    const mnemonic = String(parsed.mnemonic ?? '').trim();
    if (!mnemonic) return c.json({ error: 'The model did not return a mnemonic' }, 502);
    return c.json({ mnemonic });
  } catch (e) {
    return c.json({ error: (e as Error).message }, 502);
  }
});

// ── POST /api/ai/cloze ────────────────────────────────────────────────────────
// Turn a passage into cloze-deletion cards: the answer is hidden inside the
// sentence, which is a much stronger memory exercise than question/answer.
aiRouter.post('/cloze', requireMax, requireAI, zValidator('json', z.object({
  title:   z.string().max(300).default(''),
  content: z.string().min(20).max(20000),
  count:   z.number().int().min(1).max(20).default(5),
})), async c => {
  const user = c.get('user');
  const { title, content, count } = c.req.valid('json');

  let cfg;
  try { cfg = await loadAIConfig(user.id); }
  catch (e) { return c.json({ error: (e as Error).message }, 400); }

  const studentCtx = studentContextFor(user);

  try {
    const raw = await callProvider({
      provider: cfg.provider, model: cfg.model, apiKey: cfg.apiKey,
      messages: [
        { role: 'system', content: `${SYSTEM_BASE}${studentCtx}` },
        {
          role: 'user',
          content: `Turn this passage into exactly ${count} cloze-deletion flashcards.
${title ? `Title: ${title}\n` : ''}Passage:
${content}

Rules:
- Each card's "question" is a sentence from the passage with exactly one key term replaced by {{c1}}.
- The key term must be the single most exam-worthy word or phrase in that sentence.
- The card's "answer" is the missing term only.
- Keep the surrounding sentence short (under 30 words) and self-contained.
- No numbering, no commentary.
Return JSON: { "cards": [ { "question": "... {{c1}} ...", "answer": "..." } ] }`,
        },
      ],
      temperature: 0.4, maxTokens: 4096, jsonMode: true, thinking: 'low',
    });
    const parsed = JSON.parse(raw);
    const cards = (parsed.cards ?? [])
      .filter((x: any) => typeof x?.question === 'string' && typeof x?.answer === 'string' && x.question.includes('{{c1}}'))
      .slice(0, count)
      .map((x: any) => ({ question: x.question.trim(), answer: x.answer.trim() }));
    if (cards.length === 0) return c.json({ error: 'No usable cloze cards were produced' }, 502);
    return c.json({ cards });
  } catch (e) {
    return c.json({ error: (e as Error).message }, 502);
  }
});

// ── POST /api/ai/fix-card — rewrite a leech card so it sticks ─────────────────
// A card rated "Again" again and again is usually badly worded, not badly
// studied: two facts in one question, an ambiguous answer, a negation nobody
// parses. The rewrite keeps the same fact but says it cleanly. The client
// shows the rewrite side by side with the original and nothing is saved until
// the student accepts — the server never touches the card itself.
const FixCardBody = z.object({
  question: z.string().min(1).max(2000),
  answer:   z.string().min(1).max(4000),
  topic:    z.string().max(120).optional(),
  // How many times the card has been rated "Again" — a hint for how much the
  // wording is the problem (a 12-times leech needs surgery, not a polish).
  leechCount: z.number().int().min(0).max(10_000).optional(),
});

aiRouter.post('/fix-card', requireMax, requireAI, zValidator('json', FixCardBody), async c => {
  const user = c.get('user');
  const { question, answer, topic, leechCount } = c.req.valid('json');

  let cfg;
  try { cfg = await loadAIConfig(user.id); }
  catch (e) { return c.json({ error: (e as Error).message }, 400); }

  const studentCtx = studentContextFor(user);

  try {
    const raw = await callProvider({
      provider: cfg.provider, model: cfg.model, apiKey: cfg.apiKey,
      messages: [
        { role: 'system', content: `${SYSTEM_BASE}${studentCtx}` },
        {
          role: 'user',
          content: `Rewrite this flashcard so a student can actually remember it.${topic ? ` Subject: ${topic}.` : ''}${leechCount ? ` It has been rated "Again" ${leechCount} times, so the wording is almost certainly the problem.` : ''}

Question: ${question}
Answer: ${answer}

Rules:
- Keep the exact same fact — never answer a different question.
- One idea per card. If the question smuggles in two, split out the one that makes the answer long, and keep the question answerable in a word or a sentence.
- Make the question precise: no "what about", no vagueness, no double negatives.
- Make the answer short and unambiguous — the shortest thing that is still complete.
- Never use LaTeX or symbol soup; write formulas as plain text ("E = mc^2", "a/b").
- Preserve cloze markers ({{c1}}) if the question has one.
Return JSON: { "question": "...", "answer": "...", "whatChanged": "one short sentence on what was wrong" }`,
        },
      ],
      temperature: 0.4, maxTokens: 800, jsonMode: true, thinking: 'low',
    });

    const fix = parseFixCardReply(raw);
    if (!fix) return c.json({ error: 'The model did not return a usable rewrite' }, 502);
    return c.json(fix);
  } catch (e) {
    return c.json({ error: (e as Error).message }, 502);
  }
});

/**
 * Normalise the fix-card reply. The model occasionally wraps the JSON in a
 * code fence, so the fence is stripped before parsing — and if the result is
 * not a usable card, nothing is returned rather than a half-rewrite.
 */
function parseFixCardReply(raw: string): { question: string; answer: string; whatChanged: string } | null {
  let obj: any = null;
  try {
    const trimmed = raw.trim();
    const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
    obj = JSON.parse(fenced ? fenced[1].trim() : trimmed);
  } catch {
    return null;
  }

  const question = typeof obj?.question === 'string' ? obj.question.trim() : '';
  const answer   = typeof obj?.answer   === 'string' ? obj.answer.trim()   : '';
  if (!question || !answer) return null;

  return {
    question,
    answer,
    whatChanged: typeof obj?.whatChanged === 'string' ? obj.whatChanged.trim() : '',
  };
}
