/**
 * Desktop sign-in handoff.
 *
 * The desktop app cannot read the browser's session cookie, so a Google
 * sign-in is carried back to the app with a one-time code. What matters
 * here:
 *
 *   - only a signed-in browser session can mint a code;
 *   - the database never sees the raw code, only its hash;
 *   - a code can be redeemed exactly once;
 *   - expired and unknown codes are refused with a clear reason;
 *   - redeeming mints a session token the app can use as a bearer credential.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { createHash } from 'node:crypto';
import { buildTestApp, prismaMock } from './helpers.js';

const USER = {
  id:    'u1',
  email: 'student@example.com',
  name:  'Student',
  emailVerified: true,
  tier:  'FREE' as const,
  image: null,
  createdAt: new Date('2026-01-01'),
};

/** The same hash the route uses. */
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

async function mintCode() {
  const { request, login } = await buildTestApp();
  login({ id: USER.id, email: USER.email, name: USER.name, tier: 'FREE' });
  const res = await request('/api/desktop-auth/code', { method: 'POST' });
  return { res, body: await res.json() };
}

async function redeem(code: unknown) {
  const { request } = await buildTestApp();
  const res = await request('/api/desktop-auth/redeem', {
    method: 'POST',
    body: JSON.stringify({ code }),
  });
  return { res, body: await res.json() };
}

describe('POST /api/desktop-auth/code', () => {
  beforeEach(() => {
    prismaMock.desktopAuthCode.updateMany.mockResolvedValue({ count: 0 } as any);
    prismaMock.desktopAuthCode.create.mockResolvedValue({} as any);
  });

  it('refuses to mint a code without a signed-in session', async () => {
    const { request } = await buildTestApp();
    const res = await request('/api/desktop-auth/code', { method: 'POST' });
    expect(res.status).toBe(401);
    expect(prismaMock.desktopAuthCode.create).not.toHaveBeenCalled();
  });

  it('returns a code and the signed-in email', async () => {
    const { res, body } = await mintCode();
    expect(res.status).toBe(200);
    expect(typeof body.code).toBe('string');
    expect(body.code.length).toBeGreaterThan(20);
    expect(body.email).toBe(USER.email);
    expect(new Date(body.expiresAt).getTime()).toBeGreaterThan(Date.now());
  });

  it('stores only the hash of the code', async () => {
    const { body } = await mintCode();
    const stored = prismaMock.desktopAuthCode.create.mock.calls[0][0].data;
    expect(stored.codeHash).toBe(sha256(body.code));
    expect(stored.codeHash).not.toBe(body.code);
    expect(stored.userId).toBe(USER.id);
  });

  it('retires any earlier code for the same user', async () => {
    await mintCode();
    const retire = prismaMock.desktopAuthCode.updateMany.mock.calls[0][0];
    expect(retire.where.userId).toBe(USER.id);
    expect(retire.where.usedAt).toBeNull();
    expect(retire.data.expiresAt.getTime()).toBeLessThan(Date.now());
  });
});

describe('POST /api/desktop-auth/redeem', () => {
  const CODE = 'a-real-looking-code';

  beforeEach(() => {
    prismaMock.desktopAuthCode.updateMany.mockResolvedValue({ count: 1 } as any);
    prismaMock.desktopAuthCode.findUnique.mockResolvedValue({
      id:        'c1',
      userId:    USER.id,
      codeHash:  sha256(CODE),
      expiresAt: new Date(Date.now() + 60_000),
      usedAt:    new Date(),
      createdAt: new Date(),
      user:      USER,
    } as any);
    prismaMock.session.create.mockResolvedValue({} as any);
  });

  it('rejects a request with no code', async () => {
    const { res } = await redeem(undefined);
    expect(res.status).toBe(400);
  });

  it('returns a session token and the user', async () => {
    const { res, body } = await redeem(CODE);
    expect(res.status).toBe(200);
    expect(typeof body.token).toBe('string');
    expect(body.token.length).toBeGreaterThan(20);
    expect(body.user.email).toBe(USER.email);
    expect(body.user.name).toBe(USER.name);
    expect(new Date(body.expiresAt).getTime()).toBeGreaterThan(Date.now());
  });

  it('mints a session for the user the code belongs to', async () => {
    await redeem(CODE);
    const created = prismaMock.session.create.mock.calls[0][0].data;
    expect(created.userId).toBe(USER.id);
    expect(created.token).toBeTruthy();
    expect(created.expiresAt.getTime()).toBeGreaterThan(Date.now());
  });

  it('claims the code atomically', async () => {
    await redeem(CODE);
    const claim = prismaMock.desktopAuthCode.updateMany.mock.calls[0][0];
    expect(claim.where.codeHash).toBe(sha256(CODE));
    expect(claim.where.usedAt).toBeNull();
    expect(claim.where.expiresAt.gt.getTime()).toBeLessThanOrEqual(Date.now());
    expect(claim.data.usedAt).toBeInstanceOf(Date);
  });

  it('refuses a code that was already used', async () => {
    prismaMock.desktopAuthCode.updateMany.mockResolvedValue({ count: 0 } as any);
    const { res, body } = await redeem(CODE);
    expect(res.status).toBe(409);
    expect(body.error).toMatch(/already used/i);
    expect(prismaMock.session.create).not.toHaveBeenCalled();
  });

  it('refuses an expired code', async () => {
    prismaMock.desktopAuthCode.updateMany.mockResolvedValue({ count: 0 } as any);
    prismaMock.desktopAuthCode.findUnique.mockResolvedValue({
      id: 'c1', userId: USER.id, codeHash: sha256(CODE),
      expiresAt: new Date(Date.now() - 1000), usedAt: null, createdAt: new Date(),
      user: USER,
    } as any);
    const { res, body } = await redeem(CODE);
    expect(res.status).toBe(410);
    expect(body.error).toMatch(/expired/i);
    expect(prismaMock.session.create).not.toHaveBeenCalled();
  });

  it('refuses a code it has never seen', async () => {
    prismaMock.desktopAuthCode.updateMany.mockResolvedValue({ count: 0 } as any);
    prismaMock.desktopAuthCode.findUnique.mockResolvedValue(null as any);
    const { res, body } = await redeem(CODE);
    expect(res.status).toBe(404);
    expect(body.error).toMatch(/not valid/i);
    expect(prismaMock.session.create).not.toHaveBeenCalled();
  });
});
