/**
 * Is a quiz room still worth showing and joining?
 *
 * "Your active rooms" is a promise: everything in it can be rejoined. A room
 * you made this morning and are about to share can. A room you made last
 * Tuesday and never started cannot — it is a row with a code nobody can
 * use, and it stays in the list forever because nothing ever closes it.
 *
 * The question lives here, in one place, because two things depend on it:
 * the list of your rooms and the lobby that fronts the room. If the two
 * disagreed, a room could be gone from one and alive in the other.
 */
import { prisma } from './prisma.js';
import { gameManager } from './gameManager.js';

/**
 * How long a room waiting for players is worth keeping. Long enough to make
 * a room, share the code and gather people; short enough that a room left
 * over from last week is not still on the list.
 */
export const ROOM_WAITING_GRACE_MS = 2 * 60 * 60 * 1000; // two hours

/**
 * How long a room that has started is worth keeping. A battle is shorter
 * than this, so a room still marked live after it was abandoned — because
 * the server restarted, say — does not stay on the list for ever.
 */
export const ROOM_LIVE_GRACE_MS = 12 * 60 * 60 * 1000; // half a day

/** The parts of a room the decision is made from. */
export interface QuizRoomState {
  id: string;
  code: string;
  status: string;
  createdAt: Date;
}

/**
 * Is this room still in play?
 *
 * • A room the game server still holds is running right now — that is the
 *   surest sign of life there is.
 * • A room waiting for players is worth keeping while the host might still
 *   share it.
 * • A room marked live but no longer held by the game server was abandoned
 *   mid-game, so it gets the same grace as any other stale room.
 * • A finished room is over, whatever its age.
 */
export function quizRoomIsActive(room: QuizRoomState, now: number): boolean {
  if (room.status === 'live' && gameManager.getRoom(room.code)) return true;

  const age = now - room.createdAt.getTime();
  if (room.status === 'live') return age < ROOM_LIVE_GRACE_MS;
  if (room.status === 'lobby') return age < ROOM_WAITING_GRACE_MS;
  return false;
}

/**
 * The ids of the host's own quiz rooms that are over.
 *
 * These are the rooms "clear the rooms that are not active" removes. Only
 * rooms the caller hosts — somebody else's room is not theirs to delete.
 */
export async function findInactiveRoomIds(hostId: string): Promise<string[]> {
  const now = Date.now();
  let rooms: QuizRoomState[];
  try {
    rooms = await prisma.gameRoom.findMany({
      where: { hostId },
      select: { id: true, code: true, status: true, createdAt: true },
    });
  } catch (err) {
    // Listing the host's rooms must not break the page that asked.
    console.error('[rooms] could not list inactive rooms', err);
    return [];
  }
  return (rooms ?? []).filter(r => !quizRoomIsActive(r, now)).map(r => r.id);
}
