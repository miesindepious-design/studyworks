/**
 * desktopAuth.ts — handing a Google sign-in from the browser to the app.
 *
 * The browser's session cookie cannot reach the Tauri app: it belongs to the
 * API domain, the app runs on `tauri://localhost`, and third-party cookies
 * are not dependable. So the sign-in travels back as a one-time code:
 *
 *   1. the app opens Google's sign-in in the system browser;
 *   2. the browser lands on /desktop-auth, where the cookie is first-party,
 *      and that page mints a code;
 *   3. the page opens `studyworks://auth/callback?code=...`, which the
 *      operating system hands to the app;
 *   4. the app redeems the code for a session token and keeps it.
 */
import { redeemDesktopCode } from '../api/auth';
import type { AuthUser } from '../api/auth';
import { setDesktopToken } from './desktopSession';

/** True when running inside the Tauri desktop shell. */
export const isTauri = typeof window !== 'undefined' && '__TAURI__' in window;

/** The deep link the confirmation page opens to hand the code over. */
export function desktopAuthDeepLink(code: string): string {
  return `studyworks://auth/callback?code=${encodeURIComponent(code)}`;
}

/**
 * Listen for a code handed over by the deep link. The Rust side emits
 * `desktop-auth-code` for both the cold start (the app was closed) and the
 * warm case (the app is already open).
 */
export function listenForDesktopCode(onCode: (code: string) => void): () => void {
  if (!isTauri) return () => {};
  try {
    const unlisten = window.__TAURI__.event.listen('desktop-auth-code', (event: any) => {
      const payload = event?.payload;
      const code = typeof payload === 'string' ? payload : payload?.code;
      if (typeof code === 'string' && code) onCode(code);
    });
    return () => { try { unlisten(); } catch { /* already gone */ } };
  } catch {
    return () => {};
  }
}

/**
 * Collect a code that arrived while the app was starting.
 *
 * When the desktop app is opened by the deep link itself, the code is there
 * before the webview exists, so the event that announces it would be lost.
 * Rust keeps it until the frontend asks for it.
 */
export async function takePendingDesktopCode(): Promise<string | null> {
  if (!isTauri) return null;
  try {
    const code = await window.__TAURI__.core.invoke('take_desktop_auth_code');
    return typeof code === 'string' && code ? code : null;
  } catch {
    return null;
  }
}

/**
 * Redeem a code and keep the session token for the app. After this the app
 * is signed in; every API call carries the token as a bearer credential.
 */
export async function completeDesktopSignIn(code: string): Promise<AuthUser> {
  const result = await redeemDesktopCode(code);
  setDesktopToken(result.token);
  return result.user;
}
