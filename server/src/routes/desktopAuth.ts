/**
 * Desktop sign-in handoff.
 *
 * The desktop app cannot read the browser's session cookie — the cookie
 * belongs to the API domain, the app runs on `tauri://localhost`, and
 * third-party cookies are not dependable. So a Google sign-in that happened
 * in the system browser is carried back to the app with a one-time code:
 *
 *   1. the app opens Google's sign-in in the system browser;
 *   2. the browser lands on /desktop-auth, where the session cookie is
 *      first-party, so that page can mint a code;
 *   3. the page hands the code to the app over the `studyworks://` deep link;
 *   4. the app redeems the code here and receives a session token, which it
 *      sends as `Authorization: Bearer <token>` from then on.
 *
 * The code is short-lived, redeemable exactly once, and stored hashed — the
 * raw code never touches the database.
 */
import { Hono } from 'hono';
import { createHash, randomBytes } from 'node:crypto';
import { prisma } from '../lib/prisma.js';
import { requireAuth } from '../lib/session.js';
import { rateLimit } from '../lib/rateLimit.js';

export const desktopAuthRouter = new Hono();

/** How long a minted code stays usable — long enough to click the button. */
const CODE_TTL_MS = 5 * 60 * 1000;

/** How long the session the desktop app receives stays valid. */
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/** SHA-256 of the code, hex. The database only ever sees this. */
function hashCode(code: string): string {
  return createHash('sha256').update(code).digest('hex');
}

/**
 * POST /api/desktop-auth/code
 *
 * Called by the confirmation page in the browser, where the student is
 * already signed in. Returns a code the page can hand to the desktop app.
 */
desktopAuthRouter.post('/code', requireAuth, async c => {
  const user = c.get('user');

  // One live code per user: minting a new one retires any earlier one, so a
  // stray link left open in a browser cannot be used later.
  await prisma.desktopAuthCode.updateMany({
    where: { userId: user.id, usedAt: null },
    data: { expiresAt: new Date(Date.now() - 1000) },
  });

  const code = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + CODE_TTL_MS);

  await prisma.desktopAuthCode.create({
    data: { userId: user.id, codeHash: hashCode(code), expiresAt },
  });

  return c.json({
    code,
    expiresAt: expiresAt.toISOString(),
    email:      user.email,
    name:       user.name,
  });
});

/**
 * POST /api/desktop-auth/redeem
 *
 * Called by the desktop app with the code it received over the deep link.
 * Returns a session token the app can use as a bearer credential.
 */
desktopAuthRouter.post('/redeem', async c => {
  const body = await c.req.json().catch(() => ({}));
  const code = typeof body?.code === 'string' ? body.code.trim() : '';
  if (!code) return c.json({ error: 'Missing code' }, 400);

  // The code is the secret, but a wrong guess should still not be free.
  const ip = c.req.header('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
  if (!rateLimit(`desktop-redeem:${ip}`, 20, 60_000).allowed) {
    return c.json({ error: 'Too many attempts. Please try again in a minute.' }, 429);
  }

  const codeHash = hashCode(code);
  const now = new Date();

  // Compare-and-set: `usedAt: null` in the filter means only the first
  // request to claim the code wins, even if two arrive at the same moment.
  const claimed = await prisma.desktopAuthCode.updateMany({
    where: { codeHash, usedAt: null, expiresAt: { gt: now } },
    data: { usedAt: now },
  });

  if (claimed.count !== 1) {
    const existing = await prisma.desktopAuthCode.findUnique({ where: { codeHash } });
    if (!existing) {
      return c.json({ error: 'That sign-in link is not valid. Please sign in again.' }, 404);
    }
    if (existing.usedAt) {
      return c.json({ error: 'That sign-in link was already used. Please sign in again.' }, 409);
    }
    return c.json({ error: 'That sign-in link has expired. Please sign in again.' }, 410);
  }

  const record = await prisma.desktopAuthCode.findUnique({
    where: { codeHash },
    include: { user: true },
  });
  if (!record) return c.json({ error: 'That sign-in link is not valid. Please sign in again.' }, 404);

  // Mint a session for the app. It is an ordinary Better Auth session, so
  // every other route accepts it as a bearer token with no special cases.
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);

  await prisma.session.create({
    data: {
      userId:    record.userId,
      token,
      expiresAt,
      ipAddress: c.req.header('x-forwarded-for')?.split(',')[0]?.trim() ?? null,
      userAgent: c.req.header('user-agent') ?? null,
    },
  });

  return c.json({
    token,
    expiresAt: expiresAt.toISOString(),
    user: {
      id:            record.user.id,
      email:         record.user.email,
      name:          record.user.name,
      emailVerified: record.user.emailVerified,
      tier:          record.user.tier,
      image:         record.user.image,
      createdAt:     record.user.createdAt.toISOString(),
    },
  });
});
