import { apiGet, apiPost, apiDelete } from './client';

export type PowerUpType = '50/50' | 'extra-time' | 'double-points';

export interface GamePlayerInfo { userId: string; name: string; xp: number; }
export interface GameRoomSummary {
  code: string;
  status: 'lobby' | 'live' | 'finished';
  source: 'flashcards' | 'topic';
  topic?: string | null;
  questionCount: number;
  host: { id: string; name?: string | null };
  players: GamePlayerInfo[];
  live: { connectedPlayers: number } | null;
}

export interface CreateRoomBody {
  source?: 'flashcards' | 'topic' | 'files';
  topic?: string;
  flashcardIds?: string[];
  /** 'files' source: the lobby the group shares material in. */
  lobbyCode?: string;
  /** 'files' source: the subset of shared files to build the round from. */
  fileIds?: string[];
  questionCount?: number;
  perQuestionSec?: number;
  baseXp?: number;
}

export function createGameRoom(body: CreateRoomBody) {
  return apiPost<{ code: string; roomId: string; questionCount: number; lobbyCode: string | null }>('/api/game/rooms', body);
}

export function getGameRoom(code: string) {
  return apiGet<GameRoomSummary>(`/api/game/rooms/${code}`);
}

/** A room of mine that is still active — it can be rejoined. */
export interface MyGameRoom {
  code: string;
  status: string;
  source: string;
  host: string;
  questionCount: number;
}

export interface MyGameRooms {
  /** The rooms that can still be joined. */
  rooms: MyGameRoom[];
  /** How many of my rooms are over — the ones "clear" would take. */
  inactiveCount: number;
}

/**
 * The rooms of mine that are still active, plus how many are over.
 *
 * A room that is not active is never in this list: it is not joinable, and
 * a row with a code nobody can use is worse than no row at all.
 */
export function listMyGameRooms() {
  return apiGet<MyGameRooms>('/api/game/rooms');
}

/** Delete every room of mine that is no longer active, in one go. */
export function deleteInactiveGameRooms() {
  return apiDelete<{ ok: true; deleted: number }>('/api/game/rooms');
}

/** Delete one room of mine. */
export function deleteGameRoom(code: string) {
  return apiDelete<{ ok: true }>(`/api/game/rooms/${encodeURIComponent(code)}`);
}

export function getGameTicket(code: string) {
  return apiPost<{ ticket: string; wsUrl: string }>('/api/game/auth-ticket', { roomCode: code });
}

export function startGameRoom(code: string) {
  return apiPost<{ ok: true }>(`/api/game/rooms/${code}/start`, {});
}
