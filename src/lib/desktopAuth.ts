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

/** The small part of Tauri's runtime bridge used by the auth handoff. */
declare global {
  interface Window {
    __TAURI__: {
      core: {
        invoke: <T = unknown>(command: string, args?: Record<string, unknown>) => Promise<T>;
      };
      event: {
        listen: (name: string, handler: (event: any) => void) => () => void;
      };
    };
  }
}

/**
 * True when running inside the Tauri desktop shell.
 *
 * This has to be checked when it is used, not once when the module is
 * loaded: Tauri injects `window.__TAURI__` into the page *after* the app's
 * scripts start, so a module-level check runs too early and is forever
 * false — which silently disables the whole desktop handoff.
 */
export function isTauri(): boolean {
  return typeof window !== 'undefined' && '__TAURI__' in window;
}

/**
 * Wait for the desktop shell's global to appear.
 *
 * On Windows the shell injects `window.__TAURI__` after the page's scripts
 * have started (tauri-apps/tauri#12990, #12348), so anything that checks
 * for it during startup sees "not in the desktop app" and gives up. Waiting
 * a moment is the difference between a working handoff and one that never
 * happens.
 */
export function whenTauriReady(timeoutMs = 10_000): Promise<boolean> {
  return new Promise((resolve) => {
    if (isTauri()) { resolve(true); return; }
    const started = Date.now();
    const timer = setInterval(() => {
      if (isTauri()) {
        clearInterval(timer);
        resolve(true);
      } else if (Date.now() - started > timeoutMs) {
        clearInterval(timer);
        resolve(false);
      }
    }, 50);
  });
}

/** The deep link the confirmation page opens to hand the code over. */
export function desktopAuthDeepLink(code: string): string {
  return `studyworks://auth/callback?code=${encodeURIComponent(code)}`;
}

/** Send a line to the app's own log — used to trace the handoff. */
export function logToRust(message: string): void {
  if (!isTauri()) return;
  try {
    void window.__TAURI__.core.invoke('log_frontend', { msg: message });
  } catch {
    /* the log channel is a convenience, never a requirement */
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
  if (!isTauri()) return null;
  try {
    const code = await window.__TAURI__.core.invoke('take_desktop_auth_code');
    logToRust(`take_pending_desktop_code -> ${String(code)}`);
    return typeof code === 'string' && code ? code : null;
  } catch (err) {
    logToRust(`take_pending_desktop_code failed: ${String(err)}`);
    console.error('[desktop-auth] could not read the pending code:', err);
    return null;
  }
}

/**
 * Start the desktop sign-in handoff.
 *
 * Waits for the desktop shell to be there, listens for a code handed over by
 * the deep link, and picks up one that arrived while the app was starting.
 * Returns a function that stops listening.
 */
export async function startDesktopAuth(
  onCode: (code: string) => void,
): Promise<() => void> {
  const ready = await whenTauriReady();
  if (!ready) return () => {};

  let unlisten: (() => void) | null = null;
  try {
    unlisten = window.__TAURI__.event.listen('desktop-auth-code', (event: any) => {
      const payload = event?.payload;
      const code = typeof payload === 'string' ? payload : payload?.code;
      if (typeof code === 'string' && code) onCode(code);
    });
  } catch (err) {
    logToRust(`could not listen for the deep link: ${String(err)}`);
  }

  const pending = await takePendingDesktopCode();
  if (pending) onCode(pending);

  return () => { try { unlisten?.(); } catch { /* already gone */ } };
}

/**
 * Redeem a code and keep the session token for the app. After this the app
 * is signed in; every API call carries the token as a bearer credential.
 */
export async function completeDesktopSignIn(code: string): Promise<AuthUser> {
  try {
    const result = await redeemDesktopCode(code);
    setDesktopToken(result.token);
    logToRust(`redeemed the code, signed in as ${result.user.email}`);
    return result.user;
  } catch (err: any) {
    logToRust(`redeem failed: ${err?.message || String(err)}`);
    throw err;
  }
}
