/**
 * Tests for the quiz-room routes.
 *
 *   GET    /api/game/rooms       → the caller's rooms that are still active
 *   DELETE /api/game/rooms       → clear the caller's rooms that are not active
 *   DELETE /api/game/rooms/:code → remove one room (host only)
 *
 * "Your active rooms" is a promise: everything in it can be rejoined. A room
 * you made last Tuesday and never started cannot — it is a row with a code
 * nobody can use. These tests pin that promise down, so a dead room can
 * never sit in the list again.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { buildTestApp, prismaMock } from './helpers.js';

const HOUR = 60 * 60 * 1000;

function room(overrides: Record<string, unknown> = {}) {
  return {
    id: 'room-1',
    code: '3213D057',
    hostId: 'u1',
    status: 'lobby',
    source: 'flashcards',
    topic: null,
    questionIds: ['q1', 'q2'],
    settings: null,
    createdAt: new Date(Date.now() - 10 * HOUR),
    host: { name: 'Ada' },
    ...overrides,
  };
}

/** Log in and clear any queued one-shot implementations. */
async function login() {
  const { request, login: doLogin } = await buildTestApp();
  doLogin({ id: 'u1', email: 'a@b.com', name: 'Ada', tier: 'PRO' });
  prismaMock.gameRoom.findMany.mockReset();
  prismaMock.gameRoom.findUnique.mockReset();
  prismaMock.gameRoom.delete.mockReset();
  prismaMock.gameRoom.deleteMany.mockReset();
  prismaMock.lobby.findMany.mockReset();
  prismaMock.lobby.deleteMany.mockReset();
  prismaMock.lobbyParticipant.findMany.mockReset();
  prismaMock.gameRoom.findMany.mockResolvedValue([] as any);
  prismaMock.gameRoom.deleteMany.mockResolvedValue({ count: 0 } as any);
  prismaMock.lobbyParticipant.findMany.mockResolvedValue([] as any);
  return request;
}

describe('Game rooms — only the active ones are listed', () => {
  beforeEach(() => { /* each test logs in fresh */ });

  it('does not list a room that was made days ago and never started', async () => {
    const request = await login();
    prismaMock.gameRoom.findMany.mockResolvedValue([room()] as any);

    const res = await request('/api/game/rooms');
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.rooms).toHaveLength(0);
  });

  it('counts the rooms that are over, so the host can clear them', async () => {
    const request = await login();
    prismaMock.gameRoom.findMany.mockResolvedValue([room(), room({ code: 'OTHER001' })] as any);

    const res = await request('/api/game/rooms');
    const body = await res.json();
    expect(body.rooms).toHaveLength(0);
    expect(body.inactiveCount).toBe(2);
  });

  it('lists a room that was made minutes ago', async () => {
    const request = await login();
    prismaMock.gameRoom.findMany.mockResolvedValue([
      room({ createdAt: new Date(Date.now() - 5 * 60 * 1000) }),
    ] as any);

    const res = await request('/api/game/rooms');
    const body = await res.json();
    expect(body.rooms).toHaveLength(1);
    expect(body.rooms[0].code).toBe('3213D057');
    expect(body.inactiveCount).toBe(0);
  });

  it('never lists a finished room', async () => {
    const request = await login();
    prismaMock.gameRoom.findMany.mockResolvedValue([
      room({ status: 'finished', createdAt: new Date(Date.now() - 5 * 60 * 1000) }),
    ] as any);

    const res = await request('/api/game/rooms');
    const body = await res.json();
    expect(body.rooms).toHaveLength(0);
  });
});

describe('Game rooms — clearing the rooms that are not active', () => {
  it('deletes the rooms of mine that are over', async () => {
    const request = await login();
    prismaMock.gameRoom.findMany.mockResolvedValue([room()] as any);
    prismaMock.gameRoom.deleteMany.mockResolvedValue({ count: 1 } as any);

    const res = await request('/api/game/rooms', { method: 'DELETE' });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.deleted).toBe(1);

    const where = prismaMock.gameRoom.deleteMany.mock.calls[0][0].where;
    expect(where.hostId).toBe('u1');
    // Only the rooms that are over — never a live one.
    expect(where.id).toEqual({ in: ['room-1'] });
  });

  it('keeps a room that was made minutes ago', async () => {
    const request = await login();
    prismaMock.gameRoom.findMany.mockResolvedValue([
      room({ createdAt: new Date(Date.now() - 5 * 60 * 1000) }),
    ] as any);
    prismaMock.gameRoom.deleteMany.mockResolvedValue({ count: 0 } as any);

    await request('/api/game/rooms', { method: 'DELETE' });
    const where = prismaMock.gameRoom.deleteMany.mock.calls[0][0].where;
    expect(where.id).toEqual({ in: [] });
  });

  it('removes one room by its code', async () => {
    const request = await login();
    prismaMock.gameRoom.findUnique.mockResolvedValue(room() as any);
    prismaMock.gameRoom.delete.mockResolvedValue({} as any);

    const res = await request('/api/game/rooms/3213D057', { method: 'DELETE' });
    expect(res.status).toBe(200);
    expect(prismaMock.gameRoom.delete).toHaveBeenCalledWith({ where: { id: 'room-1' } });
  });

  it('will not remove a room hosted by somebody else', async () => {
    const request = await login();
    prismaMock.gameRoom.findUnique.mockResolvedValue(room({ hostId: 'someone-else' }) as any);

    const res = await request('/api/game/rooms/3213D057', { method: 'DELETE' });
    expect(res.status).toBe(404);
    expect(prismaMock.gameRoom.delete).not.toHaveBeenCalled();
  });
});
