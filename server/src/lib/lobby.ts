/**
 * lobby.ts — the shareable front door to a live session.
 *
 * A Lobby owns a six-digit code that people can type, share as a link, or
 * scan as a QR code. It points at the session it fronts (a quiz battle or a
 * study room) so the client can refer the player to the right place.
 *
 * Every session mints its lobby at creation time, which means the code a
 * host shares always resolves to something real. The lobby is deliberately
 * a thin pointer: the live state stays where it already lives (the game
 * manager for quizzes, Daily/Socket.IO for study rooms).
 */
import { randomInt } from 'node:crypto';
import { prisma } from './prisma.js';
import { quizRoomIsActive } from './roomActivity.js';

export const LOBBY_CODE_LENGTH = 6;

/** How long a lobby stays joinable before it is treated as expired. */
export const LOBBY_TTL_MS = 24 * 60 * 60 * 1000;

export type LobbyKind = 'quiz' | 'study';
export type LobbyStatus = 'open' | 'live' | 'closed';

/**
 * A six-digit code in the range 100000–999999.
 *
 * The range deliberately excludes a leading zero: a code read aloud or
 * retyped from a screenshot must not lose its first digit to a sloppy
 * thumbs. There are 900k combinations, which is why the resolve endpoint
 * is rate limited rather than relying on the code being unguessable.
 */
export function generateLobbyCode(): string {
  return String(randomInt(100000, 1000000));
}

/** True when `value` looks like a lobby code (exactly six digits). */
export function isLobbyCode(value: string): boolean {
  return /^\d{6}$/.test(value);
}

/**
 * Normalise whatever a player typed into a lobby code, or null if it can't be one.
 *
 * Non-digits are stripped so "482 913" and "482-913" still work. The digits
 * are kept as a string rather than run through Number(), because Number()
 * would drop a leading zero and turn a six-digit code into a five-digit one.
 */
export function normalizeLobbyCode(value: string): string | null {
  const digits = value.replace(/\D/g, '');
  if (digits.length !== LOBBY_CODE_LENGTH) return null;
  return digits;
}

const MAX_CODE_ATTEMPTS = 8;

/**
 * Create a lobby for a session, retrying on the (rare) chance that the
 * generated code is already taken.
 */
export async function createLobbyForSession(params: {
  hostId: string;
  kind: LobbyKind;
  title: string;
  targetCode?: string | null;
  targetUrl?: string | null;
  maxParticipants?: number;
}) {
  for (let attempt = 0; attempt < MAX_CODE_ATTEMPTS; attempt++) {
    try {
      return await prisma.lobby.create({
        data: {
          code: generateLobbyCode(),
          kind: params.kind,
          title: params.title,
          hostId: params.hostId,
          targetCode: params.targetCode ?? null,
          targetUrl: params.targetUrl ?? null,
          maxParticipants: params.maxParticipants ?? 6,
          status: 'open',
          createdAt: new Date(),
          expiresAt: new Date(Date.now() + LOBBY_TTL_MS),
          lastActivityAt: new Date(),
        },
      });
    } catch (err: any) {
      // P2002 = unique constraint violation → this code was taken. Try another.
      if (err?.code === 'P2002' && attempt < MAX_CODE_ATTEMPTS - 1) continue;
      throw err;
    }
  }
  throw new Error('Could not allocate a unique lobby code');
}

/** True when the lobby has aged out and should no longer be joinable. */
export function isLobbyExpired(lobby: { expiresAt: Date | null }): boolean {
  return !!lobby.expiresAt && lobby.expiresAt.getTime() < Date.now();
}

// ── Presence ──────────────────────────────────────────────────────────────────
// Study sessions need server-side presence to answer three questions the
// client can't answer on its own: who is here, who is the host, and has
// everybody left. A participant is "active" while they keep heartbeating
// (the lobby state poll touches lastSeenAt) and have not explicitly left.

/** How long a participant can go without a heartbeat before they count as gone. */
export const PARTICIPANT_STALE_MS = 90_000;

/** How long a lobby stays open with nobody in it before the sweep closes it. */
export const LOBBY_EMPTY_CLOSE_MS = 2 * 60_000;

/**
 * How long a material-only study group survives without anybody using it.
 *
 * A group that exists only to hold files has no roster to go by — nobody
 * "joins" it and nobody heartbeats it — so the empty-room rule would close it
 * minutes after it was made. Instead it lives on real activity: the host
 * opening it, somebody reading the files, a file being added. Two idle hours
 * is long enough for a study session with a break in the middle, and short
 * enough that a forgotten group does not sit in the list for days.
 */
export const MATERIAL_LOBBY_IDLE_MS = 2 * 60 * 60 * 1000;

/**
 * How often a lobby's activity stamp is written.
 *
 * Clients poll often — the file panel alone polls every ten seconds — so the
 * stamp is only written when it has actually gone stale. A minute of
 * granularity is plenty for a two-hour idle window and keeps the write off
 * the hot path.
 */
const ACTIVITY_WRITE_THROTTLE_MS = 60_000;

function staleCutoff(): Date {
  return new Date(Date.now() - PARTICIPANT_STALE_MS);
}

/**
 * Join a lobby: (re)open the caller's presence row.
 *
 * Rejoining after leaving re-opens the same row rather than adding a second
 * one — the unique (lobbyId, userId) index makes that the only sane shape.
 */
export async function joinLobbySession(lobbyId: string, userId: string) {
  const existing = await prisma.lobbyParticipant.findUnique({
    where: { lobbyId_userId: { lobbyId, userId } },
  });
  if (existing) {
    return prisma.lobbyParticipant.update({
      where: { id: existing.id },
      data: { leftAt: null, lastSeenAt: new Date() },
    });
  }
  return prisma.lobbyParticipant.create({ data: { lobbyId, userId } });
}

/**
 * Leave a lobby. If the leaver was a study session's host, the participant
 * who has been there longest takes over so the session keeps a host
 * without anybody having to re-create it.
 */
export async function leaveLobbySession(
  lobbyId: string,
  userId: string,
): Promise<{ hostUserId: string | null }> {
  const existing = await prisma.lobbyParticipant.findUnique({
    where: { lobbyId_userId: { lobbyId, userId } },
  });
  if (existing && !existing.leftAt) {
    await prisma.lobbyParticipant.update({
      where: { id: existing.id },
      data: { leftAt: new Date() },
    });
  }

  const lobby = await prisma.lobby.findUnique({
    where: { id: lobbyId },
    select: { id: true, kind: true, hostId: true },
  });
  if (!lobby || lobby.kind !== 'study') return { hostUserId: null };

  const hostUserId = await ensureStudyHost(lobby.id, lobby.hostId);
  return { hostUserId };
}

/**
 * Close a lobby for good. Host-only: closing kills the code, the link and
 * the QR in one move, so nobody new can arrive after the session is over.
 */
export async function closeLobbySession(
  lobbyId: string,
  byUserId: string,
): Promise<{ ok: boolean; reason?: 'not-found' | 'not-host' }> {
  const lobby = await prisma.lobby.findUnique({
    where: { id: lobbyId },
    select: { id: true, hostId: true, status: true },
  });
  if (!lobby) return { ok: false, reason: 'not-found' };
  if (lobby.hostId !== byUserId) return { ok: false, reason: 'not-host' };
  if (lobby.status !== 'closed') {
    await prisma.lobby.update({ where: { id: lobby.id }, data: { status: 'closed' } });
  }
  return { ok: true };
}

/**
 * Make sure a study session's host is somebody who is actually here.
 *
 * The host is the original creator for as long as they are an active
 * participant. When they leave (or their heartbeat goes silent — a closed
 * tab counts as leaving), the earliest-joined active participant becomes
 * the host and the lobby row is updated to say so.
 */
export async function ensureStudyHost(lobbyId: string, currentHostId: string): Promise<string> {
  const active = await prisma.lobbyParticipant.findMany({
    where: { lobbyId, leftAt: null, lastSeenAt: { gt: staleCutoff() } },
    orderBy: { joinedAt: 'asc' },
    select: { userId: true },
  });

  // Nobody to hand the session to — keep the host as-is; the sweep will
  // close the lobby once it has been empty long enough.
  if (active.length === 0) return currentHostId;
  if (active.some(p => p.userId === currentHostId)) return currentHostId;

  const nextHostId = active[0].userId;
  await prisma.lobby.update({ where: { id: lobbyId }, data: { hostId: nextHostId } });
  return nextHostId;
}

/** The people currently in a lobby, in join order, with display names. */
export async function activeParticipants(lobbyId: string) {
  return prisma.lobbyParticipant.findMany({
    where: { lobbyId, leftAt: null, lastSeenAt: { gt: staleCutoff() } },
    orderBy: { joinedAt: 'asc' },
    select: { userId: true, joinedAt: true, user: { select: { name: true } } },
  });
}

/**
 * Heartbeat the caller's presence. Best effort — a failed touch just means
 * this poll doesn't count as a beat, and the next one will.
 */
export async function touchPresence(lobbyId: string, userId: string): Promise<void> {
  try {
    await prisma.lobbyParticipant.updateMany({
      where: { lobbyId, userId, leftAt: null },
      data: { lastSeenAt: new Date() },
    });
  } catch {
    // Presence bookkeeping must never break the read it rides on.
  }
}

/**
 * Note that this lobby was just used.
 *
 * Lobbies that front a live session are kept alive by their roster. A study
 * group that exists only to hold material has no roster — nobody joins it,
 * nobody heartbeats it — so activity is the only honest signal that the group
 * is still in use. Opening the lobby, reading its files or adding to them all
 * count.
 */
export async function touchLobbyActivity(lobbyId: string): Promise<void> {
  try {
    await prisma.lobby.updateMany({
      where: {
        id: lobbyId,
        // Only write when the stamp has actually gone stale — clients poll
        // far more often than this.
        lastActivityAt: { lt: new Date(Date.now() - ACTIVITY_WRITE_THROTTLE_MS) },
      },
      data: { lastActivityAt: new Date() },
    });
  } catch {
    // Activity bookkeeping must never break the read it rides on.
  }
}

/**
 * Delete a lobby for good — the row, its roster and its shared files.
 *
 * Closing a lobby only stops people arriving; the row survives so the history
 * and the material do. Deleting is the other thing: when a group is finished
 * with, the host asks for it to be gone entirely. Host-only, because deleting
 * a group's material is not something a guest should be able to do.
 */
export async function deleteLobby(
  lobbyId: string,
  byUserId: string,
): Promise<{ ok: boolean; reason?: 'not-found' | 'not-host' }> {
  const lobby = await prisma.lobby.findUnique({
    where: { id: lobbyId },
    select: { id: true, hostId: true },
  });
  if (!lobby) return { ok: false, reason: 'not-found' };
  if (lobby.hostId !== byUserId) return { ok: false, reason: 'not-host' };

  // The roster and the shared files cascade with the lobby.
  await prisma.lobby.delete({ where: { id: lobby.id } });
  return { ok: true };
}

/**
 * Bring a study group back after it closed on its own.
 *
 * Only a group that exists purely to hold material can be reopened: a lobby
 * that fronts a session has nothing to go back to, because the session it
 * pointed at is gone.
 */
export async function reopenLobby(
  lobbyId: string,
  byUserId: string,
): Promise<{ ok: boolean; reason?: 'not-found' | 'not-host' | 'not-reopenable' }> {
  const lobby = await prisma.lobby.findUnique({
    where: { id: lobbyId },
    select: { id: true, hostId: true, targetCode: true },
  });
  if (!lobby) return { ok: false, reason: 'not-found' };
  if (lobby.hostId !== byUserId) return { ok: false, reason: 'not-host' };
  if (lobby.targetCode) return { ok: false, reason: 'not-reopenable' };

  await prisma.lobby.update({
    where: { id: lobby.id },
    data: {
      status: 'open',
      lastActivityAt: new Date(),
      expiresAt: new Date(Date.now() + LOBBY_TTL_MS),
    },
  });
  return { ok: true };
}

// ── Is a lobby over? ──────────────────────────────────────────────────────────
// "Over" is an activity question, not a status one. A study room that nobody
// is in any more is over even though nobody ever closed it — the status
// column only says what the host did, not what happened to the room.
//
// The answer lives in one place because two different things depend on it:
// the sweep closes a lobby that is over, and the host's "clear the rooms
// that are not active" action deletes one. If the two disagreed, a room
// could be closed by one and kept by the other.

/** The fields a lobby's fate is decided from. */
export interface LobbyState {
  id: string;
  kind: string;
  targetCode: string | null;
  createdAt: Date;
  expiresAt: Date | null;
  lastActivityAt: Date | null;
}

/** Why a lobby is over. */
export type LobbyEndReason =
  /** Past its 24-hour TTL. */
  | 'expired'
  /** The quiz behind it finished, or was deleted out from under it. */
  | 'session-finished'
  /** A live study room that nobody is in any more. */
  | 'empty'
  /** A material-only group nobody has touched for two hours. */
  | 'idle';

/**
 * Is this lobby over? Null means it is still in play.
 *
 * The rules, in order:
 *   • Past its TTL, it is over no matter what its session is doing.
 *   • A quiz lobby is over once the game behind it has finished.
 *   • A material-only group (no session behind it) is over once nobody has
 *     touched it for two hours — it has no roster to go by, so activity is
 *     the only honest measure.
 *   • A live study room is over once nobody has been in it for two minutes.
 *     The grace period covers a refresh or a dropped connection, not a
 *     departure.
 */
export async function lobbyEndReason(
  lobby: LobbyState,
  now: number,
): Promise<LobbyEndReason | null> {
  // TTL first: a lobby that has aged out is closed no matter what its
  // session is doing — this is what stops lobbies from lingering for
  // days after everybody has forgotten about them.
  if (lobby.expiresAt && lobby.expiresAt.getTime() < now) return 'expired';

  if (lobby.kind === 'quiz') {
    if (!lobby.targetCode) return null;
    const room = await prisma.gameRoom.findUnique({
      where: { code: lobby.targetCode },
      select: { id: true, code: true, status: true, createdAt: true },
    });
    // A lobby fronts a room. If the room is gone, finished, or too old to
    // join, there is nothing behind the lobby any more — so the lobby is
    // over too. The room decides; the lobby follows.
    if (!room) return 'session-finished';
    if (!quizRoomIsActive(room, now)) return 'session-finished';
    return null;
  }

  // A study lobby with no session behind it is a material-only group —
  // a shelf the group shares files on. Nobody "joins" it and nobody
  // heartbeats, so the empty-room rule would close it two minutes after
  // it was created. It lives on real activity instead: while somebody is
  // opening it, reading the files or adding to them it is in use, and
  // once it has gone idle for long enough it closes.
  if (!lobby.targetCode) {
    const lastUsed = lobby.lastActivityAt ?? lobby.createdAt;
    if (now - lastUsed.getTime() >= MATERIAL_LOBBY_IDLE_MS) return 'idle';
    return null;
  }

  const visits = await prisma.lobbyParticipant.findMany({
    where: { lobbyId: lobby.id },
    select: { leftAt: true, lastSeenAt: true },
  }) ?? [];
  const anybodyActive = visits.some(
    v => !v.leftAt && v.lastSeenAt.getTime() > now - PARTICIPANT_STALE_MS,
  );
  if (anybodyActive) return null;

  // Nobody is here. The grace clock runs from the last departure — or,
  // for a lobby nobody ever joined, from its creation — so an abandoned
  // room can't sit open forever just because it never had a roster.
  const lastActivity = visits.length
    ? visits.reduce(
        (latest, v) => Math.max(latest, (v.leftAt ?? v.lastSeenAt).getTime()),
        0,
      )
    : lobby.createdAt.getTime();
  if (now - lastActivity >= LOBBY_EMPTY_CLOSE_MS) return 'empty';
  return null;
}

/**
 * The ids of the host's lobbies that are not active any more.
 *
 * This is what "clear the rooms that are over" acts on. It includes the
 * rooms that are still marked open: a study room nobody is in any more is
 * over even though nothing closed it, and the host should not have to wait
 * for a sweep to notice.
 */
export async function findInactiveLobbyIds(hostId: string): Promise<string[]> {
  const now = Date.now();
  let lobbies: LobbyState[];
  try {
    lobbies = await prisma.lobby.findMany({
      where: { hostId, status: { in: ['open', 'live'] } },
      select: {
        id: true, kind: true, targetCode: true,
        createdAt: true, expiresAt: true, lastActivityAt: true,
      },
    });
  } catch (err) {
    // Listing the host's rooms must not break the page that asked.
    console.error('[lobby] could not list inactive lobbies', err);
    return [];
  }

  const ids: string[] = [];
  for (const lobby of lobbies ?? []) {
    try {
      if (await lobbyEndReason(lobby, now)) ids.push(lobby.id);
    } catch (err) {
      // One bad lobby must not stop the rest.
      console.error('[lobby] could not judge lobby', lobby.id, err);
    }
  }
  return ids;
}

// ── Sweep ─────────────────────────────────────────────────────────────────────
// Lobbies are closed lazily: whenever somebody looks at a lobby (resolving a
// code, listing their own), stale ones are swept. No cron needed — a lobby
// nobody looks at is a lobby nobody cares about, and the next person who
// looks will see it closed.

const SWEEP_THROTTLE_MS = 30_000;
let lastSweepAt = 0;

/**
 * Close lobbies that are done:
 *   • quiz lobbies whose game room has finished — the game is over, there
 *     is nothing left for the lobby to front;
 *   • study lobbies that have been empty for two minutes — the grace
 *     period covers a refresh or a dropped connection, not a departure;
 *   • material-only study groups that have gone unused for two hours —
 *     they have no roster, so activity is the only honest measure.
 */
export async function sweepLobbies(opts: { force?: boolean } = {}): Promise<void> {
  const now = Date.now();
  if (!opts.force && now - lastSweepAt < SWEEP_THROTTLE_MS) return;
  lastSweepAt = now;

  let lobbies: LobbyState[];
  try {
    lobbies = await prisma.lobby.findMany({
      where: { status: { in: ['open', 'live'] } },
      select: {
        id: true, kind: true, targetCode: true,
        createdAt: true, expiresAt: true, lastActivityAt: true,
      },
      take: 200,
      orderBy: { createdAt: 'asc' },
    });
  } catch (err) {
    // The sweep is maintenance, not the read itself — it must never break
    // the resolve that triggered it.
    console.error('[lobby] sweep could not list lobbies', err);
    return;
  }
  if (!lobbies?.length) return;

  for (const lobby of lobbies ?? []) {
    try {
      if (await lobbyEndReason(lobby, now)) {
        await prisma.lobby.update({ where: { id: lobby.id }, data: { status: 'closed' } });
      }
    } catch (err) {
      // One bad lobby must not stop the sweep.
      console.error('[lobby] sweep failed for lobby', lobby.id, err);
    }
  }
}
