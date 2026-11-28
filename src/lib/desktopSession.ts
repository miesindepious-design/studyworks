/**
 * The desktop app's session token.
 *
 * The browser's session cookie cannot reach the Tauri app — it belongs to
 * the API domain, the app runs on `tauri://localhost`, and third-party
 * cookies are not dependable. So after a Google sign-in in the system
 * browser, the confirmation page hands the app a one-time code, the app
 * redeems it for a session token, and sends that token as
 * `Authorization: Bearer <token>` from then on.
 *
 * The token lives in the Tauri webview's localStorage, which is a different
 * origin from the web app — the browser build never sees it.
 */

const TOKEN_KEY = 'studyworks:desktopToken';

/** The session token, or null when the app has none (the web build). */
export function getDesktopToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

/** Store the token, or clear it on sign-out. */
export function setDesktopToken(token: string | null): void {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* private mode, storage disabled — the app simply stays signed out */
  }
}
