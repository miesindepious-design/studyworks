/**
 * Quill model selection.
 *
 * Two things have to stay true:
 *   1. `gemini-4-hydrogen` is selectable — the first model on the free tier.
 *   2. A model the browser does not know about is never sent to the provider.
 *      `normalizeModel` quietly rewrites it to the default, because retired
 *      models now fail.
 *
 * There is one provider. The names in the UI are Quill's own; the model ids
 * under the hood are not shown to the student.
 */

import { describe, it, expect } from 'vitest';
import { MODELS_BY_PROVIDER, PROVIDERS, normalizeModel } from './aiSettings';

describe('MODELS_BY_PROVIDER', () => {
  it('offers the free-tier model', () => {
    const ids = MODELS_BY_PROVIDER.gemini.map(m => m.id);
    expect(ids).toContain('gemini-4-hydrogen');
  });

  it('defaults to the free-tier model', () => {
    expect(MODELS_BY_PROVIDER.gemini[0].id).toBe('gemini-4-hydrogen');
  });

  it('keeps the stable models as fallbacks', () => {
    const ids = MODELS_BY_PROVIDER.gemini.map(m => m.id);
    expect(ids).toContain('gemini-2.5-flash');
    expect(ids).toContain('gemini-2.5-pro');
  });

  it('offers one provider, and it is not named after a vendor', () => {
    expect(PROVIDERS.length).toBe(1);
    expect(PROVIDERS[0].label).not.toMatch(/gemini|google|openai|anthropic/i);
    expect(PROVIDERS[0].label).toMatch(/quill/i);
  });

  it('never shows a model name to the student', () => {
    for (const m of MODELS_BY_PROVIDER.gemini) {
      expect(m.label).not.toMatch(/gemini|google|openai|gpt/i);
      expect(m.label).toMatch(/quill/i);
    }
  });
});

describe('normalizeModel', () => {
  it('keeps a model that is still known', () => {
    expect(normalizeModel('gemini', 'gemini-2.5-flash')).toBe('gemini-2.5-flash');
    expect(normalizeModel('gemini', 'gemini-4-hydrogen')).toBe('gemini-4-hydrogen');
  });

  it('falls back to the default for an unknown model', () => {
    expect(normalizeModel('gemini', 'gemini-1.5-flash')).toBe('gemini-4-hydrogen');
    expect(normalizeModel('gemini', '')).toBe('gemini-4-hydrogen');
    expect(normalizeModel('gemini', null)).toBe('gemini-4-hydrogen');
  });
});
