/**
 * Voice chat diagnostics — what the "Test voice" button runs.
 *
 * Voice fails in ways the eye cannot see: a blocked microphone, a relay
 * that stopped answering, a network that forbids peer-to-peer traffic. Each
 * of those looks identical from the outside — "it doesn't work". These
 * checks say which one it is.
 *
 * Every check is standalone and safe to run in the browser: none of them
 * join a room or change the call, they only look.
 */

export interface VoiceCheck {
  id: string;
  label: string;
  ok: boolean;
  detail: string;
}

export interface VoiceDiagnostics {
  checks: VoiceCheck[];
  ok: boolean;
  ranAt: string;
}

/** How loud the microphone is, in rough steps above silence. */
async function measureLevel(stream: MediaStream): Promise<number> {
  const Ctor =
    (globalThis as any).AudioContext || (globalThis as any).webkitAudioContext;
  if (!Ctor) return -1;
  const ctx = new Ctor();
  try {
    const source = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    source.connect(analyser);
    const samples = new Uint8Array(analyser.fftSize);
    let peak = 0;
    for (let i = 0; i < 10; i++) {
      analyser.getByteTimeDomainData(samples);
      for (const value of samples) {
        const distance = Math.abs(value - 128);
        if (distance > peak) peak = distance;
      }
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    return peak;
  } finally {
    try { ctx.close?.(); } catch { /* the context may already be closed */ }
  }
}

/** Can the microphone be opened, and is it picking up sound? */
export async function checkMicrophone(): Promise<VoiceCheck> {
  const mediaDevices = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined;
  if (!mediaDevices || typeof mediaDevices.getUserMedia !== 'function') {
    return {
      id: 'mic',
      label: 'Microphone',
      ok: false,
      detail: 'This browser has no microphone API.',
    };
  }

  let stream: MediaStream;
  try {
    stream = await mediaDevices.getUserMedia({ audio: true });
  } catch (err: any) {
    const name = err?.name || 'Error';
    const detail =
      name === 'NotAllowedError' || name === 'PermissionDeniedError'
        ? 'Blocked — allow the microphone for this app, then test again.'
        : name === 'NotFoundError' || name === 'DevicesNotFoundError'
          ? 'No microphone found on this device.'
          : name === 'NotReadableError'
            ? 'The microphone is in use by another program.'
            : `${name}: ${err?.message || 'the microphone could not be opened'}`;
    return { id: 'mic', label: 'Microphone', ok: false, detail };
  }

  const track = stream.getAudioTracks()[0];
  const name = track?.label || 'Default microphone';
  let detail = name;
  try {
    const level = await measureLevel(stream);
    if (level > 0) detail += ` — picking up sound (level ${level})`;
    else if (level === 0) detail += ' — open, but quiet: say something and test again';
  } catch {
    /* the level is a bonus; the microphone working is the answer */
  }
  stream.getTracks().forEach(track => track.stop());
  return { id: 'mic', label: 'Microphone', ok: true, detail };
}

function probeRelay(url: string, timeoutMs: number): Promise<boolean> {
  return new Promise(resolve => {
    let socket: WebSocket | null = null;
    let settled = false;
    const finish = (reachable: boolean) => {
      if (settled) return;
      settled = true;
      try { socket?.close(); } catch { /* already closed */ }
      resolve(reachable);
    };
    try {
      socket = new WebSocket(url);
    } catch {
      resolve(false);
      return;
    }
    const timer = setTimeout(() => finish(false), timeoutMs);
    socket.onopen = () => { clearTimeout(timer); finish(true); };
    socket.onerror = () => { clearTimeout(timer); finish(false); };
  });
}

/** How many of the relays answer? These carry the meeting between browsers. */
export async function checkRelays(urls: string[], timeoutMs = 12000): Promise<VoiceCheck> {
  if (!urls.length) {
    return { id: 'relays', label: 'Relays', ok: false, detail: 'No relays are configured.' };
  }
  const answers = await Promise.all(urls.map(url => probeRelay(url, timeoutMs)));
  const reachable = answers.filter(Boolean).length;
  return {
    id: 'relays',
    label: 'Relays',
    ok: reachable > 0,
    detail:
      reachable > 0
        ? `${reachable} of ${urls.length} answered — the meeting can be announced`
        : `none of the ${urls.length} relays answered — this device cannot reach the meeting`,
  };
}

/** Can this device talk to another device directly? */
export async function checkWebRtc(iceServers: RTCIceServer[]): Promise<VoiceCheck> {
  if (typeof RTCPeerConnection === 'undefined') {
    return {
      id: 'webrtc',
      label: 'WebRTC',
      ok: false,
      detail: 'This browser has no WebRTC support.',
    };
  }
  let connection: RTCPeerConnection | null = null;
  try {
    connection = new RTCPeerConnection({ iceServers });
    connection.createDataChannel('probe');
    await connection.setLocalDescription(await connection.createOffer());

    const candidates = await new Promise<string[]>(resolve => {
      const found: string[] = [];
      const timer = setTimeout(() => resolve(found), 6000);
      connection!.onicecandidate = event => {
        if (!event.candidate) {
          clearTimeout(timer);
          resolve(found);
          return;
        }
        found.push(event.candidate.candidate);
      };
    });

    // What kind of route was found matters more than how many.
    //   host   - only from the same network
    //   srflx  - from the internet, found through a STUN server
    //   relay  - from anywhere, found through a TURN relay
    const hasHost = candidates.some(c => /typ host/.test(c));
    const hasSrflx = candidates.some(c => /typ srflx/.test(c));
    const hasRelay = candidates.some(c => /typ relay/.test(c));

    let detail: string;
    let ok = true;
    if (hasRelay) {
      detail = 'a relay route is available, so calls connect from any network';
    } else if (hasSrflx) {
      detail = 'a direct route is available, so calls should connect over the internet';
    } else if (hasHost) {
      ok = false;
      detail = 'only a local route was found. This device can be reached from the same network only, so a TURN relay is needed for calls across networks';
    } else {
      ok = false;
      detail = 'no route was found. This network appears to block device-to-device audio';
    }

    return {
      id: 'webrtc',
      label: 'WebRTC',
      ok,
      detail: detail + ' (' + candidates.length + ' route' + (candidates.length === 1 ? '' : 's') + ')',
    };
  } catch (err: any) {
    return {
      id: 'webrtc',
      label: 'WebRTC',
      ok: false,
      detail: err?.message || 'a peer connection could not be started',
    };
  } finally {
    try { connection?.close(); } catch { /* already closed */ }
  }
}

export interface VoiceDiagnosticsInput {
  relayUrls: string[];
  iceServers: RTCIceServer[];
  roomName?: string;
  roomJoined?: boolean;
  /** People connected on the voice line. */
  peerCount?: number;
  /** People in the study room, whether or not the voice line reached them. */
  roomCount?: number;
}

/**
 * Run every check and return the result.
 *
 * The room and peer checks describe the state the app is already in — they
 * are read, not measured.
 */
export async function runVoiceDiagnostics(input: VoiceDiagnosticsInput): Promise<VoiceDiagnostics> {
  const checks: VoiceCheck[] = [];

  checks.push(await checkMicrophone());
  checks.push(await checkRelays(input.relayUrls));
  checks.push(await checkWebRtc(input.iceServers));

  if (input.roomName) {
    checks.push({
      id: 'room',
      label: 'Room',
      ok: Boolean(input.roomJoined),
      detail: input.roomJoined
        ? `joined ${input.roomName} — both devices must show the same room name`
        : `not in ${input.roomName} yet — press Start voice chat`,
    });
  }
  if (typeof input.peerCount === 'number') {
    const roomCount = input.roomCount ?? 0;
    checks.push({
      id: 'peers',
      label: 'Other people',
      ok: input.peerCount > 0,
      detail:
        input.peerCount > 0
          ? roomCount > input.peerCount
            ? `${input.peerCount} connected on the voice line (${roomCount} in the room)`
            : `${input.peerCount} connected on the voice line`
          : roomCount > 0
            ? `${roomCount} in the study room, but the voice line has not connected yet — press Test voice again, or both of you press Start voice chat`
            : 'nobody else is in the study room yet',
    });
  }

  return {
    checks,
    ok: checks.every(check => check.ok),
    ranAt: new Date().toISOString(),
  };
}
