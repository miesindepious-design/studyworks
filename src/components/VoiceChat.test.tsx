/**
 * Voice chat — the signaling path.
 *
 * Voice has two ways to introduce two browsers to each other: a dedicated
 * Socket.IO server, and the free serverless path over public Nostr relays.
 * There is no dedicated server deployed, so the serverless path is the one
 * that actually runs — and it has to be wired correctly.
 *
 * The bug this pins down: the library hands back a room whose peer events
 * are null until you ASSIGN them. Calling them is a TypeError, and the
 * fallback died on it silently — leaving a room with no way to meet anyone.
 *
 * There is no testing-library in this project, so the component is driven
 * directly through `react-dom/client` and React 19's `act`.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createElement } from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import VoiceChat from './VoiceChat';
import { VOICE_RELAY_URLS } from '../config/voice';

const { trysteroMock, socketMock } = vi.hoisted(() => {
  // A room shaped like the real one: the peer events start out null and
  // only become functions when the caller assigns them.
  const room = {
    onPeerJoin: null as ((peerId: string) => void) | null,
    onPeerLeave: null as ((peerId: string) => void) | null,
    onPeerStream: null as ((stream: MediaStream, peerId: string) => void) | null,
    addStream: vi.fn(() => Promise.resolve()),
    removeStream: vi.fn(),
    leave: vi.fn(),
    makeAction: vi.fn(),
    getPeers: vi.fn(() => ({})),
  };

  const joinRoom = vi.fn((_config: unknown, _roomId: string) => room);

  return {
    trysteroMock: { room, joinRoom },
    socketMock: { io: vi.fn() },
  };
});

vi.mock('trystero/nostr', () => ({
  joinRoom: trysteroMock.joinRoom,
  selfId: 'me',
  defaultRelayUrls: VOICE_RELAY_URLS,
}));

vi.mock('socket.io-client', () => socketMock);

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

// A microphone, so the component gets as far as joining the room.
const fakeTrack = { kind: 'audio', enabled: true, stop: vi.fn() };
const fakeStream = { getTracks: () => [fakeTrack], getAudioTracks: () => [fakeTrack] } as unknown as MediaStream;

async function flush() {
  await act(async () => {
    await new Promise(resolve => setTimeout(resolve, 0));
  });
}

async function mount(signalingUrl: string) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);

  await act(async () => {
    root.render(createElement(VoiceChat, {
      signalingUrl,
      roomId: 'room-1',
      myPlayerId: 'me',
      peerIds: [],
      isVoiceActive: true,
    }));
  });
  await flush();
  // The fallback is started from an async callback.
  await act(async () => { await new Promise(r => setTimeout(r, 50)); });
  await flush();

  return { container, root };
}

describe('Voice chat — signaling', () => {
  beforeEach(() => {
    trysteroMock.joinRoom.mockClear();
    trysteroMock.room.addStream.mockClear();
    trysteroMock.room.leave.mockClear();
    trysteroMock.room.onPeerJoin = null;
    trysteroMock.room.onPeerLeave = null;
    trysteroMock.room.onPeerStream = null;
    socketMock.io.mockClear();

    // A microphone that always works.
    (navigator as any).mediaDevices = {
      getUserMedia: vi.fn().mockResolvedValue(fakeStream),
    };
    (globalThis as any).RTCPeerConnection = class {
      addTrack() {} close() {} createOffer() { return Promise.resolve({}); }
      setLocalDescription() { return Promise.resolve(); }
      setRemoteDescription() { return Promise.resolve(); }
      addIceCandidate() { return Promise.resolve(); }
      createAnswer() { return Promise.resolve({}); }
      onicecandidate = null; ontrack = null;
    };
  });

  it('joins the serverless room when there is no dedicated signaling server', async () => {
    const { root } = await mount('');

    expect(trysteroMock.joinRoom).toHaveBeenCalledTimes(1);
    await act(async () => root.unmount());
  });

  it('does not wait on a socket that can never answer', async () => {
    const { root } = await mount('');

    // With no dedicated server there is nothing to connect to; trying
    // anyway means every session sits through a doomed handshake first.
    expect(socketMock.io).not.toHaveBeenCalled();

    await act(async () => root.unmount());
  });

  it('assigns the peer events rather than calling them', async () => {
    const { root } = await mount('');

    // The library hands these back null. They only work if the caller
    // assigns them — calling one is a TypeError.
    expect(typeof trysteroMock.room.onPeerJoin).toBe('function');
    expect(typeof trysteroMock.room.onPeerLeave).toBe('function');
    expect(typeof trysteroMock.room.onPeerStream).toBe('function');

    await act(async () => root.unmount());
  });

  it('announces itself to the room when a peer arrives', async () => {
    const { root } = await mount('');

    const seen: string[] = [];
    const listener = (e: Event) => seen.push((e as CustomEvent).detail.playerId);
    window.addEventListener('voice:peer_joined', listener);

    trysteroMock.room.onPeerJoin?.('peer-1');
    window.removeEventListener('voice:peer_joined', listener);

    // The room is told somebody arrived, so the UI can show them.
    expect(seen).toContain('peer-1');

    // The newcomer's audio has to be sent to the peer that just arrived.
    expect(trysteroMock.room.addStream).toHaveBeenCalled();

    await act(async () => root.unmount());
  });

  it('uses the relays the Content Security Policy allows', async () => {
    const { root } = await mount('');

    const config = trysteroMock.joinRoom.mock.calls[0]?.[0];
    expect((config as { relayConfig?: { urls?: string[] } })?.relayConfig?.urls)
      .toEqual(VOICE_RELAY_URLS);

    await act(async () => root.unmount());
  });
});
