/**
 * DesktopAuthView — the page the browser lands on after a Google sign-in.
 *
 * This is the bridge between the browser and the desktop app. The browser
 * holds the session cookie (it is first-party there); the app cannot read
 * it. So this page mints a one-time code and hands it to the app through
 * the `studyworks://` deep link.
 *
 * The student sees:
 *   - "You're signed in" with the email that was used;
 *   - a button that opens the desktop app, signed in;
 *   - how long the link stays valid.
 */
import { useState, useEffect, useCallback } from 'react';
import { createDesktopCode, getSession, signInWithGoogle } from '../api/auth';
import { desktopAuthDeepLink } from '../lib/desktopAuth';
import { describeGoogleSignInFailure } from '../lib/desktopAuthErrors';

import { IconCheck } from '../components/icons';
type State = 'checking' | 'ready' | 'signed-out' | 'error';

export default function DesktopAuthView() {
  const [state,       setState]       = useState<State>('checking');
  const [email,       setEmail]       = useState('');
  const [code,        setCode]        = useState('');
  const [expiresAt,   setExpiresAt]   = useState<string | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [error,       setError]       = useState('');
  const [failure,     setFailure]     = useState<{ title: string; detail: string; code: string } | null>(null);

  // Ask the server for a code. This only works if the browser is signed in.
  useEffect(() => {
    let cancelled = false;

    (async () => {
      try {
        const params = new URLSearchParams(window.location.search);

        // The desktop app sends the browser here with ?start=google. Start
        // the sign-in from THIS page, not from the Tauri webview: OAuth's
        // state cookie has to be set in the same cookie jar that receives
        // the callback, and this page is in the browser that gets it.
        if (params.get('start') === 'google') {
          await signInWithGoogle(); // navigates away to Google
          return;
        }

        // If Google handed us back an error, the sign-in did NOT happen.
        // Say so and stop: minting a code now would hand the desktop app
        // whichever account the browser happened to be signed into before,
        // which looks like a successful sign-in in the wrong account.
        const signInFailure = describeGoogleSignInFailure(params);
        if (signInFailure) {
          if (!cancelled) {
            setFailure({
              title: signInFailure.title,
              detail: signInFailure.detail,
              code: signInFailure.code,
            });
            setState('error');
          }
          return;
        }

        const session = await getSession();
        if (!session?.user) {
          if (!cancelled) setState('signed-out');
          return;
        }
        const minted = await createDesktopCode();
        if (cancelled) return;
        setEmail(minted.email);
        setCode(minted.code);
        setExpiresAt(minted.expiresAt);
        setState('ready');
      } catch (err: any) {
        if (cancelled) return;
        setError(err?.message || 'Something went wrong while confirming your sign-in.');
        setState('error');
      }
    })();

    return () => { cancelled = true; };
  }, []);

  // Countdown, so the student knows the link is not a dead end.
  useEffect(() => {
    if (!expiresAt) return;
    const tick = () => {
      const left = Math.max(
        0,
        Math.round((new Date(expiresAt).getTime() - Date.now()) / 1000),
      );
      setSecondsLeft(left);
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [expiresAt]);

  const openApp = useCallback(() => {
    if (!code) return;
    window.location.href = desktopAuthDeepLink(code);
  }, [code]);

  const minutes = Math.floor(secondsLeft / 60);
  const seconds = secondsLeft % 60;

  return (
    <div className="auth-shell">
      <main className="auth-main" style={{ alignItems: 'center', justifyContent: 'center' }}>
        <div className="auth-form-col" style={{ maxWidth: 460, width: '100%' }}>
          <div className="auth-brand-top" style={{ justifyContent: 'center', marginBottom: '1.5rem' }}>
            <img src="/logo.svg" alt="" className="auth-brand-mark" />
            <span className="auth-brand-name">StudyWorks</span>
          </div>

          {state === 'checking' && (
            <div className="auth-error" style={{ textAlign: 'center' }}>
              Checking your sign-in…
            </div>
          )}

          {state === 'signed-out' && (
            <>
              <h1 className="auth-title" style={{ textAlign: 'center' }}>
                You are not signed in yet
              </h1>
              <p className="auth-sub" style={{ textAlign: 'center', marginBottom: '1.5rem' }}>
                Sign in with the same Google account you want to use on the desktop app.
                When you are done, this page will confirm it and open the app for you.
              </p>
              <button
                type="button"
                className="btn btn-primary"
                style={{ width: '100%' }}
                onClick={() => { signInWithGoogle().catch(err => setError(err?.message || 'Sign-in failed.')); }}
              >
                Continue with Google
              </button>
              {error && <div className="auth-error" style={{ marginTop: '1rem' }}>{error}</div>}
            </>
          )}

          {state === 'error' && (
            <>
              <h1 className="auth-title" style={{ textAlign: 'center' }}>
                {failure ? failure.title : 'Sign-in could not be confirmed'}
              </h1>
              <div className="auth-error" style={{ textAlign: 'center' }}>
                {failure ? failure.detail : error}
              </div>
              {failure && (
                <p className="text-xs text-muted" style={{ textAlign: 'center', marginTop: '0.5rem' }}>
                  Error code: {failure.code}
                </p>
              )}
              <button
                type="button"
                className="btn btn-primary"
                style={{ width: '100%', marginTop: '1rem' }}
                onClick={() => {
                  // Start a fresh sign-in — the old URL still carries the
                  // failure, so it has to be replaced, not reloaded.
                  window.location.href = window.location.origin + window.location.pathname;
                }}
              >
                Sign in again
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                style={{ width: '100%', marginTop: '0.5rem' }}
                onClick={() => { signInWithGoogle().catch(err => setError(err?.message || 'Sign-in failed.')); }}
              >
                Continue with Google
              </button>
            </>
          )}

          {state === 'ready' && (
            <>
              <div style={{ textAlign: 'center', fontSize: '2.5rem', marginBottom: '0.5rem' }}><IconCheck size={30} /></div>
              <h1 className="auth-title" style={{ textAlign: 'center' }}>
                You are signed in
              </h1>
              <p className="auth-sub" style={{ textAlign: 'center', marginBottom: '1.5rem' }}>
                Signed in as <strong>{email}</strong>. Open the desktop app and it will be
                signed in for you — no password needed.
              </p>

              <button
                type="button"
                className="btn btn-primary"
                style={{ width: '100%', marginBottom: '0.75rem' }}
                onClick={openApp}
              >
                Open StudyWorks
              </button>

              <p className="text-xs text-muted" style={{ textAlign: 'center' }}>
                This link works for {minutes}:{String(seconds).padStart(2, '0')} and can only
                be used once.
              </p>
              <p className="text-xs text-muted" style={{ textAlign: 'center', marginTop: '0.75rem' }}>
                Nothing happened? The desktop app may not be installed on this computer yet.
              </p>
            </>
          )}
        </div>
      </main>
    </div>
  );
}
