import { describe, it, expect } from 'vitest';
import { readVoiceFailure } from './voiceErrors';

/** The shape APIError has: a status, a message, and the JSON body. */
function apiError(status: number, message: string, body?: unknown) {
  return Object.assign(new Error(message), { status, body });
}

describe('readVoiceFailure', () => {
  it('treats a 429 as a throttle, not a broken key', () => {
    const failure = readVoiceFailure(apiError(429, 'Rate limit exceeded.'));
    expect(failure.kind).toBe('rate-limit');
    expect(failure.retryAfterMs).toBeGreaterThan(0);
  });

  it('honours the delay the provider asked for', () => {
    const failure = readVoiceFailure(
      apiError(429, 'slow down', { kind: 'rate-limited', retryAfterMs: 27_000 }),
    );
    expect(failure.retryAfterMs).toBe(27_000);
  });

  it('never waits longer than a session can survive', () => {
    const failure = readVoiceFailure(
      apiError(429, 'slow down', { kind: 'rate-limited', retryAfterMs: 600_000 }),
    );
    expect(failure.retryAfterMs).toBeLessThanOrEqual(90_000);
  });

  it('never retries inside the same window', () => {
    // A provider that asks for 200ms would put the next sentence straight
    // back into the limit it just hit.
    const failure = readVoiceFailure(
      apiError(429, 'slow down', { kind: 'rate-limited', retryAfterMs: 200 }),
    );
    expect(failure.retryAfterMs).toBeGreaterThanOrEqual(4_000);
  });

  it('treats a refused key as the student’s to fix', () => {
    for (const err of [
      apiError(400, 'That key cannot listen.', { needsApiKey: true }),
      apiError(401, 'nope'),
      apiError(403, 'nope'),
      apiError(400, 'nope', { kind: 'auth' }),
    ]) {
      const failure = readVoiceFailure(err);
      expect(failure.kind).toBe('auth');
      // Nothing the microphone can do, so it must not sit in a retry loop.
      expect(failure.retryAfterMs).toBe(0);
    }
  });

  it('keeps the server’s wording when there is one', () => {
    const failure = readVoiceFailure(apiError(400, 'Check the key in Settings.', { needsApiKey: true }));
    expect(failure.message).toBe('Check the key in Settings.');
  });

  it('backs off on a transient failure without calling it fatal', () => {
    const failure = readVoiceFailure(apiError(502, 'The voice service could not be reached.'));
    expect(failure.kind).toBe('transient');
    expect(failure.retryAfterMs).toBeGreaterThan(0);
  });

  it('survives being handed something that is not an error at all', () => {
    for (const junk of [undefined, null, 'boom', 42, {}]) {
      const failure = readVoiceFailure(junk);
      expect(failure.kind).toBe('transient');
      expect(failure.message).toBeTruthy();
    }
  });
});
