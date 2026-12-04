/**
 * The feature map — where everything is, and what Quill is called.
 *
 * Two rules this file pins down:
 *   1. "Where is X?" is answered from the map, instantly and exactly. It
 *      must not be sent to a model, and it must not guess.
 *   2. The assistant is Quill. The app must never name the model or the
 *      vendor behind it.
 */
import { describe, it, expect } from 'vitest';

import {
  FEATURE_MAP,
  featureLocationAnswer,
  featureMapText,
  findFeature,
  isLocationQuestion,
} from './featureMap';
import { NAV_GROUPS } from '../config/nav';
import { PROVIDERS, MODELS_BY_PROVIDER } from '../db/aiSettings';

describe('the feature map', () => {
  it('covers every entry in the sidebar', () => {
    const labels = FEATURE_MAP.map(f => f.label);
    for (const group of NAV_GROUPS) {
      for (const item of group.items) {
        expect(labels).toContain(item.label);
      }
    }
  });

  it('names the group each feature is in', () => {
    const room = FEATURE_MAP.find(f => f.label === 'Study Room');
    expect(room?.group).toBe('Create');
    const plan = FEATURE_MAP.find(f => f.label === 'Study Plan');
    expect(plan?.group).toBe('Study');
  });

  it('answers where a feature is', () => {
    expect(isLocationQuestion('where is the study room')).toBe(true);
    expect(isLocationQuestion('How do I find the timer?')).toBe(true);
    expect(isLocationQuestion('where can i make flashcards')).toBe(true);
  });

  it('does not treat a study question as a location question', () => {
    expect(isLocationQuestion('how do I make flashcards')).toBe(false);
    expect(isLocationQuestion('explain photosynthesis')).toBe(false);
    expect(isLocationQuestion('what is the derivative of x squared')).toBe(false);
  });

  it('finds the feature a student is asking about', () => {
    expect(findFeature('where is the study room')?.label).toBe('Study Room');
    expect(findFeature('where do I find my grades')?.label).toBe('Grades');
    expect(findFeature('how do I open the leaderboard')?.label).toBe('Leaderboard');
    expect(findFeature('where is voice chat')?.label).toBe('Study Room');
    expect(findFeature('where is the AI tutor')?.label).toBe('Quill');
  });

  it('does not guess when the question is about nothing in the app', () => {
    expect(findFeature('where is the kitchen sink')).toBeNull();
    expect(findFeature('explain photosynthesis')).toBeNull();
  });

  it('says where it is, in one sentence', () => {
    const room = FEATURE_MAP.find(f => f.label === 'Study Room')!;
    expect(featureLocationAnswer(room)).toBe('Study Room is in the left sidebar, under Create.');
  });

  it('describes every group for the model', () => {
    const text = featureMapText();
    for (const group of NAV_GROUPS) {
      expect(text).toContain(group.label);
      for (const item of group.items) expect(text).toContain(item.label);
    }
  });
});

describe('the name', () => {
  it('is Quill, and the vendor is never named', () => {
    // The provider is an implementation detail. Nothing the student sees
    // may carry the name of the company or the model behind it.
    for (const p of PROVIDERS) {
      expect(p.label).not.toMatch(/gemini|google|openai|anthropic|gpt|claude/i);
      expect(p.label).toMatch(/quill/i);
    }
    for (const models of Object.values(MODELS_BY_PROVIDER)) {
      for (const m of models) {
        expect(m.label).not.toMatch(/gemini|google|openai|gpt|claude/i);
        expect(m.label).toMatch(/quill/i);
      }
    }
  });
});
