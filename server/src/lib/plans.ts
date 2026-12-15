/**
 * plans.ts — the server's copy of what each plan includes.
 *
 * These numbers are what the server actually enforces (AI quotas, voice
 * budgets, item limits). The client has the same table in
 * `src/config/plans.ts` so the UI can show the right limit before a request
 * is ever made; when changing one, change both.
 */
export type PlanTier = 'FREE' | 'PRO' | 'MAX';
export type PaidTier = 'PRO' | 'MAX';

export const TIER_RANK: Record<PlanTier, number> = { FREE: 0, PRO: 1, MAX: 2 };

export function normalizeTier(value: string | null | undefined): PlanTier {
  const v = String(value ?? '').toUpperCase();
  return v === 'PRO' || v === 'MAX' ? v : 'FREE';
}

export function tierAtLeast(tier: string | null | undefined, min: PlanTier): boolean {
  return TIER_RANK[normalizeTier(tier)] >= TIER_RANK[min];
}

export interface PlanLimits {
  /** Total notes + contacts + flashcards. `null` = unlimited. */
  items: number | null;
  /** Highlights per note. `null` = unlimited. */
  highlightsPerItem: number | null;
  /** Personal notes per item. `null` = unlimited. */
  personalNotesPerItem: number | null;
  /** Characters per personal note. `null` = unlimited. */
  personalNoteChars: number | null;
  /** AI actions per calendar month (tutor, summaries, cards, Q&A…). */
  aiActionsPerMonth: number;
  /** AI requests per minute. */
  aiPerMinute: number;
  /** Gemini voice characters per day. */
  ttsCharsPerDay: number;
  /** Server-side transcriptions per day. */
  transcribePerDay: number;
  /** New Study Rooms a student can open per day. `null` = unlimited. */
  studyRoomsPerDay: number | null;
}

export const PLAN_LIMITS: Record<PlanTier, PlanLimits> = {
  FREE: {
    items: 50,
    highlightsPerItem: 3,
    personalNotesPerItem: 1,
    personalNoteChars: 200,
    aiActionsPerMonth: 20,
    aiPerMinute: 10,
    ttsCharsPerDay: 5_000,
    transcribePerDay: 10,
    studyRoomsPerDay: 3,
  },
  PRO: {
    items: null,
    highlightsPerItem: null,
    personalNotesPerItem: null,
    personalNoteChars: null,
    aiActionsPerMonth: 1_000,
    aiPerMinute: 60,
    ttsCharsPerDay: 60_000,
    transcribePerDay: 200,
    studyRoomsPerDay: 20,
  },
  MAX: {
    items: null,
    highlightsPerItem: null,
    personalNotesPerItem: null,
    personalNoteChars: null,
    aiActionsPerMonth: 5_000,
    aiPerMinute: 120,
    ttsCharsPerDay: 200_000,
    transcribePerDay: 600,
    studyRoomsPerDay: null,
  },
};

export function limitsFor(tier: string | null | undefined): PlanLimits {
  return PLAN_LIMITS[normalizeTier(tier)];
}
