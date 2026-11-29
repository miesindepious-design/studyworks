/**
 * Auth API — wraps Better Auth client calls.
 * Better Auth exposes its own client SDK but we use raw fetch
 * to keep it simple and framework-agnostic.
 */

import { apiFetch, apiPost } from './client';
import { setDesktopToken } from '../lib/desktopSession';

export interface AuthUser {
  id:            string;
  email:         string;
  name:          string | null;
  emailVerified: boolean;
  tier:          'FREE' | 'PRO';
  image?:        string | null;
  createdAt:     string;
  /** 7-day trial window (server starts it on first login). */
  trialStartsAt?: string | null;
  trialEndsAt?:   string | null;
  /** Student profile captured at signup — drives the AI tutor. */
  schoolStage?:    'primary' | 'secondary' | 'university' | null;
  schoolClass?:    string | null;
  universityYear?: string | null;
  department?:     string | null;
  educationLevel?: string | null;
}

export interface AuthSession {
  user:    AuthUser;
  session: { id: string; expiresAt: string };
}

// ── Sign up ───────────────────────────────────────────────────────────────────
export async function signUp(email: string, password: string, name: string): Promise<AuthSession> {
  return apiFetch<AuthSession>('/auth/sign-up/email', {
    method: 'POST',
    body: JSON.stringify({ email, password, name }),
  });
}

// ── Sign in ───────────────────────────────────────────────────────────────────
export async function signIn(email: string, password: string): Promise<AuthSession> {
  return apiFetch<AuthSession>('/auth/sign-in/email', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
}

// ── Sign in with Google ───────────────────────────────────────────────────────
// Browser build: normal Better Auth social flow — redirect in-page.
// Desktop build: open the Google auth URL in the system browser so Google
// gets a real https:// redirect URI (tauri://localhost is rejected by Google).
// The browser lands on /desktop-auth, where the session cookie is first-party
// and a one-time code can be handed to the app (see DesktopAuthView).
export async function signInWithGoogle(): Promise<void> {
  const isTauri = typeof window !== 'undefined' && '__TAURI__' in window;

  // The callbackURL the server redirects to after Google confirms the user.
  // The desktop app sends the browser to the confirmation page, which is
  // already signed in and can pass the sign-in on to the app.
  const API_BASE = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, '') ?? '';
  const callbackURL = isTauri
    ? API_BASE + '/desktop-auth'
    : window.location.origin + window.location.pathname;
  const errorCallbackURL = isTauri
    ? API_BASE + '/desktop-auth?authError=google'
    : `${window.location.origin}${window.location.pathname}?authError=google`;

  if (isTauri) {
    // Start the sign-in IN THE SYSTEM BROWSER, on the API's own domain.
    //
    // It has to be started there, not here in the Tauri webview: OAuth
    // protects the callback with a "state" cookie, and the callback is
    // processed by whichever browser Google sends the student to. The Tauri
    // webview and the system browser have separate cookie jars, so starting
    // the sign-in here leaves the callback with no state cookie to match —
    // Better Auth answers "state_mismatch" and the sign-in cannot complete.
    //
    // The confirmation page starts the sign-in itself when it sees
    // ?start=google, so the state cookie and the callback share one jar.
    // @ts-ignore — Tauri's invoke is injected at runtime
    await window.__TAURI__.core.invoke('open_in_browser', {
      url: API_BASE + '/desktop-auth?start=google',
    });
    // Fire an event so AuthPage can show "Return to the app after signing in"
    window.dispatchEvent(new CustomEvent('sw:desktop-auth-opened'));
    return;
  }

  const { url } = await apiFetch<{ url: string; redirect: boolean }>('/auth/sign-in/social', {
    method: 'POST',
    body: JSON.stringify({ provider: 'google', callbackURL, errorCallbackURL }),
  });

  window.location.href = url;
}

// ── Desktop sign-in handoff ───────────────────────────────────────────────────
// The confirmation page mints a one-time code; the desktop app redeems it for
// a session token.

export interface DesktopAuthCode {
  code:      string;
  email:     string;
  name:      string | null;
  expiresAt: string;
}

/** Ask the server for a one-time code. Needs a signed-in session (cookie). */
export async function createDesktopCode(): Promise<DesktopAuthCode> {
  return apiPost<DesktopAuthCode>('/api/desktop-auth/code');
}

export interface DesktopAuthResult {
  token:     string;
  expiresAt: string;
  user: AuthUser;
}

/** Exchange a one-time code for a session token. */
export async function redeemDesktopCode(code: string): Promise<DesktopAuthResult> {
  return apiPost<DesktopAuthResult>('/api/desktop-auth/redeem', { code });
}

// ── Sign out ──────────────────────────────────────────────────────────────────
export async function signOut(): Promise<void> {
  // Better Auth's /auth/sign-out requires a JSON body; an empty body yields
  // 415 Unsupported Media Type, which would make the call throw and leave the
  // session stranded on the client. Send a minimal JSON body so it succeeds.
  await apiFetch('/auth/sign-out', {
    method: 'POST',
    body: JSON.stringify({}),
  });
  // The desktop app holds its own session token — it goes with the session.
  setDesktopToken(null);
}

// ── Get current session ───────────────────────────────────────────────────────
export async function getSession(): Promise<AuthSession | null> {
  try {
    return await apiFetch<AuthSession>('/auth/get-session');
  } catch {
    return null;
  }
}

// ── Forgot password ───────────────────────────────────────────────────────────
export async function forgotPassword(email: string): Promise<void> {
  // In the desktop app window.location.origin is tauri://localhost — not a
  // URL any browser can open from an email link.  Use the Vercel URL instead.
  const isTauri = typeof window !== 'undefined' && '__TAURI__' in window;
  const API_BASE = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, '') ?? '';
  const origin = isTauri ? API_BASE : window.location.origin;
  await apiFetch('/auth/forget-password', {
    method: 'POST',
    body: JSON.stringify({ email, redirectTo: `${origin}/reset-password` }),
  });
}

// ── Reset password ────────────────────────────────────────────────────────────
export async function resetPassword(token: string, newPassword: string): Promise<void> {
  await apiFetch('/auth/reset-password', {
    method: 'POST',
    body: JSON.stringify({ token, newPassword }),
  });
}

// ── Update profile ────────────────────────────────────────────────────────────
// Better Auth's update-user route accepts `name` and `image` (a URL or data
// URL — we send a small resized data URL from the client).
export async function updateProfile(
  name: string,
  image?: string | null,
): Promise<AuthUser> {
  const body: Record<string, unknown> = { name };
  if (image !== undefined) body.image = image; // null clears the picture
  return apiFetch<AuthUser>('/auth/update-user', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}
