/**
 * Test setup — provides a mocked Prisma client + Better Auth so the
 * Hono app can be tested without a live database.
 *
 * Each test file gets a fresh `prismaMock` via `vi.mocked(prisma)`.
 * `auth.api.getSession` is stubbed to read a `__testUser` global
 * that tests can set per-request via a mock cookie.
 */
import { vi } from 'vitest';
import { resetRateLimits } from '../lib/rateLimit.js';

// ── Mutable test state per test file ──────────────────────────────────────────
declare global {
  // eslint-disable-next-line no-var
  var __testUser: { id: string; email: string; name: string | null; tier: 'FREE' | 'PRO' | 'MAX' } | null;
  // eslint-disable-next-line no-var
  var __testSession: { id: string; userId: string; expiresAt: Date } | null;
}

globalThis.__testUser = null;
globalThis.__testSession = null;

// ── Mock Prisma ──────────────────────────────────────────────────────────────
export const prismaMock = {
  $transaction: vi.fn(async (fn: any) => fn(prismaMock)),
  note:             { findMany: vi.fn(), upsert: vi.fn(), findUnique: vi.fn(), findFirst: vi.fn(), findFirstOrThrow: vi.fn(), create: vi.fn(), update: vi.fn(), updateMany: vi.fn(), delete: vi.fn(), count: vi.fn() },
  contact:          { findMany: vi.fn(), upsert: vi.fn(), findUnique: vi.fn(), findFirst: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn(), count: vi.fn() },
  flashcard:        { findMany: vi.fn(), upsert: vi.fn(), findUnique: vi.fn(), findFirst: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn(), count: vi.fn() },
  folder:           { findMany: vi.fn(), upsert: vi.fn(), findUnique: vi.fn(), findFirst: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn(), count: vi.fn() },
  practiceQuestion: { findMany: vi.fn(), upsert: vi.fn(), findUnique: vi.fn(), findFirst: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn(), count: vi.fn() },
  savedSearch:      { findMany: vi.fn(), upsert: vi.fn(), findUnique: vi.fn(), findFirst: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn(), count: vi.fn() },
  aISettings:       { findUnique: vi.fn(), upsert: vi.fn() },
  user:             { findUnique: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), update: vi.fn(), count: vi.fn(), delete: vi.fn() },
  highlight:        { findMany: vi.fn(), create: vi.fn(), delete: vi.fn(), count: vi.fn() },
  personalNote:     { findMany: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn(), count: vi.fn() },
  attachment:       { findMany: vi.fn(), create: vi.fn(), delete: vi.fn(), count: vi.fn() },
  supportTicket:    { count: vi.fn() },
  gameRoom:         { count: vi.fn(), findUnique: vi.fn(), findMany: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn(), deleteMany: vi.fn() },
  gamePlayer:       { count: vi.fn(), findMany: vi.fn(), create: vi.fn(), update: vi.fn(), upsert: vi.fn() },
  gameQuestion:     { findMany: vi.fn(), create: vi.fn() },
  gameAnswer:       { createMany: vi.fn(), findMany: vi.fn() },
  lobby:            { findUnique: vi.fn(), findMany: vi.fn(), create: vi.fn(), update: vi.fn(), updateMany: vi.fn(), delete: vi.fn(), deleteMany: vi.fn(), count: vi.fn() },
  lobbyParticipant: { findUnique: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), create: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
  roomFile:         { findUnique: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), create: vi.fn(), createMany: vi.fn(), update: vi.fn(), delete: vi.fn(), count: vi.fn() },
  assignment:       { findUnique: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn(), count: vi.fn() },
  folderShare:      { findUnique: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), create: vi.fn(), update: vi.fn(), updateMany: vi.fn(), delete: vi.fn(), count: vi.fn() },
  citation:         { findUnique: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn(), count: vi.fn() },
  shareMember:      { findUnique: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), create: vi.fn(), update: vi.fn(), updateMany: vi.fn(), upsert: vi.fn(), delete: vi.fn(), deleteMany: vi.fn(), count: vi.fn() },
  streak:           { findUnique: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), create: vi.fn(), update: vi.fn(), upsert: vi.fn(), count: vi.fn() },
  userProgress:     { findUnique: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), create: vi.fn(), update: vi.fn(), upsert: vi.fn(), delete: vi.fn(), deleteMany: vi.fn(), count: vi.fn() },
  // Desktop sign-in handoff
  desktopAuthCode:  { findUnique: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), create: vi.fn(), update: vi.fn(), updateMany: vi.fn(), delete: vi.fn(), deleteMany: vi.fn(), count: vi.fn() },
  session:          { findUnique: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), create: vi.fn(), update: vi.fn(), updateMany: vi.fn(), delete: vi.fn(), deleteMany: vi.fn(), count: vi.fn() },
};

vi.mock('../lib/prisma.js', () => ({ prisma: prismaMock }));

// ── Mock Better Auth ─────────────────────────────────────────────────────────
vi.mock('../lib/auth.js', () => ({
  auth: {
    api: {
      getSession: vi.fn(async () => {
        if (!globalThis.__testUser || !globalThis.__testSession) return null;
        return { user: globalThis.__testUser, session: globalThis.__testSession };
      }),
    },
    handler: vi.fn(),
  },
}));

// ── Mock env vars required at module load ────────────────────────────────────
process.env.BETTER_AUTH_SECRET = 'test-secret';
process.env.STRIPE_SECRET_KEY = 'sk_test_dummy';
process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test_dummy';
process.env.DATABASE_URL = 'postgresql://test:test@localhost:5432/test';
process.env.FRONTEND_URL = 'http://localhost:5173';

// Reset between tests
afterEach(() => {
  vi.clearAllMocks();
  resetRateLimits();
  globalThis.__testUser = null;
  globalThis.__testSession = null;
});
