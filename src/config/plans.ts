/**
 * plans.ts — what each plan includes, in one place.
 *
 * Three plans: Free, Pro and Max. The rules here are the client's copy of
 * the server's `server/src/lib/plans.ts`; the server is what actually
 * enforces them, the client uses the same numbers so the UI and the limit
 * can never disagree about what "50 items" means.
 *
 * Keep the two files in step: `src/config/plans.test.ts` checks the limits
 * and feature copy, and the server tests check enforcement.
 */

export type Tier = 'free' | 'pro' | 'max';
export type PaidTier = 'pro' | 'max';

export const TIER_RANK: Record<Tier, number> = { free: 0, pro: 1, max: 2 };
export const TIER_LABEL: Record<Tier, string> = { free: 'Free', pro: 'Pro', max: 'Max' };

/** Turn whatever the server sent ("PRO", "MAX", "free") into a known tier. */
export function normalizeTier(value: string | null | undefined): Tier {
  const v = String(value ?? '').toLowerCase();
  return v === 'pro' || v === 'max' ? v : 'free';
}

/** True when `tier` includes everything in `min`. */
export function tierAtLeast(tier: string | null | undefined, min: Tier): boolean {
  return TIER_RANK[normalizeTier(tier)] >= TIER_RANK[min];
}

export interface PlanLimits {
  /** Total notes + contacts + flashcards. `null` = unlimited. */
  items: number | null;
  /** Highlights per note. `null` = unlimited. */
  highlightsPerItem: number | null;
  /** Personal notes per note. `null` = unlimited. */
  personalNotesPerItem: number | null;
  /** Characters per personal note. `null` = unlimited. */
  personalNoteChars: number | null;
  /** Folders a student can create. `null` = unlimited. */
  folders: number | null;
  /** AI actions (tutor, summaries, cards, Q&A, insights…) per calendar month. */
  aiActionsPerMonth: number;
  /** AI requests per minute (burst protection). */
  aiPerMinute: number;
  /** Gemini voice characters rendered per day. */
  ttsCharsPerDay: number;
  /** Server-side voice transcriptions per day. */
  transcribePerDay: number;
  /** New Study Rooms a student can open per day. `null` = unlimited. */
  studyRoomsPerDay: number | null;
}

export const PLAN_LIMITS: Record<Tier, PlanLimits> = {
  free: {
    items: 50,
    highlightsPerItem: 3,
    personalNotesPerItem: 1,
    personalNoteChars: 200,
    folders: 1,
    aiActionsPerMonth: 20,
    aiPerMinute: 10,
    ttsCharsPerDay: 5_000,
    transcribePerDay: 10,
    studyRoomsPerDay: 3,
  },
  pro: {
    items: null,
    highlightsPerItem: null,
    personalNotesPerItem: null,
    personalNoteChars: null,
    folders: null,
    aiActionsPerMonth: 1_000,
    aiPerMinute: 60,
    ttsCharsPerDay: 60_000,
    transcribePerDay: 200,
    studyRoomsPerDay: 20,
  },
  max: {
    items: null,
    highlightsPerItem: null,
    personalNotesPerItem: null,
    personalNoteChars: null,
    folders: null,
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

/** True when the plan caps the number of items. */
export function hasItemCap(tier: string | null | undefined): boolean {
  return limitsFor(tier).items !== null;
}

/**
 * Fallback naira prices, used when the server's price list has not arrived
 * or an older server does not send the Max fields. The server owns the real
 * numbers (see `server/src/routes/paystack.ts`); these match its defaults.
 */
export const DEFAULT_PRICES: Record<PaidTier, {
  studentMonthly: number; studentYearly: number; monthly: number; yearly: number;
}> = {
  pro: { studentMonthly: 2_000, studentYearly: 20_000, monthly: 3_000, yearly: 25_000 },
  max: { studentMonthly: 4_500, studentYearly: 45_000, monthly: 6_000, yearly: 60_000 },
};

/**
 * What each plan lists on the Pricing page.
 *
 * Every line here is a feature that exists in the app today — there is no
 * "coming soon" list. Free keeps the basics a student needs to study: notes,
 * flashcards, the plan, the timer, grades, citations and a taste of Mia.
 */
export const PLAN_FEATURES: Record<Tier, string[]> = {
  free: [
    '50 items total (notes + contacts + flashcards)',
    '1 personal note per item (200 chars)',
    '3 highlights per item',
    'Manual flashcards, cloze cards & Recall Notes',
    'Study Plan, Timer, Grades & Citations',
    '20 AI actions / month — Mia tutor, summaries, cards & Q&A',
    '5,000 spoken characters / day',
    'Study Room — live voice chat (3 rooms / day)',
    'Quiz Battle — live multiplayer quizzes',
    'JSON export & cloud sync across devices',
    'Community support',
  ],
  pro: [
    'Unlimited items, highlights & personal notes',
    'Unlimited folders + smart folders',
    'File uploads — PDF, PPTX, images, audio (50 MB)',
    'Spaced repetition (SM-2), practice review & intensive study',
    'Auto-generate flashcards & practice questions',
    'Note maker — turn documents into notes & cards',
    'Save from URL — YouTube, X/Twitter, articles',
    'Browser extension & email-to-save',
    'Folder sharing (viewer links)',
    'Import & export — JSON, PDF, Anki',
    'Weekly email digest',
    '1,000 AI actions / month · 60,000 spoken characters / day',
    '20 Study Rooms / day',
    'Email support within 48 hours',
  ],
  max: [
    'Study Groups — edit shared folders together',
    'Duels — head-to-head challenges',
    'Smart Q&A across all your notes',
    'Semantic search & related notes',
    'Weekly AI insights & custom AI prompts',
    'AI leech fixer & AI mnemonics/cloze generation',
    'Unlimited Study Rooms',
    '5,000 AI actions / month',
    '200,000 spoken characters / day',
    '600 voice transcriptions / day',
    'Priority support within 24 hours',
  ],
};

export const PLAN_TAGLINES: Record<Tier, string> = {
  free: 'The essentials every student needs, free forever',
  pro: 'Everything serious learners need to master their knowledge',
  max: 'For study groups and students who live in Mia all day',
};

/** The short "everything in X, plus" lead-in above each paid card's list. */
export const PLAN_INCLUDES: Record<PaidTier, string> = {
  pro: 'Everything in Free, plus',
  max: 'Everything in Pro, plus',
};
