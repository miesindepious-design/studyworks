import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';

import { IconBell, IconMic, IconMute, IconPlug, IconPlay, IconVolumeOff } from '../components/icons';
import { VOICE_RELAY_URLS } from '../config/voice';
import { runVoiceDiagnostics, type VoiceDiagnostics } from '../config/voiceDiagnostics';
/**
 * Voice chat — P2P WebRTC audio with two signaling paths:
 *
 * 1. Socket.IO (primary): the app's own signaling server
 *    (VITE_VOICE_SIGNALING_URL or same-origin).
 * 2. Trystero (fallback): fully free, serverless signaling over public
 *    Nostr relays. Kicks in automatically when the Socket.IO server is
 *    unreachable, so study-room voice keeps working with zero infrastructure.
 *    Audio itself is always peer-to-peer WebRTC in both modes.
 *
 * Optional TURN (Metered Open Relay, free 20 GB/month) is injected via env:
 *   VITE_TURN_USERNAME / VITE_TURN_CREDENTIAL
 */
/**
 * How much louder the other person's voice is played than it arrives.
 * The microphone's own gain control is conservative, so without this the
 * other person is barely there.
 */
const VOICE_PLAYBACK_GAIN = 2.5;

function buildIceServers(): RTCIceServer[] {
  const base: RTCIceServer[] = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' },
    // Metered Open Relay free STUN — no credentials needed
    { urls: 'stun:standard.relay.metered.ca:80' },
  ];

  const username = import.meta.env.VITE_TURN_USERNAME as string | undefined;
  const credential = import.meta.env.VITE_TURN_CREDENTIAL as string | undefined;

  if (username && credential) {
    base.push(
      { urls: 'turn:standard.relay.metered.ca:80',  username, credential },
      { urls: 'turn:standard.relay.metered.ca:80?transport=tcp', username, credential },
      { urls: 'turn:standard.relay.metered.ca:443', username, credential },
      { urls: 'turns:standard.relay.metered.ca:443?transport=tcp', username, credential },
    );
  }

  return base;
}

export interface VoiceChatProps {
  /**
   * The dedicated Socket.IO signaling server, if there is one. Voice works
   * without it — the free serverless path is used instead.
   */
  signalingUrl?: string;
  roomId: string;
  myPlayerId: string;
  peerIds: string[];
  isVoiceActive?: boolean;
  /**
   * How long to wait, with nobody connected, before the room is started
   * over. A stale room never recovers on its own.
   */
  reconnectAfterMs?: number;
}

type SignalingMode = 'socket' | 'p2p';

export default function VoiceChat({
  signalingUrl,
  roomId,
  myPlayerId,
  peerIds,
  isVoiceActive,
  reconnectAfterMs = 30000,
}: VoiceChatProps) {
  // There may be no dedicated signaling server. Voice works without one.
  const voiceServerUrl = signalingUrl ?? '';
  const [isMuted, setIsMuted] = useState(false);
  const [isDeafened, setIsDeafened] = useState(false);
  const [micError, setMicError] = useState<string | null>(null);
  // Surface which signaling path is live so the UI can reassure the user.
  const [signalingMode, setSignalingMode] = useState<SignalingMode>('socket');
  // Peers the signaling server told us about. The parent component learns
  // about peers through the lobby roster, which is polled — too slow, and
  // separate from the voice room. The voice layer keeps its own list so it
  // can call a peer the moment the server reveals it.
  const [discoveredPeers, setDiscoveredPeers] = useState<string[]>([]);

  const localStreamRef = useRef<MediaStream | null>(null);
  const peerConnections = useRef<Record<string, RTCPeerConnection>>({});
  const pendingCandidates = useRef<Record<string, RTCIceCandidateInit[]>>({});
  const remoteAudiosRef = useRef<Record<string, HTMLAudioElement>>({});
  const socketRef = useRef<unknown | null>(null);
  const modeRef = useRef<SignalingMode>('socket');
  const trysteroRoomRef = useRef<{ leave: () => void; addStream: (s: MediaStream, o?: any) => Promise<void[]>; removeStream: (s: MediaStream, o?: any) => void } | null>(null);
  const deafenedRef = useRef(false);
  /** Peers we already offered to — keeps two offers from colliding. */
  const initiatedRef = useRef<Set<string>>(new Set());
  /**
   * Voice does not start by itself. The microphone is asked for, and the
   * room is joined, only when the person presses "Start voice chat" — a
   * click is the one moment a browser lets both happen without a prompt
   * being dismissed, and it is the moment the person can see they did it.
   */
  const [voiceStarted, setVoiceStarted] = useState(false);
  const [voiceBusy, setVoiceBusy] = useState(false);
  /**
   * How many people are actually connected on the voice line.
   *
   * This is read from the room itself rather than remembered, because a
   * remembered number goes stale: the component can be mounted again while
   * the call is still running, and nobody is going to announce the people
   * who are already there a second time.
   */
  const [voicePeerCount, setVoicePeerCount] = useState(0);
  const [diagnostics, setDiagnostics] = useState<VoiceDiagnostics | null>(null);
  const [testing, setTesting] = useState(false);
  /** The browser refused to play the other person's voice until a click. */
  const [audioBlocked, setAudioBlocked] = useState(false);
  /** Read inside callbacks, where the state value would be stale. */
  const voiceStartedRef = useRef(false);
  /**
   * The output the other people's voices are played through.
   *
   * An audio element can only go up to full volume, and the voice arrives
   * well below that, so the sound is given real gain and then compressed
   * so that one loud talker does not clip the rest. When the browser
   * refuses to run the audio (it needs a click first), the plain element
   * is used instead — quieter, but never silent.
   */
  const voiceOutputRef = useRef<{
    ctx: AudioContext;
    compressor: DynamicsCompressorNode;
  } | null>(null);
  /** One gain per peer, so one person can be deafened without the others. */
  const peerGainsRef = useRef<Record<string, GainNode>>({});
  /**
   * The peers in the voice room, kept as they arrive.
   *
   * This is a plain set rather than the React state, because the moment the
   * microphone opens the voice has to go to everybody who is already there.
   * The state value is only painted on screen, and a paint can be a frame
   * behind — which is exactly enough to leave one side talking to nobody.
   */
  const voicePeersRef = useRef<Set<string>>(new Set());

  // Everyone we could call: the parent's peer list plus whoever the signaling
  // server has told us about.
  const effectivePeerIds = useMemo(() => {
    const ids = [...peerIds, ...discoveredPeers].filter(id => id && id !== myPlayerId);
    return Array.from(new Set(ids));
  }, [peerIds, discoveredPeers, myPlayerId]);

  // Read through a ref so a changing peer list doesn't tear down and re-open
  // the signaling socket on every roster poll.
  const peerIdsRef = useRef<string[]>([]);
  peerIdsRef.current = effectivePeerIds;

  /**
   * The shared output for the voices, created the first time it is needed.
   * Returns null when the browser has no Web Audio.
   */
  const ensureVoiceOutput = useCallback(() => {
    if (voiceOutputRef.current) return voiceOutputRef.current;
    const Ctor =
      (window as any).AudioContext || (window as any).webkitAudioContext;
    if (!Ctor) return null;
    try {
      const ctx: AudioContext = new Ctor();
      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -20;
      compressor.ratio.value = 8;
      compressor.attack.value = 0.003;
      compressor.release.value = 0.2;
      compressor.connect(ctx.destination);
      voiceOutputRef.current = { ctx, compressor };
      return voiceOutputRef.current;
    } catch {
      return null;
    }
  }, []);

  /**
   * Play an audio element, whatever it gives back.
   *
   * The promise is the normal case; an element that is already playing, or
   * a browser that refuses, gives something else — and a call that throws
   * here would take the whole voice panel down with it.
   */
  const playRemoteAudio = useCallback((audio: HTMLAudioElement) => {
    try {
      const result = audio.play() as unknown as Promise<void> | undefined;
      if (result && typeof result.then === 'function') {
        result
          .then(() => setAudioBlocked(false))
          .catch((err: any) => {
            // Refused until the user interacts with the page; the unlock
            // handler retries on the next click. Say so, because silence
            // otherwise looks like a broken microphone on the other end.
            console.warn('[VoiceChat] remote audio not playing yet:', err?.name);
            setAudioBlocked(true);
          });
      }
    } catch {
      setAudioBlocked(true);
    }
  }, []);

  const attachRemoteAudio = useCallback((peerId: string, stream: MediaStream) => {
    let audioEl = remoteAudiosRef.current[peerId];
    if (!audioEl) {
      audioEl = new Audio();
      audioEl.autoplay = true;
      audioEl.setAttribute('playsinline', 'true');
      // A detached element is refused by strict autoplay policies, so keep
      // it in the document — hidden, but present.
      audioEl.style.display = 'none';
      document.body.appendChild(audioEl);
      remoteAudiosRef.current[peerId] = audioEl;
    }
    audioEl.srcObject = stream;
    audioEl.volume = 1;

    // The sound is given real gain through Web Audio when the browser will
    // run it. The element is kept as the fallback: a browser that will not
    // start the audio graph still plays the voice, just at full volume
    // rather than louder.
    const output = ensureVoiceOutput();
    let throughGraph = false;
    if (output && output.ctx.state === 'running') {
      try {
        const source = output.ctx.createMediaStreamSource(stream);
        const gain = output.ctx.createGain();
        gain.gain.value = deafenedRef.current ? 0 : VOICE_PLAYBACK_GAIN;
        source.connect(gain);
        gain.connect(output.compressor);
        peerGainsRef.current[peerId] = gain;
        // The element must not play it as well, or the voice is heard twice.
        audioEl.muted = true;
        throughGraph = true;
      } catch {
        throughGraph = false;
      }
    }

    if (throughGraph) {
      setAudioBlocked(false);
      return;
    }

    audioEl.muted = deafenedRef.current;
    playRemoteAudio(audioEl);
  }, [ensureVoiceOutput, playRemoteAudio]);

  const cleanupVoice = useCallback(() => {
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
    }
    Object.values(peerConnections.current).forEach((pc) => {
      try {
        pc.close();
      } catch {}
    });
    peerConnections.current = {};
    pendingCandidates.current = {};

    Object.values(remoteAudiosRef.current).forEach((a) => {
      try {
        a.pause();
        a.srcObject = null;
        a.remove();
      } catch {}
    });
    remoteAudiosRef.current = {};
    initiatedRef.current.clear();

    // Leave the Trystero room if the P2P fallback was active
    if (trysteroRoomRef.current) {
      try { trysteroRoomRef.current.leave(); } catch {}
      trysteroRoomRef.current = null;
    }
    modeRef.current = 'socket';
    setSignalingMode('socket');
  }, []);

  const createPeerConnection = useCallback(
    (targetPlayerId: string): RTCPeerConnection => {
      if (peerConnections.current[targetPlayerId]) {
        return peerConnections.current[targetPlayerId];
      }

      const pc = new RTCPeerConnection({ iceServers: buildIceServers() });

      if (localStreamRef.current) {
        localStreamRef.current.getTracks().forEach((track) => {
          pc.addTrack(track, localStreamRef.current!);
        });
      }

      pc.onicecandidate = (event) => {
        if (event.candidate && modeRef.current === 'socket') {
          (socketRef.current as any)?.emit?.('voice:signal', {
            roomId,
            senderPlayerId: myPlayerId,
            targetPlayerId,
            signal: { candidate: event.candidate.toJSON() },
          });
        }
      };

      pc.ontrack = (event) => {
        attachRemoteAudio(targetPlayerId, event.streams[0]);
      };

      peerConnections.current[targetPlayerId] = pc;
      return pc;
    },
    [attachRemoteAudio, myPlayerId, roomId],
  );

  const ensureLocalStream = useCallback(async (): Promise<MediaStream | null> => {
    if (localStreamRef.current) return localStreamRef.current;
    setMicError(null);
    try {
      if (!navigator?.mediaDevices?.getUserMedia) {
        setMicError('Audio devices not supported in this browser.');
        return null;
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          // Echo cancellation matters here: the call is played out of the
          // speakers, and without it the microphone picks the other person
          // up again and sends it back. Noise suppression matters for the
          // same reason — the gain control below would otherwise turn the
          // room's noise into a constant hiss. The gain control itself
          // stays on, so a quiet microphone is still brought up.
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: false,
      });
      localStreamRef.current = stream;
      return stream;
    } catch (err: any) {
      if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
        setMicError('Mic blocked. Click to retry.');
      } else {
        setMicError('Mic unavailable. Click to retry.');
      }
      return null;
    }
  }, []);

  /** Offer to one peer. Exactly one side offers — id order decides — so the
   *  two clients never send competing offers at the same moment. */
  const callPeer = useCallback(async (targetId: string) => {
    if (!targetId || targetId === myPlayerId) return;
    if (modeRef.current !== 'socket') return;

    const pc = createPeerConnection(targetId);

    const isInitiator = myPlayerId < targetId;
    if (!isInitiator) return;
    if (initiatedRef.current.has(targetId)) return;
    initiatedRef.current.add(targetId);

    try {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      (socketRef.current as any)?.emit?.('voice:signal', {
        roomId,
        senderPlayerId: myPlayerId,
        targetPlayerId: targetId,
        signal: { sdp: pc.localDescription },
      });
    } catch (e) {
      initiatedRef.current.delete(targetId);
      console.warn('[VoiceChat] failed to send offer:', e);
    }
  }, [createPeerConnection, myPlayerId, roomId]);

  const startVoiceSession = useCallback(async () => {
    if (modeRef.current !== 'socket') return;
    const stream = await ensureLocalStream();
    if (!stream) return;

    for (const targetId of peerIdsRef.current) {
      await callPeer(targetId);
    }
  }, [callPeer, ensureLocalStream]);

  // ── P2P fallback (Trystero over Nostr relays — free, serverless) ──────────
  /**
   * Join the serverless room. This does NOT ask for the microphone — the
   * room can be joined early, but the voice only starts once the person
   * says so.
   */
  const joinServerlessRoom = useCallback(async () => {
    if (trysteroRoomRef.current) return;
    modeRef.current = 'p2p';
    setSignalingMode('p2p');

    try {
      const nostrModule = await import('trystero/nostr');
      const joinRoom = (nostrModule as any).joinRoom;
      const room = joinRoom(
        {
          appId: 'studyworks-voice',
          rtcConfig: { iceServers: buildIceServers() },
          // The relays are named explicitly: the desktop app's Content
          // Security Policy has to allow each one, so the list has to
          // match the policy exactly rather than follow a library default.
          relayConfig: { urls: VOICE_RELAY_URLS },
        },
        `voice-${roomId}`,
        {
          // Ten seconds is the library's default, and it is not enough on a
          // slow network: the offer goes out through a relay and the
          // answer has to come back the same way. When the answer is late
          // the peer is dropped and the call never connects, with nothing
          // on screen to say why. A minute of patience costs nothing when
          // the connection succeeds in three.
          handshakeTimeoutMs: 60000,
        },
      );
      trysteroRoomRef.current = room;

      // These are properties, not methods. The library hands back a room
      // whose `onPeerJoin` and friends are null until you assign them, so
      // calling one is a TypeError — which is how the fallback used to die
      // silently and leave the room with no way to meet anyone.
      room.onPeerJoin = (peerId: string) => {
        // Announce presence to StudyRoom (uses trystero's peer id, which is
        // not the logged-in user id — the UI shows it as a voice participant).
        voicePeersRef.current.add(peerId);
        setVoicePeerCount(voicePeersRef.current.size);
        window.dispatchEvent(new CustomEvent('voice:peer_joined', { detail: { playerId: peerId } }));
        // The microphone is read from the ref, not captured: a peer can
        // arrive before the person has given the microphone permission, and
        // a captured value would then be missing for good.
        const local = localStreamRef.current;
        if (local) room.addStream(local, { target: peerId }).catch(() => {});
        refreshVoicePeers();
      };

      room.onPeerLeave = (peerId: string) => {
        voicePeersRef.current.delete(peerId);
        setVoicePeerCount(voicePeersRef.current.size);
        refreshVoicePeers();
        window.dispatchEvent(new CustomEvent('voice:peer_left', { detail: { playerId: peerId } }));
        const audio = remoteAudiosRef.current[peerId];
        if (audio) {
          try { audio.pause(); audio.srcObject = null; } catch {}
          delete remoteAudiosRef.current[peerId];
        }
        const gain = peerGainsRef.current[peerId];
        if (gain) {
          try { gain.disconnect(); } catch {}
          delete peerGainsRef.current[peerId];
        }
      };

      room.onPeerStream = (remoteStream: MediaStream, peerId: string) => {
        attachRemoteAudio(peerId, remoteStream);
        voicePeersRef.current.add(peerId);
        setVoicePeerCount(voicePeersRef.current.size);
        window.dispatchEvent(new CustomEvent('voice:peer_joined', { detail: { playerId: peerId } }));
      };

      console.info('[VoiceChat] Using free P2P signaling (Trystero/Nostr).');
      // Anyone already in the room is picked up straight away — the events
      // for them were sent before this component existed.
      refreshVoicePeers();
    } catch (e) {
      console.warn('[VoiceChat] P2P fallback failed:', e);
      setMicError('Voice unavailable: the peer-to-peer room could not be opened.');
    }
  }, [attachRemoteAudio, roomId]);

  /**
   * Read the people who are connected on the voice line, straight from the
   * room. The room is the only thing that knows for certain.
   */
  const refreshVoicePeers = useCallback(() => {
    const room = trysteroRoomRef.current as unknown as {
      getPeers?: () => Record<string, unknown>;
    } | null;
    if (!room) {
      setVoicePeerCount(0);
      return [];
    }
    let ids: string[] = [];
    try {
      ids = Object.keys(room.getPeers?.() ?? {});
    } catch {
      ids = [];
    }
    // The room knows who is connected; the announcements know who arrived.
    // Both are kept: a room that has not caught up yet must never make the
    // app say the call is empty.
    ids.forEach(id => voicePeersRef.current.add(id));
    setVoicePeerCount(voicePeersRef.current.size);
    return ids;
  }, []);

  /**
   * Send the microphone to everybody in the voice room.
   *
   * The list comes from the library itself (`getPeers` is the authoritative
   * set of connected peers) as well as from the peers we were told about.
   * Both are used, because missing one peer is what makes a call one-way:
   * that person can hear you and you cannot hear them.
   */
  const sendVoiceToEveryone = useCallback(async (stream: MediaStream) => {
    const room = trysteroRoomRef.current as unknown as {
      getPeers?: () => Record<string, unknown>;
      addStream: (s: MediaStream, o?: any) => Promise<void[]>;
    } | null;
    if (!room) return;

    const known = new Set<string>(voicePeersRef.current);
    try {
      const peers = room.getPeers?.();
      if (peers) Object.keys(peers).forEach(id => known.add(id));
    } catch {
      /* the library may not expose the peers yet; the set we have will do */
    }

    for (const peerId of known) {
      try {
        await room.addStream(stream, { target: peerId });
      } catch {
        // A peer that has gone away is not an error worth stopping for.
      }
    }
  }, []);

  /**
   * Start the room over.
   *
   * A room that has not connected anybody may be sitting on a relay
   * connection that has quietly died, or on a state the library never
   * recovers from. Leaving and joining again re-subscribes, re-announces
   * and — if the microphone is already open — sends the voice to whoever
   * turns up. It is the difference between a call that connects in a
   * minute and a call that never connects at all.
   */
  const restartServerlessRoom = useCallback(async () => {
    const room = trysteroRoomRef.current;
    if (room) {
      try { room.leave(); } catch { /* it may already be gone */ }
      trysteroRoomRef.current = null;
    }
    voicePeersRef.current.clear();
    setVoicePeerCount(0);
    await joinServerlessRoom();
    const stream = localStreamRef.current;
    if (stream) await sendVoiceToEveryone(stream);
  }, [joinServerlessRoom, sendVoiceToEveryone]);

  /**
   * The "Start voice chat" button.
   *
   * A click is the moment the browser will ask for the microphone and play
   * sound without a prompt being dismissed, so everything that needs a
   * gesture happens here.
   */
  const startVoiceNow = useCallback(async () => {
    if (voiceBusy) return;
    setVoiceBusy(true);
    try {
      // Any sound already waiting to play is released now, while this
      // click still counts as a gesture.
      Object.values(remoteAudiosRef.current).forEach(audio => {
        if (audio && audio.paused && !audio.muted) audio.play().catch(() => {});
      });
      // The browser will not start the audio graph without a click either,
      // and this is the click. A voice that is louder than it arrives needs
      // the graph running before the other person's sound comes in.
      const output = ensureVoiceOutput();
      if (output && output.ctx.state !== 'running') {
        output.ctx.resume().catch(() => {});
      }

      const stream = await ensureLocalStream();
      if (!stream) {
        return;
      }

      setVoiceStarted(true);
      voiceStartedRef.current = true;
      if (modeRef.current === 'socket') {
        await startVoiceSession();
      } else {
        await joinServerlessRoom();
        // The room may have been joined before the microphone was ready, so
        // the voice is sent to everybody already there — not only to the
        // people who arrive later.
        await sendVoiceToEveryone(stream);
      }
    } catch (err) {
      console.warn('[VoiceChat] could not start:', err);
      setMicError('Voice could not start. Press Test voice to see why.');
    } finally {
      setVoiceBusy(false);
    }
  }, [ensureLocalStream, joinServerlessRoom, startVoiceSession, voiceBusy]);

  /**
   * The "Test voice" button: find out which part is broken instead of
   * guessing.
   */
  const runVoiceTest = useCallback(async () => {
    setTesting(true);
    try {
      // Read the room first: the report has to describe now, not the moment
      // the button was pressed.
      refreshVoicePeers();
      const result = await runVoiceDiagnostics({
        relayUrls: VOICE_RELAY_URLS,
        iceServers: buildIceServers(),
        roomName: `voice-${roomId}`,
        roomJoined: Boolean(trysteroRoomRef.current) || modeRef.current === 'socket',
        peerCount: signalingMode === 'p2p' ? voicePeerCount : discoveredPeers.length,
        roomCount: effectivePeerIds.length,
      });
      setDiagnostics(result);
    } catch (err) {
      console.warn('[VoiceChat] test failed:', err);
      setDiagnostics({
        checks: [{
          id: 'test',
          label: 'Test',
          ok: false,
          detail: 'The test could not run: ' + ((err as any)?.message || 'unknown error'),
        }],
        ok: false,
        ranAt: new Date().toISOString(),
      });
    } finally {
      setTesting(false);
    }
  }, [discoveredPeers.length, effectivePeerIds.length, refreshVoicePeers, roomId, signalingMode, voicePeerCount]);

  const toggleMute = useCallback(() => {
    const nextMuted = !isMuted;
    setIsMuted(nextMuted);
    if (localStreamRef.current) {
      localStreamRef.current.getAudioTracks().forEach((track) => {
        track.enabled = !nextMuted;
      });
    }
    if (modeRef.current === 'socket') {
      (socketRef.current as any)?.emit?.('voice:state', {
        roomId,
        isMuted: nextMuted,
        isDeafened,
      });
    }
  }, [isDeafened, isMuted, roomId]);

  const toggleDeafen = useCallback(() => {
    const nextDeafened = !isDeafened;
    setIsDeafened(nextDeafened);
    deafenedRef.current = nextDeafened;
    Object.values(remoteAudiosRef.current).forEach((audio) => {
      if (audio) audio.muted = nextDeafened;
    });
    // The voices played through the audio graph have their own gain.
    Object.values(peerGainsRef.current).forEach(gain => {
      gain.gain.value = nextDeafened ? 0 : VOICE_PLAYBACK_GAIN;
    });
    if (nextDeafened) {
      setIsMuted(true);
      localStreamRef.current?.getAudioTracks().forEach((t) => (t.enabled = false));
    }
    if (modeRef.current === 'socket') {
      (socketRef.current as any)?.emit?.('voice:state', {
        roomId,
        isMuted: nextDeafened ? true : isMuted,
        isDeafened: nextDeafened,
      });
    }
  }, [isDeafened, isMuted, roomId]);

  useEffect(() => {
    if (!isVoiceActive) {
      cleanupVoice();
      return;
    }

    let socket: unknown = null;
    let cancelled = false;
    let connectTimeout: ReturnType<typeof setTimeout> | undefined;
    let socketConnected = false;

    const unlockAudio = () => {
      Object.values(remoteAudiosRef.current).forEach((audio) => {
        if (audio && audio.paused && !audio.muted) playRemoteAudio(audio);
      });
      // The audio graph can be suspended by the browser; any interaction
      // is enough to wake it again.
      const output = voiceOutputRef.current;
      if (output && output.ctx.state !== 'running') output.ctx.resume().catch(() => {});
    };

    const init = async () => {
      // There is no dedicated signaling server. That is the normal case:
      // the API is a serverless HTTP endpoint and cannot answer a Socket.IO
      // handshake, so waiting on one would mean every session sat through a
      // doomed connection before it tried anything that could work. Go
      // straight to the serverless path instead.
      if (!voiceServerUrl) {
        // The room is joined so people can find each other, but the
        // microphone is not touched: that waits for "Start voice chat".
        await joinServerlessRoom();
        return;
      }
      try {
        const mod = await import('socket.io-client');
        const ioClient = mod.io || mod.default || mod;
        socket = ioClient(voiceServerUrl, {
          // Must match the server's Socket.IO mount path. The default
          // ('/socket.io/') is intercepted by the HTTP handler and never
          // reaches the signaling server.
          path: '/socket.io/voice',
          transports: ['websocket', 'polling'],
          reconnection: true,
          reconnectionAttempts: 5,
          reconnectionDelay: 1000,
          reconnectionDelayMax: 3000,
        });
        socketRef.current = socket;

        (socket as any).on('connect', () => {
          if (cancelled) return;
          socketConnected = true;
          if (connectTimeout) clearTimeout(connectTimeout);
          modeRef.current = 'socket';
          setSignalingMode('socket');
          setMicError(null);
          (socket as any).emit('voice:join', { playerId: myPlayerId, roomId });
          // The microphone is only opened when the person asks for it. If
          // they already did, the session starts now.
          if (voiceStartedRef.current) startVoiceSession().catch(() => {});
          // Notify StudyRoom that the local user has joined so it can show them
          window.dispatchEvent(new CustomEvent('voice:peer_joined', { detail: { playerId: myPlayerId } }));
        });

        (socket as any).on('voice:signal', async ({ senderPlayerId, signal }: any) => {
          if (cancelled || modeRef.current !== 'socket') return;
          try {
            let pc = peerConnections.current[senderPlayerId];
            if (!pc) {
              pc = createPeerConnection(senderPlayerId);
              // New remote peer appeared — tell StudyRoom
              window.dispatchEvent(new CustomEvent('voice:peer_joined', { detail: { playerId: senderPlayerId } }));
            }

            if (signal.sdp) {
              await pc.setRemoteDescription(new RTCSessionDescription(signal.sdp));

              const queued = pendingCandidates.current[senderPlayerId] || [];
              for (const cand of queued) {
                try {
                  await pc.addIceCandidate(new RTCIceCandidate(cand));
                } catch (err) {
                  console.warn('ICE drain error:', err);
                }
              }
              pendingCandidates.current[senderPlayerId] = [];

              if (signal.sdp.type === 'offer') {
                const answer = await pc.createAnswer();
                await pc.setLocalDescription(answer);
                (socket as any).emit('voice:signal', {
                  roomId,
                  senderPlayerId: myPlayerId,
                  targetPlayerId: senderPlayerId,
                  signal: { sdp: pc.localDescription },
                });
              }
            } else if (signal.candidate) {
              if (pc.remoteDescription && pc.remoteDescription.type) {
                await pc.addIceCandidate(new RTCIceCandidate(signal.candidate));
              } else {
                pendingCandidates.current[senderPlayerId] = [
                  ...(pendingCandidates.current[senderPlayerId] || []),
                  signal.candidate,
                ];
              }
            }
          } catch (err) {
            console.warn('WebRTC signal processing notice:', err);
          }
        });

        // The server reveals who else is in the room. This is what lets a
        // client call a peer it had no other way of knowing about.
        (socket as any).on('voice:peers', ({ peers }: any) => {
          if (cancelled || !Array.isArray(peers)) return;
          const fresh = peers.filter((p: string) => p && p !== myPlayerId);
          if (!fresh.length) return;
          setDiscoveredPeers(prev => Array.from(new Set([...prev, ...fresh])));
          fresh.forEach((p: string) => {
            window.dispatchEvent(new CustomEvent('voice:peer_joined', { detail: { playerId: p } }));
          });
        });

        (socket as any).on('voice:peer_joined', ({ playerId }: any) => {
          if (cancelled || !playerId || playerId === myPlayerId) return;
          setDiscoveredPeers(prev => (prev.includes(playerId) ? prev : [...prev, playerId]));
          window.dispatchEvent(new CustomEvent('voice:peer_joined', { detail: { playerId } }));
        });

        // Signaling server unreachable → use the free serverless
        // signaling (Trystero) so voice still works.
        (socket as any).on('connect_error', () => {
          if (cancelled || socketConnected) return;
          setMicError(null);
          joinServerlessRoom().catch(() => {});
        });

        // Also guard against silent hangs: if we never connect within 6s,
        // switch to the P2P fallback.
        connectTimeout = setTimeout(() => {
          if (!cancelled && !socketConnected && !trysteroRoomRef.current) {
            joinServerlessRoom().catch(() => {});
          }
        }, 6000);

        // Relay peer mute/deafen state changes to StudyRoom
        (socket as any).on('voice:state_change', ({ playerId, isMuted, isDeafened }: any) => {
          if (cancelled) return;
          window.dispatchEvent(new CustomEvent('voice:peer_state', { detail: { playerId, isMuted, isDeafened } }));
        });

        // Relay peer disconnection to StudyRoom, and forget the peer so a
        // rejoin counts as a fresh call instead of a duplicate offer.
        (socket as any).on('voice:peer_left', ({ playerId }: any) => {
          if (cancelled) return;
          setDiscoveredPeers(prev => prev.filter(p => p !== playerId));
          initiatedRef.current.delete(playerId);
          const pc = peerConnections.current[playerId];
          if (pc) {
            try { pc.close(); } catch {}
            delete peerConnections.current[playerId];
          }
          window.dispatchEvent(new CustomEvent('voice:peer_left', { detail: { playerId } }));
        });
      } catch (e) {
        if (!cancelled) joinServerlessRoom().catch(() => {});
      }
    };

    init();

    window.addEventListener('pointerdown', unlockAudio);
    window.addEventListener('touchstart', unlockAudio);
    window.addEventListener('click', unlockAudio);

    return () => {
      cancelled = true;
      if (connectTimeout) clearTimeout(connectTimeout);
      // Tell StudyRoom this client is leaving
      window.dispatchEvent(new CustomEvent('voice:peer_left', { detail: { playerId: myPlayerId } }));
      cleanupVoice();
      if (socket) {
        try {
          (socket as any).disconnect?.();
        } catch {}
      }
      socketRef.current = null;
      window.removeEventListener('pointerdown', unlockAudio);
      window.removeEventListener('touchstart', unlockAudio);
      window.removeEventListener('click', unlockAudio);
    };
    // startVoiceSession / joinServerlessRoom are stable for the life of the
    // socket — a changing peer list must not reconnect it.
  }, [cleanupVoice, createPeerConnection, isVoiceActive, joinServerlessRoom, myPlayerId, playRemoteAudio, roomId, voiceServerUrl, startVoiceSession]);

  // The room is the only thing that knows who is really connected, so ask
  // it now and then. A call can also drop without an announcement, and a
  // counter that never notices is worse than no counter.
  useEffect(() => {
    if (!isVoiceActive) return;
    refreshVoicePeers();
    const timer = setInterval(refreshVoicePeers, 3000);
    return () => clearInterval(timer);
  }, [isVoiceActive, refreshVoicePeers]);

  // While nobody has connected, the room is rebuilt every half minute. A
  // stale room never recovers on its own; a fresh one keeps trying.
  useEffect(() => {
    if (!isVoiceActive) return;
    if (voicePeerCount > 0) return;
    const timer = setInterval(() => {
      if (voicePeerCount === 0) restartServerlessRoom();
    }, reconnectAfterMs);
    return () => clearInterval(timer);
  }, [isVoiceActive, reconnectAfterMs, restartServerlessRoom, voicePeerCount]);

  // When new peers appear in socket mode, call them. The stream is fetched
  // here rather than read from a ref, because a peer can be discovered
  // before the microphone is ready — and a ref read would then skip the
  // call for good.
  useEffect(() => {
    if (!isVoiceActive || modeRef.current !== 'socket') return;
    // The microphone is only opened once the person has asked for it.
    if (!voiceStartedRef.current) return;
    const targets = effectivePeerIds.filter(id => id && id !== myPlayerId);
    if (!targets.length) return;

    (async () => {
      const stream = await ensureLocalStream();
      if (!stream) return;
      for (const targetId of targets) {
        await callPeer(targetId);
      }
    })().catch(() => {});
  }, [effectivePeerIds.join(','), callPeer, ensureLocalStream, isVoiceActive]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!isVoiceActive) return null;

  // People connected on the voice line, and people in the study room.
  const peerCount = signalingMode === 'p2p' ? voicePeerCount : discoveredPeers.length;
  const inRoomCount = effectivePeerIds.length;
  const pillButton: CSSProperties = {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '0.35rem',
    padding: '0.35rem 0.7rem',
    borderRadius: '9999px',
    border: '1px solid var(--border)',
    background: 'var(--surface-2)',
    color: 'var(--text)',
    fontSize: '0.75rem',
    fontWeight: 600,
    cursor: 'pointer',
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', width: '100%' }}>
      <div style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: '0.5rem',
        flexWrap: 'wrap',
        padding: '0.35rem 0.6rem',
        borderRadius: '9999px',
        border: '1px solid var(--border)',
        background: 'var(--surface-1)',
        width: 'fit-content',
      }}>
        {!voiceStarted ? (
          <button
            onClick={startVoiceNow}
            disabled={voiceBusy}
            title="Ask for the microphone and join the voice room"
            style={{
              ...pillButton,
              background: 'var(--accent)',
              color: 'var(--accent-contrast, #fff)',
              borderColor: 'var(--accent)',
              opacity: voiceBusy ? 0.7 : 1,
            }}
          >
            <span style={{ fontSize: '0.8rem' }}><IconPlay size={14} /></span>
            <span>{voiceBusy ? 'Starting…' : 'Start voice chat'}</span>
          </button>
        ) : (
          <>
            <button
              onClick={toggleMute}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                width: '2rem',
                height: '2rem',
                borderRadius: '9999px',
                border: '1px solid transparent',
                background: isMuted ? 'var(--danger-soft)' : 'var(--surface-2)',
                color: isMuted ? 'var(--danger)' : 'var(--text)',
                cursor: 'pointer',
              }}
              title={isMuted ? 'Unmute Microphone' : 'Mute Microphone'}
            >
              {isMuted ? <span><IconVolumeOff size={15} /></span> : <span><IconMic size={15} /></span>}
            </button>
            <button
              onClick={toggleDeafen}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                width: '2rem',
                height: '2rem',
                borderRadius: '9999px',
                border: '1px solid transparent',
                background: isDeafened ? 'var(--danger-soft)' : 'var(--surface-2)',
                color: isDeafened ? 'var(--danger)' : 'var(--text)',
                cursor: 'pointer',
              }}
              title={isDeafened ? 'Undeafen Audio' : 'Deafen Audio'}
            >
              {isDeafened ? <span><IconMute size={15} /></span> : <span><IconBell size={15} /></span>}
            </button>
            <span
              className="text-xs text-muted"
              title={signalingMode === 'p2p'
                ? 'Connected via free peer-to-peer signaling (no voice server needed)'
                : 'Connected via the voice signaling server'}
              style={{ fontSize: '0.7rem', userSelect: 'none' }}
            >
              {signalingMode === 'p2p' ? 'P2P' : 'Live'}
            </span>
          </>
        )}

        <span
          className="text-xs text-muted"
          title={
            peerCount > 0
              ? 'People connected on the voice line'
              : inRoomCount > 0
                ? 'People are in the study room, but the voice line has not connected yet'
                : 'Nobody else is in the study room yet'
          }
          style={{ fontSize: '0.7rem', userSelect: 'none' }}
        >
          · {peerCount} in voice{inRoomCount > peerCount ? ` (${inRoomCount} in the room)` : ''}
        </span>

        <button
          onClick={runVoiceTest}
          disabled={testing}
          title="Check the microphone, the relays, and the peer-to-peer connection"
          style={{ ...pillButton, opacity: testing ? 0.7 : 1 }}
        >
          <span style={{ fontSize: '0.8rem' }}><IconPlug size={14} /></span>
          <span>{testing ? 'Testing…' : 'Test voice'}</span>
        </button>
      </div>

      {micError && (
        <p className="text-xs" style={{ color: 'var(--warning, var(--danger))', margin: 0 }}>
          {micError}
        </p>
      )}

      {audioBlocked && (
        <p className="text-xs" style={{ color: 'var(--warning, var(--danger))', margin: 0 }}>
          Click anywhere to let the browser play the other person's voice.
        </p>
      )}

      {diagnostics && (
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: '0.25rem',
            padding: '0.6rem 0.75rem',
            borderRadius: 'var(--r, 8px)',
            border: '1px solid var(--border)',
            background: 'var(--surface-2)',
            fontSize: '0.75rem',
          }}
        >
          <span style={{ fontWeight: 700, color: 'var(--text)' }}>
            {diagnostics.ok ? 'Voice chat is ready' : 'Voice chat needs attention'}
          </span>
          {diagnostics.checks.map(check => (
            <span key={check.id} style={{ display: 'flex', alignItems: 'baseline', gap: '0.4rem' }}>
              <span
                aria-hidden="true"
                style={{
                  color: check.ok ? 'var(--success, var(--accent))' : 'var(--danger)',
                  fontWeight: 700,
                }}
              >
                {check.ok ? '✓' : '✕'}
              </span>
              <span style={{ color: 'var(--text)', fontWeight: 600, minWidth: '5.5rem' }}>{check.label}</span>
              <span style={{ color: 'var(--text-2, var(--muted-foreground))' }}>{check.detail}</span>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
