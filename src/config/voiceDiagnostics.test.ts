/**
 * Voice chat diagnostics — what the "Test voice" button runs.
 *
 * The point of these checks: voice fails in ways nobody can see. A blocked
 * microphone, a relay that stopped answering and a network that forbids
 * peer-to-peer traffic all look exactly the same from the outside.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

import {
  checkMicrophone,
  checkRelays,
  checkWebRtc,
  runVoiceDiagnostics,
} from './voiceDiagnostics';

const fakeTrack = {
  kind: 'audio',
  label: 'Test Microphone',
  readyState: 'live',
  stop: vi.fn(),
};

function fakeStream() {
  return {
    getTracks: () => [fakeTrack],
    getAudioTracks: () => [fakeTrack],
  } as unknown as MediaStream;
}

/** A WebSocket stand-in that opens or fails on command. */
class FakeSocket {
  static behaviour: 'open' | 'error' = 'open';
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  close = vi.fn();
  constructor(public url: string) {
    setTimeout(() => {
      if (FakeSocket.behaviour === 'open') this.onopen?.();
      else this.onerror?.();
    }, 0);
  }
}

describe('voice diagnostics', () => {
  beforeEach(() => {
    FakeSocket.behaviour = 'open';
    (globalThis as any).WebSocket = FakeSocket;
    (globalThis as any).AudioContext = undefined;
    (globalThis as any).RTCPeerConnection = undefined;
    (navigator as any).mediaDevices = {
      getUserMedia: vi.fn().mockResolvedValue(fakeStream()),
    };
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('reports a working microphone', async () => {
    const check = await checkMicrophone();

    expect(check.ok).toBe(true);
    expect(check.id).toBe('mic');
    expect(check.detail).toContain('Test Microphone');
  });

  it('says so when the microphone is blocked', async () => {
    (navigator as any).mediaDevices.getUserMedia = vi.fn().mockRejectedValue(
      Object.assign(new Error('denied'), { name: 'NotAllowedError' }),
    );

    const check = await checkMicrophone();

    expect(check.ok).toBe(false);
    // The message has to say what to do about it.
    expect(check.detail.toLowerCase()).toContain('allow');
  });

  it('reports a missing microphone plainly', async () => {
    (navigator as any).mediaDevices.getUserMedia = vi.fn().mockRejectedValue(
      Object.assign(new Error('none'), { name: 'NotFoundError' }),
    );

    const check = await checkMicrophone();

    expect(check.ok).toBe(false);
    expect(check.detail).toContain('No microphone');
  });

  it('counts the relays that answer', async () => {
    const check = await checkRelays(['wss://one.example', 'wss://two.example']);

    expect(check.ok).toBe(true);
    expect(check.detail).toContain('2 of 2');
  });

  it('fails when no relay answers', async () => {
    FakeSocket.behaviour = 'error';

    const check = await checkRelays(['wss://one.example', 'wss://two.example']);

    expect(check.ok).toBe(false);
    expect(check.detail).toContain('none of the 2 relays');
  });

  it('says when the browser has no WebRTC at all', async () => {
    const check = await checkWebRtc([]);

    expect(check.ok).toBe(false);
    expect(check.detail).toContain('no WebRTC support');
  });

  function fakePeerConnection(candidate: string) {
    (globalThis as any).RTCPeerConnection = class {
      onicecandidate: ((e: any) => void) | null = null;
      createDataChannel = vi.fn();
      createOffer = vi.fn().mockResolvedValue({});
      setLocalDescription = vi.fn().mockResolvedValue(undefined);
      close = vi.fn();
      constructor() {
        setTimeout(() => {
          this.onicecandidate?.({ candidate: { candidate } });
          this.onicecandidate?.({ candidate: null });
        }, 0);
      }
    };
  }

  it('reports a route that can be reached from the internet', async () => {
    fakePeerConnection('candidate:1 1 udp 1 1.2.3.4 1 typ srflx raddr 0.0.0.0 rport 0');

    const check = await checkWebRtc([{ urls: 'stun:stun.example' }]);

    expect(check.ok).toBe(true);
    expect(check.detail).toContain('direct route is available');
  });

  it('says when only a local route was found', async () => {
    fakePeerConnection('candidate:1 1 udp 1 1.2.3.4 1 typ host');

    const check = await checkWebRtc([{ urls: 'stun:stun.example' }]);

    // A host address cannot be reached from another network, and the
    // person reading the report has to be told that.
    expect(check.ok).toBe(false);
    expect(check.detail).toContain('same network only');
    expect(check.detail).toContain('TURN relay');
  });

  it('says when a relay route is available', async () => {
    fakePeerConnection('candidate:1 1 udp 1 1.2.3.4 1 typ relay');

    const check = await checkWebRtc([{ urls: 'turn:turn.example' }]);

    expect(check.ok).toBe(true);
    expect(check.detail).toContain('relay route is available');
  });

  it('runs every check and reports the room and the people in it', async () => {
    const result = await runVoiceDiagnostics({
      relayUrls: ['wss://one.example'],
      iceServers: [],
      roomName: 'voice-room-1',
      roomJoined: true,
      peerCount: 2,
    });

    const ids = result.checks.map(check => check.id);
    expect(ids).toContain('mic');
    expect(ids).toContain('relays');
    expect(ids).toContain('room');
    expect(ids).toContain('peers');

    const peers = result.checks.find(check => check.id === 'peers');
    expect(peers?.ok).toBe(true);
    expect(peers?.detail).toContain('2 connected');
  });

  it('marks the room as not joined when it is not', async () => {
    const result = await runVoiceDiagnostics({
      relayUrls: ['wss://one.example'],
      iceServers: [],
      roomName: 'voice-room-1',
      roomJoined: false,
      peerCount: 0,
    });

    const room = result.checks.find(check => check.id === 'room');
    expect(room?.ok).toBe(false);
    expect(room?.detail).toContain('not in voice-room-1');

    // The whole report is not "ready" while the room is missing.
    expect(result.ok).toBe(false);
  });
});
