/**
 * Voice chat — the signaling path and the controls.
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
 * The other rule it pins down: the microphone is not opened until somebody
 * presses "Start voice chat". A click is the only moment a browser will
 * ask for the microphone and play sound without the request being
 * dismissed.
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

const { trysteroMock, socketMock, diagnosticsMock } = vi.hoisted(() => {
  // A room shaped like the real one: the peer events start out null and
  // only become functions when the caller assigns them.
  const room = {
    onPeerJoin: null as ((peerId: string) => void) | null,
    onPeerLeave: null as ((peerId: string) => void) | null,
    onPeerStream: null as ((stream: MediaStream, peerId: string) => void) | null,
    addStream: vi.fn((_stream: MediaStream, _options?: unknown) => Promise.resolve([])),
    removeStream: vi.fn(),
    leave: vi.fn(),
    makeAction: vi.fn(),
    // The library's own list of connected peers. It is the authoritative
    // one: the app's own list can be a frame behind.
    getPeers: vi.fn(() => ({} as Record<string, unknown>)),
  };

  const joinRoom = vi.fn((_config: unknown, _roomId: string, _callbacks?: unknown) => room);

  return {
    trysteroMock: { room, joinRoom },
    socketMock: { io: vi.fn() },
    diagnosticsMock: {
      runVoiceDiagnostics: vi.fn().mockResolvedValue({
        checks: [
          { id: 'mic', label: 'Microphone', ok: true, detail: 'Test Microphone' },
          { id: 'relays', label: 'Relays', ok: true, detail: '29 of 29 answered' },
        ],
        ok: true,
        ranAt: '2026-01-01T00:00:00.000Z',
      }),
    },
  };
});

vi.mock('trystero/nostr', () => ({
  joinRoom: trysteroMock.joinRoom,
  selfId: 'me',
  defaultRelayUrls: VOICE_RELAY_URLS,
}));

vi.mock('socket.io-client', () => socketMock);

vi.mock('../config/voiceDiagnostics', () => diagnosticsMock);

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
  // The room is joined from an async callback.
  await act(async () => { await new Promise(r => setTimeout(r, 50)); });
  await flush();

  return { container, root };
}

function button(container: HTMLElement, label: string): HTMLButtonElement | undefined {
  // The icon-only buttons are named by their title, the others by their text.
  return Array.from(container.querySelectorAll('button'))
    .find(b => (b.textContent || '').trim().includes(label)
      || (b.getAttribute('title') || '').includes(label));
}

async function click(container: HTMLElement, label: string) {
  const target = button(container, label);
  if (!target) throw new Error(`no button labelled "${label}"`);
  await act(async () => {
    target.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await new Promise(r => setTimeout(r, 20));
  });
  await flush();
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
    diagnosticsMock.runVoiceDiagnostics.mockClear();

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

    await act(async () => root.unmount());
  });

  it('gives the handshake more than ten seconds', async () => {
    const { root } = await mount('');

    // Ten seconds is the library's default, and it is not enough when the
    // answer has to travel back through a slow relay: the peer is dropped
    // and the call never connects.
    const callbacks = trysteroMock.joinRoom.mock.calls[0]?.[2] as
      { handshakeTimeoutMs?: number } | undefined;
    expect(callbacks?.handshakeTimeoutMs).toBeGreaterThan(10000);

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

describe('Voice chat — the controls', () => {
  beforeEach(() => {
    trysteroMock.joinRoom.mockClear();
    trysteroMock.room.addStream.mockClear();
    trysteroMock.room.leave.mockClear();
    trysteroMock.room.onPeerJoin = null;
    trysteroMock.room.onPeerLeave = null;
    trysteroMock.room.onPeerStream = null;
    socketMock.io.mockClear();
    diagnosticsMock.runVoiceDiagnostics.mockClear();
    trysteroMock.room.getPeers.mockReturnValue({});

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

  it('does not open the microphone until Start voice chat is pressed', async () => {
    const { container, root } = await mount('');

    // Asking for the microphone without a click is what gets the request
    // dismissed — and the person never finds out that voice is off.
    expect((navigator.mediaDevices.getUserMedia as any).mock.calls.length).toBe(0);
    expect(button(container, 'Start voice chat')).toBeTruthy();

    await act(async () => root.unmount());
  });

  it('opens the microphone and joins the room when Start is pressed', async () => {
    const { container, root } = await mount('');

    await click(container, 'Start voice chat');

    expect((navigator.mediaDevices.getUserMedia as any).mock.calls.length).toBe(1);
    // The room was already joined, so the mic is sent to whoever is there.
    expect(button(container, 'Mute Microphone')).toBeTruthy();

    await act(async () => root.unmount());
  });

  it('sends the voice to a peer that arrives after the start', async () => {
    const { container, root } = await mount('');

    await click(container, 'Start voice chat');
    trysteroMock.room.addStream.mockClear();

    await act(async () => { trysteroMock.room.onPeerJoin?.('peer-1'); });
    await flush();

    // The newcomer's audio has to be sent to the peer that just arrived.
    expect(trysteroMock.room.addStream).toHaveBeenCalled();

    await act(async () => root.unmount());
  });

  it('keeps the start button when the microphone is blocked', async () => {
    (navigator as any).mediaDevices.getUserMedia = vi.fn().mockRejectedValue(
      Object.assign(new Error('denied'), { name: 'NotAllowedError' }),
    );
    const { container, root } = await mount('');

    await click(container, 'Start voice chat');

    // The reason is on screen, and the button is still there to try again.
    expect(container.textContent).toContain('Mic blocked');
    expect(button(container, 'Start voice chat')).toBeTruthy();

    await act(async () => root.unmount());
  });

  it('shows how many people are in the voice room', async () => {
    const { container, root } = await mount('');

    expect(container.textContent).toContain('0 in voice');

    await act(async () => { trysteroMock.room.onPeerJoin?.('peer-1'); });
    await flush();

    expect(container.textContent).toContain('1 in voice');

    await act(async () => root.unmount());
  });


  it('sends the voice to every peer the room knows about when Start is pressed', async () => {
    const { container, root } = await mount('');

    // A peer that was already in the room before the microphone opened.
    trysteroMock.room.getPeers.mockReturnValue({ 'peer-1': {}, 'peer-2': {} });
    await click(container, 'Start voice chat');

    const targets = trysteroMock.room.addStream.mock.calls
      .map(call => (call[1] as { target?: string } | undefined)?.target)
      .filter(Boolean);
    expect(targets).toContain('peer-1');
    expect(targets).toContain('peer-2');

    await act(async () => root.unmount());
  });

  it('keeps a peer that arrived before the microphone was ready', async () => {
    const { container, root } = await mount('');

    // The peer arrives first — the app is told about it, and the list is
    // kept even though the microphone is not open yet.
    await act(async () => { trysteroMock.room.onPeerJoin?.('peer-1'); });
    await flush();

    await click(container, 'Start voice chat');

    const targets = trysteroMock.room.addStream.mock.calls
      .map(call => (call[1] as { target?: string } | undefined)?.target)
      .filter(Boolean);
    // Without this, the person who was waiting hears nothing — a one-way
    // call that looks like a broken microphone on their side.
    expect(targets).toContain('peer-1');

    await act(async () => root.unmount());
  });


  it('counts the people the room reports, not the ones it remembers', async () => {
    // The room already knows about a peer that arrived before this
    // component did — the events for it were sent long ago.
    trysteroMock.room.getPeers.mockReturnValue({ 'peer-1': {} });

    const { container, root } = await mount('');

    // The count is read from the room, so a call that is already running is
    // not reported as empty.
    expect(container.textContent).toContain('1 in voice');

    await act(async () => root.unmount());
  });


  it('rebuilds the room when nobody has connected', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root: Root = createRoot(container);

    await act(async () => {
      root.render(createElement(VoiceChat, {
        signalingUrl: '',
        roomId: 'room-1',
        myPlayerId: 'me',
        peerIds: [],
        isVoiceActive: true,
        reconnectAfterMs: 60,
      }));
    });
    await flush();
    await act(async () => { await new Promise(r => setTimeout(r, 50)); });
    await flush();

    const joinsBefore = trysteroMock.joinRoom.mock.calls.length;

    // With nobody in the room the room is started over, because a stale
    // one never recovers by itself.
    await act(async () => { await new Promise(r => setTimeout(r, 250)); });
    await flush();

    expect(trysteroMock.room.leave).toHaveBeenCalled();
    expect(trysteroMock.joinRoom.mock.calls.length).toBeGreaterThan(joinsBefore);

    await act(async () => root.unmount());
  });


  it('asks for the microphone with echo cancellation and noise suppression', async () => {
    const { container, root } = await mount('');

    await click(container, 'Start voice chat');

    const constraints = (navigator.mediaDevices.getUserMedia as any).mock.calls[0]?.[0];
    // Without echo cancellation the call plays into its own microphone and
    // the other person hears themselves. Without noise suppression the gain
    // control turns the room's noise into a constant hiss.
    expect(constraints?.audio?.echoCancellation).toBe(true);
    expect(constraints?.audio?.noiseSuppression).toBe(true);
    expect(constraints?.audio?.autoGainControl).toBe(true);

    await act(async () => root.unmount());
  });

  it('plays the other voice louder than it arrives', async () => {
    const gains: any[] = [];
    (globalThis as any).AudioContext = class {
      state = 'running';
      destination = {};
      createDynamicsCompressor() {
        return { threshold: {}, ratio: {}, attack: {}, release: {}, connect: vi.fn() };
      }
      createGain() {
        const node = { gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() };
        gains.push(node);
        return node;
      }
      createMediaStreamSource() { return { connect: vi.fn() }; }
    };

    const { root } = await mount('');

    await act(async () => { trysteroMock.room.onPeerStream?.(fakeStream, 'peer-1'); });
    await flush();

    // The voice arrives quiet, so it is given real gain — more than an
    // audio element's volume of 1 can give.
    const voiceGain = gains.find(g => g.gain.value > 1);
    expect(voiceGain).toBeTruthy();
    expect(voiceGain.gain.value).toBeGreaterThan(1);

    await act(async () => root.unmount());
    delete (globalThis as any).AudioContext;
  });

  it('falls back to the plain audio element when there is no Web Audio', async () => {
    delete (globalThis as any).AudioContext;

    const { root } = await mount('');

    await act(async () => { trysteroMock.room.onPeerStream?.(fakeStream, 'peer-1'); });
    await flush();

    // No graph means the element plays it — quieter, but never silent.
    const audios = document.querySelectorAll('audio');
    expect(audios.length).toBeGreaterThan(0);
    expect(audios[0].muted).toBe(false);

    await act(async () => root.unmount());
  });

  it('runs the test and shows what it found', async () => {
    const { container, root } = await mount('');

    await click(container, 'Test voice');

    expect(diagnosticsMock.runVoiceDiagnostics).toHaveBeenCalled();
    expect(container.textContent).toContain('Voice chat is ready');
    expect(container.textContent).toContain('29 of 29 answered');

    await act(async () => root.unmount());
  });
});
