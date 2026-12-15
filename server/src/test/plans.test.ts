/**
 * The Free / Pro / Max split.
 *
 * The client's plan table lives in `src/config/plans.ts`; this is the
 * server's mirror, and these tests pin down what the server actually
 * enforces: the numbers, the gates, and the unfurl helper's SSRF guard.
 */
import { describe, it, expect } from 'vitest';
import { buildTestApp, prismaMock } from './helpers.js';
import { limitsFor, normalizeTier, tierAtLeast, PLAN_LIMITS } from '../lib/plans.js';
import { classifyUrl, isPrivateHost, readPageMeta, unfurlUrl } from '../routes/unfurl.js';

const user = (tier: 'FREE' | 'PRO' | 'MAX') => ({ id: 'u1', email: 'a@b.com', name: 'A', tier });

describe('plan table', () => {
  it('keeps the free basics but caps them', () => {
    expect(PLAN_LIMITS.FREE.items).toBe(50);
    expect(PLAN_LIMITS.FREE.highlightsPerItem).toBe(3);
    expect(PLAN_LIMITS.FREE.personalNotesPerItem).toBe(1);
    expect(PLAN_LIMITS.FREE.personalNoteChars).toBe(200);
    expect(PLAN_LIMITS.FREE.aiActionsPerMonth).toBe(20);
    expect(PLAN_LIMITS.FREE.ttsCharsPerDay).toBe(5_000);
  });

  it('lifts the content caps on Pro and raises the AI allowance on Max', () => {
    expect(PLAN_LIMITS.PRO.items).toBeNull();
    expect(PLAN_LIMITS.PRO.highlightsPerItem).toBeNull();
    expect(PLAN_LIMITS.PRO.aiActionsPerMonth).toBe(1_000);
    expect(PLAN_LIMITS.MAX.items).toBeNull();
    expect(PLAN_LIMITS.MAX.aiActionsPerMonth).toBe(5_000);
    expect(PLAN_LIMITS.MAX.ttsCharsPerDay).toBeGreaterThan(PLAN_LIMITS.PRO.ttsCharsPerDay);
  });

  it('orders the tiers Free < Pro < Max', () => {
    expect(tierAtLeast('PRO', 'PRO')).toBe(true);
    expect(tierAtLeast('MAX', 'PRO')).toBe(true);
    expect(tierAtLeast('PRO', 'MAX')).toBe(false);
    expect(tierAtLeast('FREE', 'PRO')).toBe(false);
    expect(normalizeTier('max')).toBe('MAX');
    expect(normalizeTier('nonsense')).toBe('FREE');
    expect(limitsFor(undefined).items).toBe(50);
  });
});

describe('the price list', () => {
  it('publishes Pro and Max prices, with Max above Pro', async () => {
    const { request } = await buildTestApp();
    const res = await request('/api/paystack/prices');
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.currency).toBe('NGN');
    expect(body.monthly).toBe(3000);
    expect(body.studentMonthly).toBe(2000);
    expect(body.maxMonthly).toBe(6000);
    expect(body.maxStudentMonthly).toBe(4500);
    expect(body.maxYearly).toBeGreaterThan(body.yearly);
    expect(body.maxStudentYearly).toBeGreaterThan(body.studentYearly);
  });
});

describe('gates — folders and email-to-save are Pro', () => {
  it('blocks a Free user from creating a folder', async () => {
    const { request, login } = await buildTestApp();
    login(user('FREE'));
    const res = await request('/api/folders', {
      method: 'POST',
      body: JSON.stringify({ name: 'Biology' }),
    });
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.requiredTier).toBe('PRO');
    expect(body.upgradeUrl).toBe('/pricing');
  });

  it('lets a Pro user create a folder', async () => {
    const { request, login } = await buildTestApp();
    login(user('PRO'));
    prismaMock.folder.create.mockResolvedValueOnce({ id: 'f1', name: 'Biology' } as any);
    const res = await request('/api/folders', {
      method: 'POST',
      body: JSON.stringify({ name: 'Biology' }),
    });
    expect(res.status).toBe(201);
  });

  it('blocks a Free user from the email-to-save address', async () => {
    const { request, login } = await buildTestApp();
    login(user('FREE'));
    const res = await request('/api/email-save/address');
    expect(res.status).toBe(403);
    expect((await res.json()).requiredTier).toBe('PRO');
  });
});

describe('gates — Quiz Battle and Study Rooms are free, Duels are Max', () => {
  it('lets a Free user reach the quiz room handler', async () => {
    const { request, login } = await buildTestApp();
    login(user('FREE'));
    const res = await request('/api/game/rooms', {
      method: 'POST',
      body: JSON.stringify({ source: 'topic', topic: 'Cells' }),
    });
    // Past the gate: validation or a 201, never a plan block.
    expect(res.status).not.toBe(403);
  });

  it('blocks Pro from creating a duel', async () => {
    const { request, login } = await buildTestApp();
    login(user('PRO'));
    const res = await request('/api/duels', {
      method: 'POST',
      body: JSON.stringify({ source: 'topic', topic: 'Cells' }),
    });
    expect(res.status).toBe(403);
    expect((await res.json()).requiredTier).toBe('MAX');
  });

  it('lets Max reach the duel handler', async () => {
    const { request, login } = await buildTestApp();
    login(user('MAX'));
    const res = await request('/api/duels', {
      method: 'POST',
      body: JSON.stringify({ source: 'topic', topic: 'Cells' }),
    });
    expect(res.status).not.toBe(403);
  });
});

describe('study rooms — Free gets a daily allowance', () => {
  const open = (request: any) => request('/api/study-room', {
    method: 'POST',
    body: JSON.stringify({ name: 'Physics' }),
  });

  it('lets a Free user open 3 rooms a day, then answers 429', async () => {
    const { request, login } = await buildTestApp();
    login(user('FREE'));
    for (let i = 0; i < 3; i++) {
      const res = await open(request);
      expect(res.status).toBe(201);
      expect(res.headers.get('X-StudyRoom-Quota-Limit')).toBe('3');
      expect(res.headers.get('X-StudyRoom-Quota-Remaining')).toBe(String(2 - i));
    }
    const blocked = await open(request);
    expect(blocked.status).toBe(429);
    const body = await blocked.json();
    expect(body.code).toBe('study_room_quota');
    expect(body.limit).toBe(3);
    expect(body.used).toBe(3);
    expect(body.upgradeUrl).toBe('/pricing');
  });

  it('sizes the allowance by plan', async () => {
    const pro = await buildTestApp();
    pro.login(user('PRO'));
    expect((await open(pro.request)).headers.get('X-StudyRoom-Quota-Limit')).toBe('20');

    const max = await buildTestApp();
    max.login(user('MAX'));
    const res = await open(max.request);
    expect(res.status).toBe(201);
    expect(res.headers.get('X-StudyRoom-Quota-Limit')).toBeNull();
  });

  it('treats an active trial as Pro', async () => {
    const { request, login } = await buildTestApp();
    login({ ...user('FREE'), trialDaysLeft: 5 });
    expect((await open(request)).headers.get('X-StudyRoom-Quota-Limit')).toBe('20');
  });
});

describe('custom AI prompts are Max', () => {
  const save = (request: any, extra: Record<string, unknown>) => request('/api/ai/settings', {
    method: 'PUT',
    body: JSON.stringify({
      provider: 'gemini', model: 'gemini-4-hydrogen', enabled: true, ...extra,
    }),
  });

  it('does not store custom prompts for Pro', async () => {
    const { request, login } = await buildTestApp();
    login(user('PRO'));
    prismaMock.aISettings.findUnique.mockResolvedValueOnce(null);
    prismaMock.aISettings.upsert.mockImplementation((args: any) => Promise.resolve({
      id: 's1', userId: 'u1', ...args.create,
    } as any));
    const res = await save(request, { customSummaryPrompt: 'ONLY FOR MAX' });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.customSummaryPrompt).toBeNull();
    const call = prismaMock.aISettings.upsert.mock.calls[0][0];
    expect(call.create.customSummaryPrompt).toBeNull();
    expect(call.update.customSummaryPrompt).toBeNull();
  });

  it('stores custom prompts for Max', async () => {
    const { request, login } = await buildTestApp();
    login(user('MAX'));
    prismaMock.aISettings.findUnique.mockResolvedValueOnce(null);
    prismaMock.aISettings.upsert.mockImplementation((args: any) => Promise.resolve({
      id: 's1', userId: 'u1', ...args.create,
    } as any));
    const res = await save(request, { customSummaryPrompt: 'ONLY FOR MAX' });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.customSummaryPrompt).toBe('ONLY FOR MAX');
  });
});

describe('gates — free content caps on notes', () => {
  it('stops a Free user at 3 highlights per note', async () => {
    const { request, login } = await buildTestApp();
    login(user('FREE'));
    prismaMock.note.findFirst.mockResolvedValue({ id: 'n1', userId: 'u1' } as any);
    prismaMock.highlight.count.mockResolvedValueOnce(3);

    const res = await request('/api/notes/n1/highlights', {
      method: 'POST',
      body: JSON.stringify({ text: 'x', color: 'yellow' }),
    });
    expect(res.status).toBe(403);
    expect((await res.json()).limit).toBe(3);
  });

  it('does not count highlights for a Pro user', async () => {
    const { request, login } = await buildTestApp();
    login(user('PRO'));
    prismaMock.note.findFirst.mockResolvedValue({ id: 'n1', userId: 'u1' } as any);
    prismaMock.highlight.create.mockResolvedValueOnce({ id: 'h1' } as any);

    const res = await request('/api/notes/n1/highlights', {
      method: 'POST',
      body: JSON.stringify({ text: 'x', color: 'yellow' }),
    });
    expect(res.status).toBe(201);
    expect(prismaMock.highlight.count).not.toHaveBeenCalled();
  });

  it('caps a Free user at 200 characters per personal note', async () => {
    const { request, login } = await buildTestApp();
    login(user('FREE'));
    prismaMock.note.findFirst.mockResolvedValue({ id: 'n1', userId: 'u1' } as any);

    const res = await request('/api/notes/n1/personal-notes', {
      method: 'POST',
      body: JSON.stringify({ content: 'x'.repeat(201) }),
    });
    expect(res.status).toBe(403);
    expect((await res.json()).limit).toBe(200);
  });

  it('caps a Free user at one personal note per item', async () => {
    const { request, login } = await buildTestApp();
    login(user('FREE'));
    prismaMock.note.findFirst.mockResolvedValue({ id: 'n1', userId: 'u1' } as any);
    prismaMock.personalNote.count.mockResolvedValueOnce(1);

    const res = await request('/api/notes/n1/personal-notes', {
      method: 'POST',
      body: JSON.stringify({ content: 'ok' }),
    });
    expect(res.status).toBe(403);
    expect((await res.json()).limit).toBe(1);
  });
});

describe('unfurl — save from URL', () => {
  it('classifies links', () => {
    expect(classifyUrl(new URL('https://www.youtube.com/watch?v=abc'))).toBe('youtube');
    expect(classifyUrl(new URL('https://youtu.be/abc'))).toBe('youtube');
    expect(classifyUrl(new URL('https://x.com/someone/status/1'))).toBe('twitter');
    expect(classifyUrl(new URL('https://example.com/notes/lecture.pdf'))).toBe('file');
    expect(classifyUrl(new URL('https://example.com/article'))).toBe('article');
  });

  it('refuses addresses inside the server network', () => {
    for (const host of ['localhost', 'foo.local', '127.0.0.1', '10.0.0.5', '192.168.1.1',
      '172.20.1.1', '169.254.169.254', '::1', 'fd00::1', 'fe80::1']) {
      expect(isPrivateHost(host), host).toBe(true);
    }
    for (const host of ['example.com', '8.8.8.8', '172.32.0.1', 'youtube.com']) {
      expect(isPrivateHost(host), host).toBe(false);
    }
  });

  it('reads og: and twitter: meta tags, falling back to <title>', () => {
    const meta = readPageMeta(`
      <html><head>
        <title>Plain title</title>
        <meta property="og:title" content="OG &amp; title" />
        <meta name="twitter:image" content="https://img/x.png" />
        <meta property="og:description" content="A description">
      </head></html>`);
    expect(meta['og:title']).toBe('OG & title');
    expect(meta['twitter:image']).toBe('https://img/x.png');
    expect(meta['og:description']).toBe('A description');
  });

  it('rejects a private URL', async () => {
    await expect(unfurlUrl('http://127.0.0.1:8080/admin')).rejects.toThrow(/private/i);
    await expect(unfurlUrl('not a url')).rejects.toThrow(/valid link/i);
    await expect(unfurlUrl('javascript:alert(1)')).rejects.toThrow(/http/i);
  });

  it('returns a filename for a file link without fetching it', async () => {
    const res = await unfurlUrl('https://example.com/papers/lecture%201.pdf');
    expect(res.kind).toBe('file');
    expect(res.title).toBe('lecture 1.pdf');
  });

  it('is a Pro feature and blocks a Free user', async () => {
    const { request, login } = await buildTestApp();
    login(user('FREE'));
    const res = await request('/api/unfurl', {
      method: 'POST',
      body: JSON.stringify({ url: 'https://example.com/article' }),
    });
    expect(res.status).toBe(403);
    expect((await res.json()).requiredTier).toBe('PRO');
  });

  it('lets a Pro user through, still refusing a private address with 400', async () => {
    const { request, login } = await buildTestApp();
    login(user('PRO'));
    const res = await request('/api/unfurl', {
      method: 'POST',
      body: JSON.stringify({ url: 'http://localhost/secret' }),
    });
    expect(res.status).toBe(400);
  });
});
