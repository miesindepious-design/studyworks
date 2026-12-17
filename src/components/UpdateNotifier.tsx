/**
 * UpdateNotifier — checks for a new version on startup (desktop app only)
 * and offers it in a small corner card.
 *
 * The Tauri `invoke('check_for_updates')` call is only available inside the
 * desktop build — in the browser `window.__TAURI__` is undefined so the
 * component returns null silently.
 *
 * The card docks to the bottom-right corner so it never covers the work in
 * the middle of the screen. "Later" remembers the version, so the same
 * release does not ask again on every launch; the next release will.
 */
import { useEffect, useState } from 'react';

import { IconCheck, IconClose, IconDownload, IconRocket } from '../components/icons';

type State =
  | { phase: 'idle' }
  | { phase: 'checking' }
  | { phase: 'up_to_date' }
  | { phase: 'available'; version: string; notes: string }
  | { phase: 'installing' }
  | { phase: 'done' }
  | { phase: 'error'; message: string };

const DISMISS_KEY = 'studyworks:updateDismissedVersion';

function readDismissedVersion(): string | null {
  try { return localStorage.getItem(DISMISS_KEY); } catch { return null; }
}

function rememberDismissedVersion(version: string) {
  try { localStorage.setItem(DISMISS_KEY, version); } catch { /* private mode */ }
}

export default function UpdateNotifier() {
  const [state, setState] = useState<State>({ phase: 'idle' });
  const [dismissed, setDismissed] = useState(false);
  const [installError, setInstallError] = useState<string | null>(null);

  useEffect(() => {
    // Only run inside the Tauri desktop shell
    if (!('__TAURI__' in window)) return;

    const run = async () => {
      setState({ phase: 'checking' });
      try {
        // @ts-ignore — Tauri invoke is injected at runtime
        const raw: string = await window.__TAURI__.core.invoke('check_for_updates');
        const result = JSON.parse(raw) as { status: string; version?: string; notes?: string };

        if (result.status === 'available') {
          const version = result.version ?? '';
          // Already said "Later" to this exact version — stay out of the way.
          if (version && readDismissedVersion() === version) {
            setState({ phase: 'up_to_date' });
            return;
          }
          setState({ phase: 'available', version, notes: result.notes ?? '' });
        } else {
          setState({ phase: 'up_to_date' });
        }
      } catch (err: any) {
        // Network offline or server unreachable — fail silently
        setState({ phase: 'error', message: err?.message ?? 'Update check failed' });
      }
    };

    // Check 3 seconds after launch so it doesn't block the initial render
    const t = setTimeout(run, 3000);
    return () => clearTimeout(t);
  }, []);

  const dismiss = (version?: string) => {
    if (version) rememberDismissedVersion(version);
    setDismissed(true);
  };

  if (dismissed) return null;
  if (state.phase !== 'available' && state.phase !== 'installing' && state.phase !== 'done') return null;

  if (state.phase === 'done') {
    return (
      <aside className="update-card is-done" role="status" aria-live="polite">
        <div className="update-card-head">
          <span className="update-card-icon" aria-hidden="true"><IconCheck size={16} /></span>
          <div className="update-card-titles">
            <span className="update-card-eyebrow">Up to date</span>
            <span className="update-card-title">Update installed</span>
          </div>
          <button
            type="button"
            className="update-card-close"
            onClick={() => dismiss()}
            aria-label="Dismiss update notification"
            title="Dismiss"
          ><IconClose size={14} /></button>
        </div>
        <p className="update-card-notes">Restart StudyWorks to use the new version.</p>
      </aside>
    );
  }

  if (state.phase === 'installing') {
    return (
      <aside className="update-card is-installing" role="status" aria-live="polite">
        <div className="update-card-head">
          <span className="update-card-icon" aria-hidden="true"><IconDownload size={16} /></span>
          <div className="update-card-titles">
            <span className="update-card-eyebrow">Updating</span>
            <span className="update-card-title">Installing update…</span>
          </div>
        </div>
        <div className="update-progress" role="progressbar" aria-label="Installing update"><span /></div>
        <p className="update-card-notes">This only takes a moment — keep working, we will tell you when to restart.</p>
      </aside>
    );
  }

  // phase === 'available'
  const { version, notes } = state as { phase: 'available'; version: string; notes: string };
  return (
    <aside className="update-card" role="status" aria-live="polite">
      <div className="update-card-head">
        <span className="update-card-icon" aria-hidden="true"><IconRocket size={16} /></span>
        <div className="update-card-titles">
          <span className="update-card-eyebrow">Software update</span>
          <span className="update-card-title">StudyWorks {version} is available</span>
        </div>
        <button
          type="button"
          className="update-card-close"
          onClick={() => dismiss(version)}
          aria-label="Dismiss update notification"
          title="Later"
        ><IconClose size={14} /></button>
      </div>

      {notes && <p className="update-card-notes" title={notes}>{notes}</p>}
      {installError && <p className="update-card-error" role="alert">{installError}</p>}

      <div className="update-card-actions">
        <button type="button" className="update-card-later" onClick={() => dismiss(version)}>
          Later
        </button>
        <button
          type="button"
          className="update-card-install"
          onClick={async () => {
            setInstallError(null);
            setState({ phase: 'installing' });
            try {
              // The startup command only checks. This separate command is the
              // only path that downloads and installs, and it runs on consent.
              // @ts-ignore
              const raw: string = await window.__TAURI__.core.invoke('install_update');
              const result = JSON.parse(raw) as { status: string };
              if (result.status === 'installed') setState({ phase: 'done' });
              else setDismissed(true); // another instance already installed it
            } catch (err: any) {
              setState({ phase: 'available', version, notes });
              setInstallError(err?.message || String(err) || 'Install failed');
            }
          }}
        >
          <IconDownload size={14} /> Install now
        </button>
      </div>
    </aside>
  );
}
