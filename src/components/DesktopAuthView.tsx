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

type State = 'checking' | 'ready' | 'signed-out' | 'error';

export default function DesktopAuthView() {
  const [state,       setState]       = useState<State>('checking');
  const [email,       setEmail]       = useState('');
  const [code,        setCode]        = useState('');
  const [expiresAt,   setExpiresAt]   = useState<string | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [error,       setError]       = useState('');

  // Ask the server for a code. This only works if the browser is signed in.
  useEffect(() => {
    let cancelled = false;

    (async () => {
      try {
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
              <h1 className="auth-title" style={{ textAlign: 'center' }}>Sign-in could not be confirmed</h1>
              <div className="auth-error" style={{ textAlign: 'center' }}>{error}</div>
              <button
                type="button"
                className="btn btn-secondary"
                style={{ width: '100%', marginTop: '1rem' }}
                onClick={() => window.location.reload()}
              >
                Try again
              </button>
            </>
          )}

          {state === 'ready' && (
            <>
              <div style={{ textAlign: 'center', fontSize: '2.5rem', marginBottom: '0.5rem' }}>✅</div>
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
