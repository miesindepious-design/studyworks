/**
 * Voice chat configuration.
 *
 * The important rule is that the API host is not a voice server. It is a
 * serverless HTTP endpoint: it answers a Socket.IO handshake with the web
 * app's own HTML, so the socket client rejects it. Treating that as "no
 * voice server configured" is what keeps a session from waiting on a
 * connection that can never succeed.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

import { resolveVoiceServerUrl, VOICE_RELAY_URLS } from './voice';

describe('Voice configuration', () => {
  beforeEach(() => {
    vi.stubEnv('VITE_VOICE_SIGNALING_URL', '');
    vi.stubEnv('VITE_API_URL', '');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('has no voice server when none is configured', () => {
    expect(resolveVoiceServerUrl()).toBe('');
  });

  it('does not treat the API host as a voice server', () => {
    vi.stubEnv('VITE_API_URL', 'https://studyworks-seven.vercel.app');
    vi.stubEnv('VITE_VOICE_SIGNALING_URL', 'https://studyworks-seven.vercel.app');

    // The API cannot answer a Socket.IO handshake — it answers with the
    // web app's HTML. Pointing voice at it means "no voice server".
    expect(resolveVoiceServerUrl()).toBe('');
  });

  it('does not treat the API host as a voice server with a trailing slash', () => {
    vi.stubEnv('VITE_API_URL', 'https://studyworks-seven.vercel.app/');
    vi.stubEnv('VITE_VOICE_SIGNALING_URL', 'https://studyworks-seven.vercel.app');

    expect(resolveVoiceServerUrl()).toBe('');
  });

  it('uses a dedicated voice server when one is configured', () => {
    vi.stubEnv('VITE_API_URL', 'https://studyworks-seven.vercel.app');
    vi.stubEnv('VITE_VOICE_SIGNALING_URL', 'https://voice.example.com');

    expect(resolveVoiceServerUrl()).toBe('https://voice.example.com');
  });

  it('names the relays voice may use', () => {
    // The desktop app's Content Security Policy has to allow every relay,
    // so the list cannot be empty and every entry has to be a secure socket.
    expect(VOICE_RELAY_URLS.length).toBeGreaterThan(3);
    for (const url of VOICE_RELAY_URLS) {
      expect(url.startsWith('wss://')).toBe(true);
    }
  });
});
