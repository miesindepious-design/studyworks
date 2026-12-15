/**
 * The client's plan table is the mirror of `server/src/lib/plans.ts`.
 * These tests pin the parts the pricing page and the gates rely on.
 */
import { describe, it, expect } from 'vitest';
import { limitsFor, tierAtLeast, normalizeTier, PLAN_FEATURES } from './plans';

describe('plan limits', () => {
  it('gives Free a daily Study Room allowance and leaves Max unlimited', () => {
    expect(limitsFor('free').studyRoomsPerDay).toBe(3);
    expect(limitsFor('pro').studyRoomsPerDay).toBe(20);
    expect(limitsFor('max').studyRoomsPerDay).toBeNull();
  });

  it('orders Free < Pro < Max', () => {
    expect(tierAtLeast('free', 'pro')).toBe(false);
    expect(tierAtLeast('pro', 'max')).toBe(false);
    expect(tierAtLeast('max', 'pro')).toBe(true);
    expect(normalizeTier('MAX')).toBe('max');
  });
});

describe('plan feature copy', () => {
  it('lists Study Room and Quiz Battle on Free', () => {
    const free = PLAN_FEATURES.free.join('\n');
    expect(free).toMatch(/Study Room/);
    expect(free).toMatch(/Quiz Battle/);
  });

  it('keeps the advanced AI tools on Max, not Pro', () => {
    const pro = PLAN_FEATURES.pro.join('\n');
    const max = PLAN_FEATURES.max.join('\n');
    for (const f of ['Smart Q&A', 'Semantic search', 'Weekly AI insights', 'custom AI prompts', 'leech fixer']) {
      expect(pro, f).not.toContain(f);
      expect(max, f).toContain(f);
    }
    expect(pro).not.toContain('Quiz Battle');
    expect(pro).not.toContain('Study Groups');
    expect(pro).not.toContain('live voice');
  });

  it('lists no coming soon or roadmap', () => {
    const all = [...PLAN_FEATURES.free, ...PLAN_FEATURES.pro, ...PLAN_FEATURES.max].join('\n').toLowerCase();
    expect(all).not.toContain('coming soon');
    expect(all).not.toContain('roadmap');
  });
});
