/**
 * voiceErrors.ts — what a failed transcription means for the microphone.
 *
 * Tutor mode transcribes every sentence, so on a free-tier key it meets the
 * provider's per-minute limit long before anything else in the app does. The
 * server used to report that throttle as a 502, which made it
 * indistinguishable from a dead key — and the microphone counted both
 * toward the same three-strike limit and switched itself off mid-sentence.
 *
 * The distinction this module draws is the one that matters to the student:
 *
 *   rate-limit  the key is fine, it is simply being asked too often. Wait
 *               for the time the provider asked for and carry on. This must
 *               never be fatal, or a busy minute ends the study session.
 *   auth        the key is wrong, missing, or cannot listen. Nothing the
 *               microphone does will fix that, so it stops and says so.
 *   transient   the network or the provider. Worth one more try, then it
 *               becomes fatal.
 *
 * The error is read structurally rather than with `instanceof APIError`,
 * because importing the API client here would pull in the desktop session
 * token — and this module has to stay runnable in a plain test.
 */

export type VoiceFailureKind = 'rate-limit' | 'auth' | 'transient';

export interface VoiceFailure {
  kind: VoiceFailureKind;
  /** How long to stay quiet before trying again. 0 for an auth failure. */
  retryAfterMs: number;
  /** What to tell the student, in words they can act on. */
  message: string;
}

/** What to assume when the provider does not say. */
const DEFAULT_COOLDOWN_MS = 20_000;

/**
 * Bounds on the wait. Below a few seconds the retry lands inside the same
 * per-minute window and is refused again; above a minute and a half the
 * session is over before the microphone comes back.
 */
const MIN_COOLDOWN_MS = 4_000;
const MAX_COOLDOWN_MS = 90_000;

const RATE_LIMIT_MESSAGE =
  'Google is rate-limiting the key — Mia will pick up again in a moment.';

const GENERIC_MESSAGE = 'The microphone cannot reach the voice service.';

function clampCooldown(value: unknown): number {
  const ms = typeof value === 'number' && Number.isFinite(value) ? value : DEFAULT_COOLDOWN_MS;
  return Math.min(MAX_COOLDOWN_MS, Math.max(MIN_COOLDOWN_MS, Math.round(ms)));
}

/**
 * Read a failed transcription into something the microphone can act on.
 *
 * Accepts anything: an APIError, a plain Error, or a thrown string. The
 * server sends `kind` and `retryAfterMs` in the body when it knows, and the
 * HTTP status when it does not, so both are checked.
 */
export function readVoiceFailure(err: unknown): VoiceFailure {
  const error = (err ?? {}) as { status?: unknown; body?: unknown; message?: unknown };
  const body = (error.body ?? {}) as Record<string, unknown>;

  const status = typeof error.status === 'number' ? error.status : 0;
  const bodyKind = typeof body.kind === 'string' ? body.kind : '';
  const message =
    typeof error.message === 'string' && error.message.trim()
      ? error.message.trim()
      : GENERIC_MESSAGE;

  if (status === 429 || bodyKind === 'rate-limited') {
    return {
      kind: 'rate-limit',
      retryAfterMs: clampCooldown(body.retryAfterMs),
      message: RATE_LIMIT_MESSAGE,
    };
  }

  // `needsApiKey` is the server's own flag for "the student has to do
  // something in Settings", which is exactly the auth case.
  if (status === 401 || status === 403 || bodyKind === 'auth' || body.needsApiKey === true) {
    return { kind: 'auth', retryAfterMs: 0, message };
  }

  return { kind: 'transient', retryAfterMs: clampCooldown(DEFAULT_COOLDOWN_MS), message };
}
