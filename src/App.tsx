import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import './App.css';
import './compat.css';
import './design.css';
import { productProfile } from './config/product';
import { TIER_LABEL, normalizeTier, tierAtLeast } from './config/plans';
import { resolveVoiceServerUrl } from './config/voice';
import AppShell from './components/AppShell';
import Dashboard from './components/Dashboard';
import NotesView from './components/NotesView';
import ContactsView from './components/ContactsView';
import FlashcardsView from './components/FlashcardsView';
import PricingView from './components/PricingView';
import Toast from './components/Toast';
import StudyTimer from './components/StudyTimer';
import Onboarding from './components/Onboarding';
import MiaVoiceButton from './components/MiaVoiceButton';
import TutorChat from './components/TutorChat';
import { isAppCommand } from './utils/appCommands';
import { planVoiceTurn } from './utils/voiceRouting';
import { stripWake } from './utils/wakePhrases';
import { personalGreeting, speakText, stopSpeaking } from './utils/speak';
import { installAudioUnlock } from './audio/tts';
import { markWelcomeTourSeen, takeWelcomeTourRequest } from './lib/welcomeTour';
import ShortcutsModal from './components/ShortcutsModal';
import LoadingScreen from './components/LoadingScreen';
import OpeningSequence from './components/OpeningSequence';
import SettingsView from './components/SettingsView';
import StudyRoom from './components/StudyRoom';
import TutorView from './components/TutorView';
import MultiplayerQuiz from './components/MultiplayerQuiz';
import LobbyView from './components/LobbyView';
import AuthPage from './components/AuthPage';
import ProfileSetup from './components/ProfileSetup';
import DesktopAuthView from './components/DesktopAuthView';
import { startDesktopAuth, completeDesktopSignIn } from './lib/desktopAuth';
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts';
import { useShortcutOverrides } from './hooks/useShortcuts';
import { SHORTCUT_BY_ID, isShortcutCaptureActive, matchesCombo, resolveCombo } from './config/shortcuts';
import { useUndoRedo } from './hooks/useUndoRedo';
import { useDB } from './hooks/useDB';
import { useSession } from './hooks/useSession';
import { useNotifications } from './hooks/useNotifications';
import { useReminderScheduler } from './hooks/useReminderScheduler';
import { useAI } from './hooks/useAI';
import { signOut } from './api/auth';
import CommandPalette, { type Command } from './components/CommandPalette';
import Copilot from './components/Copilot';
import type { CopilotActionId } from './config/copilot';
import { pullSync, pushSync } from './api/sync';
import { syncStreak } from './db/streaks';
import { mergeByLWW, mergeTier } from './utils/merge';
import { buildExportPayload, downloadJSON } from './utils/dataExport';
import { getAccent, accentCssVars, accentGlow } from './config/accents';
import Achievements from './components/Achievements';
import AdminDashboard from './components/AdminDashboard';
import { NAV_ITEMS, PAGE_TITLES, type View } from './config/nav';
import { fetchStudentProfile, type StudentProfileResponse } from './api/ai';
import { describeProfile, describeTeachingLevel, type StudentProfileAnswers } from './config/studentProfile';
import { IconBell, IconCloud, IconComponent, IconDownload, IconKeyboard, IconLogout, IconMonitor, IconMoon, IconNotes, IconSpinner, IconSun, IconTarget, IconUpload } from './components/icons';
import { ProgressionProvider } from './game/ProgressionContext';
import LevelBadge from './components/LevelBadge';
import LeaderboardView from './components/LeaderboardView';
import GradesView from './components/GradesView';
import CitationsView from './components/CitationsView';
import StudyPlanView from './components/StudyPlanView';
import NoteRecallView from './components/NoteRecallView';
import type { PlanItem } from './utils/reviewPlan';
import DuelView from './components/DuelView';
import CollabView from './components/CollabView';
import { getRoomFile, type RoomFileInfo } from './api/roomFiles';
import { createGameRoom } from './api/game';
import { createDuel } from './api/progression';
import type { PendingTutorDocument } from './types';
import UpdateNotifier from './components/UpdateNotifier';

type Theme = 'light' | 'dark' | 'system';

const THEME_CYCLE: Theme[]               = ['system', 'light', 'dark'];
const THEME_ICON:  Record<Theme, IconComponent> = { system: IconMonitor, light: IconSun, dark: IconMoon };
const THEME_LABEL: Record<Theme, string> = { system: 'System', light: 'Light', dark: 'Dark' };

/**
 * What she says when a handed-over answer appears on screen.
 *
 * Short on purpose. The answer is written on the page; reading it out is the
 * exact thing this line exists to avoid.
 */
const HANDOFF_LINE = "This is the answer I got — it's on the screen.";

function getSystemScheme(): 'light' | 'dark' {
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}
function resolveTheme(t: Theme): 'light' | 'dark' {
  return t === 'system' ? getSystemScheme() : t;
}

interface ToastMessage { id: number; message: string; type: 'success' | 'error' | 'info'; }

// ── Notification permission banner ────────────────────────────────────────────
function NotifBanner({ onEnable }: { onEnable: () => void }) {
  const [dismissed, setDismissed] = useState(() => !!sessionStorage.getItem('notif-banner-dismissed'));
  if (dismissed) return null;
  return (
    <div className="animate-in" style={{
      display: 'flex', alignItems: 'center', gap: '0.875rem', flexWrap: 'wrap',
      padding: '0.875rem 1.125rem', marginBottom: '1.5rem',
      background: 'linear-gradient(135deg, var(--accent), var(--accent-2))',
      border: '1px solid var(--border)', borderRadius: 'var(--radius-lg)',
    }}>
      <span style={{ fontSize: '1.5rem', flexShrink: 0 }}><IconBell size={15} /></span>
      <div style={{ flex: 1 }}>
        <p style={{ fontWeight: 700, fontSize: '0.9rem' }}>Enable reminders</p>
        <p className="text-xs text-muted">Get notified when notes and contacts are due for review, even when the tab is closed.</p>
      </div>
      <div style={{ display: 'flex', gap: '0.5rem', flexShrink: 0 }}>
        <button className="btn btn-primary btn-sm" onClick={onEnable}>Enable</button>
        <button
          className="btn btn-ghost btn-sm"
          onClick={() => { sessionStorage.setItem('notif-banner-dismissed', '1'); setDismissed(true); }}
        >
          Not now
        </button>
      </div>
    </div>
  );
}

/**
 * The browser lands on /desktop-auth after a Google sign-in started from the
 * desktop app. That page confirms the sign-in and hands it to the app, so it
 * renders on its own instead of inside the app shell.
 */
const isDesktopAuthPage =
  typeof window !== 'undefined' &&
  window.location.pathname.replace(/\/+$/, '') === '/desktop-auth';

// A reset email lands here with a single-use token. Undefined means this is
// not a reset link; null means the link is missing its token.
const passwordResetToken =
  typeof window !== 'undefined' &&
  window.location.pathname.replace(/\/+$/, '') === '/reset-password'
    ? new URLSearchParams(window.location.search).get('token')
    : undefined;

export default function App() {
  // ── Session ───────────────────────────────────────────────────────────────
  const session = useSession();

  /** Why the desktop sign-in handoff failed (if it did). */
  const [desktopAuthError, setDesktopAuthError] = useState<string | null>(null);

  /** Finishes a desktop sign-in once the code has been handed over. */
  const finishDesktopAuth = useRef<(code: string) => void>(() => {});

  // Her voice is rendered through Web Audio, and a page cannot start audio
  // until it has been interacted with — a microphone event does not count.
  // Opening the context on the first click or keypress means it is already
  // running by the time she has something to say.
  useEffect(() => installAudioUnlock(), []);

  useEffect(() => {
    finishDesktopAuth.current = async (code: string) => {
      try {
        const user = await completeDesktopSignIn(code);
        session.setUser(user);
        addToast(`Signed in as ${user.email}`, 'success');
      } catch (err: any) {
        // The sign-in screen has no toast host, so the reason is also kept
        // here and shown on the screen the student is looking at.
        console.error('[desktop-auth] could not finish signing in:', err);
        setDesktopAuthError(err?.message || 'Could not finish signing in.');
        addToast(err?.message || 'Could not finish signing in.', 'error');
      }
    };
  });

  // ── IndexedDB layer ───────────────────────────────────────────────────────
  const db = useDB();

  // ── Cloud sync — pull on login ────────────────────────────────────────────
  const [syncing, setSyncing] = useState(false);
  // Trial window (ISO string from the server). `null` = no trial started yet.
  const [trialEndsAt, setTrialEndsAt] = useState<string | null>(null);

  // Toasts (used by Stripe checkout handler below; declared early to avoid
  // "used before declaration" lint when other hooks reference them).
  const [toasts, setToasts]   = useState<ToastMessage[]>([]);
  const [showShortcuts, setShowShortcuts] = useState(false);
  // The welcome tour: shown once to a new account, and again on demand from
  // Settings. The sidebar entry it is talking about is pointed out.
  const [tourOpen, setTourOpen] = useState(false);
  const [tourHighlight, setTourHighlight] = useState<View | undefined>(undefined);
  const [accountTourPending, setAccountTourPending] = useState(false);
  // A question the student spoke. It is handed to the tutor page, which
  // writes it into the conversation and answers it there.
  const [pendingVoiceQuestion, setPendingVoiceQuestion] = useState<string | null>(null);
  /**
   * Bumped on every handover.
   *
   * The question text alone cannot be the trigger: asking the same thing twice
   * in a row is normal, and an unchanged string fires no effect. The nonce
   * makes each handover an event.
   */
  const [pendingAskNonce, setPendingAskNonce] = useState(0);
  /** A question was handed over and its answer has not landed yet. */
  const handoffPendingRef = useRef<string | null>(null);
  // Bumped when the student interrupts her by saying her name.
  const [tutorInterrupt, setTutorInterrupt] = useState(0);
  /**
   * Tutor mode: the interactive tutor.
   *
   * Off, Mia is the copilot — the app's guide, which hands study questions to
   * the tutor instead of answering them. On, she *is* the tutor: she listens
   * on the tutor page, writes the conversation down and speaks her answers.
   *
   * Deliberately not persisted. An app that starts transcribing the room the
   * moment it opens, because of a switch somebody flipped last week, is a
   * microphone in a shared flat — so it is off on every launch and has to be
   * asked for.
   */
  const [tutorMode, setTutorMode] = useState(false);
  const [cmdkOpen, setCmdkOpen] = useState(false);
  const [copilotOpen, setCopilotOpen] = useState(false);

  // Custom keyboard-shortcut overrides (rebound in Settings).
  const { overrides } = useShortcutOverrides();

  // Command palette — bound separately so it still opens while the user is
  // typing in a note. Uses the same rebindable combo as everything else.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isShortcutCaptureActive()) return;
      const combo = resolveCombo(overrides, 'general.palette', SHORTCUT_BY_ID['general.palette'].combo);
      if (matchesCombo(e, combo)) {
        e.preventDefault();
        setCmdkOpen(o => !o);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [overrides]);
  const addToast    = useCallback((message: string, type: 'success'|'error'|'info' = 'info') =>
    setToasts(p => [...p, { id: Date.now(), message, type }]), []);
  const removeToast = (id: number) => setToasts(p => p.filter(t => t.id !== id));
  const doPullSync = useCallback(async () => {
    setSyncing(true);
    try {
      const remote = await pullSync();
      // LWW merge — never clobber local edits that are newer than the
      // server's. Earlier versions did `db.setNotes(remote.notes)` which
      // silently dropped offline edits when the user signed in on a
      // second device. The merge key is each record's `updatedAt` (server
      // has it; locally we fall back to `createdAt`).
      // A generated document (Word handout, PDF worksheet, slide deck) lives
      // on this device, so the server never sees the reference to it. Keep the
      // local one through the merge — a sync round-trip must not orphan it.
      const localDocRefs = new Map(
        db.notes.filter(n => n.document).map(n => [n.id, n.document!] as const),
      );
      const mergedNotes = mergeByLWW(db.notes, remote.notes).map(n =>
        (localDocRefs.has(n.id) && !n.document)
          ? { ...n, document: localDocRefs.get(n.id) }
          : n,
      );
      db.setNotes(mergedNotes);
      db.setContacts(mergeByLWW(db.contacts, remote.contacts));
      db.setFlashcards(mergeByLWW(db.flashcards, remote.flashcards));
      db.setFolders(mergeByLWW(db.folders, remote.folders.length
        ? remote.folders
        : [{ id: 'default', name: 'All Items', createdAt: new Date() }]));
      db.setPracticeQuestions(mergeByLWW(db.practiceQuestions, remote.practiceQuestions));
      db.setSavedSearches(mergeByLWW(db.savedSearches, remote.savedSearches));
      // Tier — server is authoritative for billing (Stripe webhook updates it).
      // The server sends `effectiveTier` (PRO subscription OR active 7-day
      // trial); fall back to the raw tier for older servers.
      db.setTier(mergeTier(db.tier, (remote as any).effectiveTier ?? remote.tier));
      setTrialEndsAt((remote as any).trialEndsAt ?? null);
      // Cross-device streak sync (Phase 2) — merge local streak with server.
      syncStreak().catch(() => {});
    } catch (err) {
      console.warn('[StudyWorks] Sync pull failed (offline?):', err);
    } finally {
      setSyncing(false);
    }
  }, [db.setNotes, db.setContacts, db.setFlashcards, db.setFolders, db.setPracticeQuestions, db.setSavedSearches, db.setTier]);

  useEffect(() => {
    if (session.status !== 'authenticated' || db.status !== 'ready') return;
    doPullSync();
  }, [session.status, db.status, doPullSync]);

  // ── Desktop sign-in handoff ────────────────────────────────────────────────
  // The confirmation page in the browser opens `studyworks://auth/callback?code=...`
  // after a Google sign-in. The operating system hands that URL to the app,
  // Rust turns it into a `desktop-auth-code` event, and here the code is
  // redeemed for a session token — the app is signed in without a password.
  useEffect(() => {
    let cleanup: (() => void) | null = null;
    let cancelled = false;

    startDesktopAuth((code) => {
      if (!cancelled) finishDesktopAuth.current(code);
    }).then((stop) => {
      if (cancelled) stop();
      else cleanup = stop;
    });

    return () => {
      cancelled = true;
      cleanup?.();
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Handle ?checkout=success|cancel coming back from Stripe ──────────────
  // The server's Stripe Checkout routes redirect to /?checkout=success or
  // /?checkout=cancel. On success, the webhook will have already updated
  // the user's tier server-side — re-pull sync to pick it up.
  const handleCheckoutResult = useCallback((result: 'success' | 'cancel') => {
    if (result === 'success') {
      addToast('Payment successful! Refreshing your plan…', 'success');
      doPullSync();
    } else {
      addToast('Checkout cancelled.', 'info');
    }
  }, [addToast, doPullSync]);

  // ── Handle sign out ───────────────────────────────────────────────────────
  const handleSignOut = async () => {
    try {
      await signOut();
    } catch {}
    session.setUser(null);
    // Don't clear IDB — keeps offline data
  };

  // ── Push sync — whenever data changes push to server ─────────────────────
  const pushTimeout = useCallback(
    (() => {
      let timer: ReturnType<typeof setTimeout>;
      return (fn: () => void) => { clearTimeout(timer); timer = setTimeout(fn, 3000); };
    })(),
    []
  );
  // A new account asked for the tour when it signed up. It is picked up
  // here, so the tour shows even if the app was closed in between.
  useEffect(() => {
    if (takeWelcomeTourRequest()) setAccountTourPending(true);
  }, []);

  const [currentView, setCurrentView] = useState<View>('dashboard');

  // A lobby code the player arrived with (?lobby=123456 in the URL, or a code
  // restored from sessionStorage after they signed in). Held here so the
  // deep link survives the auth gate: the lobby screen only renders once
  // the user is authenticated.
  const [pendingLobbyCode, setPendingLobbyCode] = useState<string | null>(null);

  // Set when the player is referred from a lobby into a live session. The
  // target screens read these to join the session automatically. A referred
  // study session carries its lobby code along so the session screen can
  // keep presence (roster, host, close) running while the player is in it.
  const [pendingQuizRoom, setPendingQuizRoom] = useState<string | null>(null);
  const [pendingStudyRoom, setPendingStudyRoom] = useState<{
    id: string; url: string | null; lobbyCode?: string | null;
  } | null>(null);

  // A duel code the player arrived with (?duel=ABCD12). Like the lobby code
  // it has to survive the auth gate, so it is stashed in sessionStorage.
  const [pendingDuelCode, setPendingDuelCode] = useState<string | null>(null);

  // The share token of a study group the player arrived with (?collab=TOKEN).
  // A group is written to by signed-in people only, so the token has to
  // survive the auth gate the same way the lobby code does.
  const [pendingCollabToken, setPendingCollabToken] = useState<string | null>(null);

  // A shared study file the player chose to hand to the AI tutor. The tutor
  // picks it up on mount, adds it to the document library and reads it.
  const [pendingTutorDoc, setPendingTutorDoc] = useState<PendingTutorDocument | null>(null);

  // The item the student picked in the Study Plan. The plan is only useful if
  // clicking something in it takes you to that thing, so the plan hands the
  // choice over to the screen that can actually present it — the flashcards
  // view for cards and practice questions, the notes view for notes.
  const [pendingPlanItem, setPendingPlanItem] = useState<PlanItem | null>(null);

  // ── Theme (apply immediately from IDB value once loaded) ──────────────────
  const theme = (db.theme as Theme) || 'system';
  // The theme's mark, drawn in the command palette and the theme toggle.
  const ThemeIcon = THEME_ICON[theme];

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', resolveTheme(theme));
    if (theme === 'system') {
      const mq = window.matchMedia('(prefers-color-scheme: dark)');
      const handler = (e: MediaQueryListEvent) =>
        document.documentElement.setAttribute('data-theme', e.matches ? 'dark' : 'light');
      mq.addEventListener('change', handler);
      return () => mq.removeEventListener('change', handler);
    }
  }, [theme]);

  const cycleTheme = () => {
    const next = THEME_CYCLE[(THEME_CYCLE.indexOf(theme) + 1) % THEME_CYCLE.length];
    db.setTheme(next);
  };

  // ── Accent colour theme (independent of light/dark mode) ──────────────────
  // Applies CSS-variable overrides on <html> for the chosen accent pair,
  // recomputed per resolved surface mode so accent × light/dark = 2× combos.
  const accentId = (db.accent as string) || 'sunset';
  useEffect(() => {
    const resolved = resolveTheme(theme);
    const accent = getAccent(accentId);
    const root = document.documentElement;
    root.setAttribute('data-accent', accent.id);
    const vars = accentCssVars(accent, resolved);
    for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v);
    const glow = accentGlow(accent, resolved);
    root.style.setProperty('--accent-glow', glow);
    root.style.setProperty('--shadow-glow', `0 12px 44px ${glow}`);
  }, [accentId, theme]);

  // ── Undo / Redo (wraps IDB setters) ──────────────────────────────────────
  const notesUR      = useUndoRedo(db.notes);
  const contactsUR   = useUndoRedo(db.contacts);
  const flashcardsUR = useUndoRedo(db.flashcards);

  // Seed undo/redo stacks once IDB finishes loading, then keep them in sync.
  // Using a ref so we only seed once even if db.notes reference changes.
  const seededRef = useRef(false);
  useEffect(() => {
    if (db.status === 'ready' && !seededRef.current) {
      seededRef.current = true;
      // Replace the initial [] history with the real loaded data
      notesUR.set(db.notes);
      contactsUR.set(db.contacts);
      flashcardsUR.set(db.flashcards);
    }
  }, [db.status]); // eslint-disable-line react-hooks/exhaustive-deps

  // Write-through: persist undo/redo state changes to IDB (only after seed)
  useEffect(() => { if (db.status === 'ready' && seededRef.current) db.setNotes(notesUR.state); },      [notesUR.state]);      // eslint-disable-line
  useEffect(() => { if (db.status === 'ready' && seededRef.current) db.setContacts(contactsUR.state); }, [contactsUR.state]);   // eslint-disable-line
  useEffect(() => { if (db.status === 'ready' && seededRef.current) db.setFlashcards(flashcardsUR.state); }, [flashcardsUR.state]); // eslint-disable-line

  // Push to server 3 seconds after any data change (debounced)
  useEffect(() => {
    if (session.status !== 'authenticated' || !seededRef.current) return;
    pushTimeout(() => {
      pushSync({
        notes:             notesUR.state,
        contacts:          contactsUR.state,
        flashcards:        flashcardsUR.state,
        folders:           db.folders,
        practiceQuestions: db.practiceQuestions,
        savedSearches:     db.savedSearches,
      }).catch(err => console.warn('[StudyWorks] Push sync failed:', err));
    });
  }, [notesUR.state, contactsUR.state, flashcardsUR.state, db.folders, db.practiceQuestions, db.savedSearches]); // eslint-disable-line

  // ── Helpers ───────────────────────────────────────────────────────────────
  const navigateTo  = (view: string) => setCurrentView(view as View);

  /**
   * Tutor mode is a mode *and* a place.
   *
   * Turning it on is the student asking to be taught, so the page it happens
   * on opens with it — a switch that changes how the microphone behaves while
   * the student is looking at something else teaches nothing.
   */
  const changeTutorMode = useCallback((on: boolean) => {
    setTutorMode(on);
    if (on) setCurrentView('tutor');
  }, []);


  const tier        = normalizeTier(db.tier);

  // ── Lobby referral ─────────────────────────────────────────────────────────
  // The lobby screen tells us what kind of session a code points at; these
  // hand the player over to it.
  const enterQuizFromLobby = (roomCode: string) => {
    setPendingQuizRoom(roomCode);
    setCurrentView('multiplayer');
  };
  const enterStudyFromLobby = (voiceRoomId: string, roomUrl: string | null, lobbyCode: string | null) => {
    setPendingStudyRoom({ id: voiceRoomId, url: roomUrl, lobbyCode });
    setCurrentView('studyRoom');
  };
  // A newly created quiz room sends its host straight to the lobby page —
  // the same page their invitees will see — instead of dropping them into
  // an empty waiting room with no one to share the code with yet.
  const openCreatedLobby = (lobbyCode: string) => {
    setPendingLobbyCode(lobbyCode);
    setCurrentView('lobby');
  };

  // ── The group's shared material ────────────────────────────────────────────
  // A file dropped into the lobby is the group's material: the tutor reads
  // it, a quiz battle is built from it, a duel is set from it. These three
  // handlers are what the shared-materials panel calls wherever it appears.

  /** Hand a shared file to the AI tutor as the material to study. */
  const studySharedFile = useCallback(async (lobbyCode: string, file: RoomFileInfo) => {
    try {
      const full = await getRoomFile(lobbyCode, file.id);
      if (!full.text || !full.text.trim()) {
        addToast('No text could be read from that file.', 'info');
        return;
      }
      setPendingTutorDoc({
        id: full.id,
        name: full.name,
        text: full.text,
        size: full.size,
        kind: full.type === 'other' ? 'text' : full.type,
      });
      setCurrentView('tutor');
    } catch (err: any) {
      addToast(err?.message || 'Could not open that file.', 'error');
    }
  }, [addToast]);

  /** Turn the selected shared files into a live quiz battle. */
  const startQuizFromFiles = useCallback(async (lobbyCode: string, files: RoomFileInfo[]) => {
    try {
      const res = await createGameRoom({
        source: 'files',
        lobbyCode,
        fileIds: files.map(f => f.id),
      });
      addToast(`Room ${res.code} created — share the lobby with your group!`, 'success');
      if (res.lobbyCode) openCreatedLobby(res.lobbyCode);
    } catch (err: any) {
      addToast(err?.message || 'Could not start the quiz battle.', 'error');
    }
  }, [tier, addToast]);

  /** Turn the selected shared files into an asynchronous duel. */
  const startDuelFromFiles = useCallback(async (lobbyCode: string, files: RoomFileInfo[]) => {
    try {
      const res = await createDuel({
        source: 'files',
        lobbyCode,
        fileIds: files.map(f => f.id),
      });
      setPendingDuelCode(res.code);
      setCurrentView('duel');
      addToast(`Duel ${res.code} ready — send the link to your opponent.`, 'success');
    } catch (err: any) {
      addToast(err?.message || 'Could not set that duel.', 'error');
    }
  }, [addToast]);
  // Days remaining in the 7-day trial (0 once it's over or never started).
  const trialDaysLeft = (() => {
    if (!trialEndsAt) return 0;
    const ms = new Date(trialEndsAt).getTime() - Date.now();
    return ms > 0 ? Math.ceil(ms / (24 * 60 * 60 * 1000)) : 0;
  })();
  const userName = session.user?.name?.trim() || session.user?.email?.split('@')[0] || 'there';
  const totalItems  = notesUR.state.length + contactsUR.state.length + flashcardsUR.state.length;
  const dueFlashcards = flashcardsUR.state.filter(c => !c.nextReview || new Date(c.nextReview) <= new Date()).length;

  const incrementAiSummaries = () => db.setAiSummariesThisMonth(db.aiSummariesThisMonth + 1);
  const incrementQaQueries   = () => db.setQaQueriesThisMonth(db.qaQueriesThisMonth + 1);

  // ── Notifications + reminder scheduler ───────────────────────────────────
  const notif = useNotifications();
  const ai    = useAI();

  // ── Weekly insights ───────────────────────────────────────────────────────
  const [weeklyInsights, setWeeklyInsights] = useState<import('./hooks/useAI').WeeklyInsights | null>(null);
  const [insightsLoading, setInsightsLoading] = useState(false);

  // ── Student profile (shown under the name in the sidebar) ────────────────
  const [profileSummary, setProfileSummary] = useState<string>('');
  /**
   * The level and course Mia teaches at.
   *
   * The server reads these from the account on every request, so this is a
   * fallback for a student whose profile is incomplete — and, more usefully,
   * the thing the tutor page *shows*, because "she tutors at my level" is
   * only believable if the student can see which level she is assuming.
   */
  const [studentLevel, setStudentLevel] = useState<string | null>(null);
  const [teachingLevel, setTeachingLevel] = useState<string>('');
  /**
   * Mandatory onboarding: until the profile questions are answered the app
   * does not open. A network failure never locks anyone out — the check
   * fails open, and the profile can still be completed from Settings.
   */
  const [profileStatus, setProfileStatus] = useState<'idle' | 'loading' | 'needed' | 'ready'>('idle');
  const [profileInitial, setProfileInitial] = useState<Partial<StudentProfileAnswers> | undefined>(undefined);

  const applyProfileSummary = useCallback((u: {
    schoolStage?: string | null;
    schoolClass?: string | null;
    universityYear?: string | null;
    department?: string | null;
    educationLevel?: string | null;
  }) => {
    const summary = describeProfile({
      schoolStage: u.schoolStage ?? null,
      schoolClass: u.schoolClass ?? null,
      universityYear: u.universityYear ?? null,
      department: u.department ?? null,
    });
    setProfileSummary(summary === 'Not set yet' ? '' : summary);
    setStudentLevel(u.educationLevel ?? null);
    setTeachingLevel(describeTeachingLevel({
      schoolStage: u.schoolStage ?? null,
      schoolClass: u.schoolClass ?? null,
      universityYear: u.universityYear ?? null,
      department: u.department ?? null,
      educationLevel: u.educationLevel ?? null,
    }));
  }, []);

  useEffect(() => {
    if (session.status !== 'authenticated') {
      setProfileStatus('idle');
      setProfileInitial(undefined);
      return;
    }
    let alive = true;
    setProfileStatus('loading');
    fetchStudentProfile()
      .then(res => {
        if (!alive) return;
        if (!res) { setProfileStatus('ready'); return; }
        const u = res.user;
        applyProfileSummary(u);
        setProfileInitial({
          schoolStage: (u.schoolStage ?? '') as StudentProfileAnswers['schoolStage'],
          schoolClass: u.schoolClass ?? '',
          universityYear: u.universityYear ?? '',
          department: u.department ?? '',
          subjects: u.subjects ?? [],
          studyGoal: (u.studyGoal ?? '') as StudentProfileAnswers['studyGoal'],
          dailyStudyMinutes: u.dailyStudyMinutes ?? null,
          preferredStudyMethods: (u.preferredStudyMethods ?? []) as StudentProfileAnswers['preferredStudyMethods'],
          targetExamDate: u.targetExamDate ?? '',
        });
        setProfileStatus(res.needsOnboarding ? 'needed' : 'ready');
      })
      .catch(() => { if (alive) setProfileStatus('ready'); });
    return () => { alive = false; };
  }, [session.status, applyProfileSummary]);

  const handleProfileComplete = useCallback((u: StudentProfileResponse['user']) => {
    applyProfileSummary(u);
    setProfileStatus('ready');
    setProfileInitial(undefined);
  }, [applyProfileSummary]);

  const handleGenerateInsights = useCallback(async () => {
    if (!tierAtLeast(tier, 'max')) { addToast('Weekly insights are a Max feature!', 'info'); setCurrentView('pricing'); return; }
    if (!ai.isReady) { addToast('Configure AI in Settings first.', 'info'); return; }
    setInsightsLoading(true);
    try {
      const insights = await ai.generateWeeklyInsights(notesUR.state, flashcardsUR.state);
      setWeeklyInsights(insights);
      addToast('Weekly insights generated!', 'success');
    } catch (err: any) {
      addToast(`Insights failed: ${err.message}`, 'error');
    } finally {
      setInsightsLoading(false);
    }
  }, [ai, notesUR.state, flashcardsUR.state, addToast, tier]);

  useReminderScheduler({
    notes:    notesUR.state,
    contacts: contactsUR.state,
    enabled:  notif.permission === 'granted',
    notify:   notif.notify,
  });

  // ── Deep-link routing from SW notification clicks ─────────────────────────
  useEffect(() => {
    // Handle ?view= param on initial load (SW opens /?view=contacts etc.)
    const params = new URLSearchParams(window.location.search);
    const viewParam = params.get('view') as View | null;
    if (viewParam && PAGE_TITLES[viewParam]) {
      setCurrentView(viewParam);
      // Clean the URL without reload
      window.history.replaceState({}, '', '/');
    }

    // ?lobby=123456 — the shareable lobby link. The player may not be
    // signed in yet, so stash the code in sessionStorage: the lobby screen
    // only renders after auth, and the code has to survive that round trip.
    const lobbyParam = params.get('lobby');
    if (lobbyParam && /^\d{6}$/.test(lobbyParam.trim())) {
      const code = lobbyParam.trim();
      try { sessionStorage.setItem('studyworks:pendingLobby', code); } catch {}
      setPendingLobbyCode(code);
      setCurrentView('lobby');
      window.history.replaceState({}, '', '/');
    }

    // ?duel=ABC123 — a shared asynchronous duel.
    const duelParam = params.get('duel');
    if (duelParam && /^[A-Za-z0-9]{4,12}$/.test(duelParam.trim())) {
      const code = duelParam.trim().toUpperCase();
      try { sessionStorage.setItem('studyworks:pendingDuel', code); } catch {}
      setPendingDuelCode(code);
      setCurrentView('duel');
      window.history.replaceState({}, '', '/');
    }

    // Save-from-URL deep link (browser extension / share target):
    // /?save=<encoded-url> switches to Notes and stashes the URL for the
    // NotesView to clip once the app is ready.
    const saveParam = params.get('save');
    if (saveParam) {
      try { sessionStorage.setItem('studyworks:pendingSaveUrl', saveParam); } catch {}
      setCurrentView('notes');
      window.history.replaceState({}, '', '/');
    }

    // ?collab=TOKEN — the share token of a study group. The reader may not
    // be signed in yet, so the token is stashed: the group screen only
    // renders after auth, and the token has to survive that round trip.
    const collabParam = params.get('collab');
    if (collabParam && /^[A-Za-z0-9_-]{4,200}$/.test(collabParam.trim())) {
      const token = collabParam.trim();
      try { sessionStorage.setItem('studyworks:pendingCollab', token); } catch {}
      setPendingCollabToken(token);
      setCurrentView('collab');
      window.history.replaceState({}, '', '/');
    }

    // Handle SW postMessage clicks when tab is already open
    const handler = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (detail?.type === 'contact') setCurrentView('contacts');
      if (detail?.type === 'note')    setCurrentView('notes');
    };
    window.addEventListener('sw-reminder-click', handler);
    return () => window.removeEventListener('sw-reminder-click', handler);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // A player who followed a share link while signed out lands back here
  // after signing in. Pick the stashed code up then.
  useEffect(() => {
    if (session.status !== 'authenticated') return;
    if (pendingLobbyCode) return;
    let stashed: string | null = null;
    try { stashed = sessionStorage.getItem('studyworks:pendingLobby'); } catch {}
    if (stashed && /^\d{6}$/.test(stashed)) {
      setPendingLobbyCode(stashed);
      setCurrentView('lobby');
    }
  }, [session.status, pendingLobbyCode]);

  // A duel link followed while signed out comes back after signing in.
  useEffect(() => {
    if (session.status !== 'authenticated') return;
    if (pendingDuelCode) return;
    let stashed: string | null = null;
    try { stashed = sessionStorage.getItem('studyworks:pendingDuel'); } catch {}
    if (stashed && /^[A-Za-z0-9]{4,12}$/.test(stashed)) {
      setPendingDuelCode(stashed.toUpperCase());
      setCurrentView('duel');
    }
  }, [session.status, pendingDuelCode]);

  // A study-group link followed while signed out comes back after signing in.
  useEffect(() => {
    if (session.status !== 'authenticated') return;
    if (pendingCollabToken) return;
    let stashed: string | null = null;
    try { stashed = sessionStorage.getItem('studyworks:pendingCollab'); } catch {}
    if (stashed && /^[A-Za-z0-9_-]{4,200}$/.test(stashed)) {
      setPendingCollabToken(stashed);
      setCurrentView('collab');
    }
  }, [session.status, pendingCollabToken]);

  // ── Keyboard shortcuts ────────────────────────────────────────────────────
  // Built from the shared registry (src/config/shortcuts.ts) so a rebind in
  // Settings changes the real behaviour, not just a label.
  const shortcutMap = useMemo<Record<string, (e: KeyboardEvent) => void>>(() => {
    const combo = (id: string) => resolveCombo(overrides, id, SHORTCUT_BY_ID[id].combo);
    const map: Record<string, (e: KeyboardEvent) => void> = {};
    const bind = (id: string, fn: () => void) => {
      map[combo(id)] = (e) => { e.preventDefault(); fn(); };
    };

    bind('edit.undo', () => { notesUR.undo(); contactsUR.undo(); flashcardsUR.undo(); addToast('Undone', 'info'); });
    bind('edit.redo', () => { notesUR.redo(); contactsUR.redo(); flashcardsUR.redo(); addToast('Redone', 'info'); });
    bind('nav.dashboard',  () => setCurrentView('dashboard'));
    bind('nav.notes',      () => setCurrentView('notes'));
    bind('nav.contacts',   () => setCurrentView('contacts'));
    bind('nav.flashcards', () => setCurrentView('flashcards'));
    bind('nav.pricing',    () => setCurrentView('pricing'));
    bind('nav.settings',   () => setCurrentView('settings'));
    bind('general.help',   () => setShowShortcuts(s => !s));
    bind('general.escape', () => setShowShortcuts(false));
    bind('general.copilot', () => setCopilotOpen(o => !o));

    return map;
    // `notesUR.undo` etc. are stable callbacks — depending on them instead of
    // the whole object keeps the listener from being re-registered on every
    // render.
  }, [overrides, notesUR.undo, contactsUR.undo, flashcardsUR.undo, notesUR.redo, contactsUR.redo, flashcardsUR.redo, addToast]);

  // NOTE: the previous flag was inverted — shortcuts were enabled *while*
  // onboarding and never worked for a normal signed-in user.
  useKeyboardShortcuts(shortcutMap, db.onboardingDone && db.status === 'ready');

  // ── Import / Export ───────────────────────────────────────────────────────
  const handleImportFile = (file: File) => {
    if (!tierAtLeast(tier, 'pro')) { addToast('Import is a Pro feature!', 'info'); setCurrentView('pricing'); return; }
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const data = JSON.parse(String(reader.result));
        const imported = {
          notes: Array.isArray(data.notes) ? data.notes : [],
          contacts: Array.isArray(data.contacts) ? data.contacts : [],
          flashcards: Array.isArray(data.flashcards) ? data.flashcards : [],
        };
        // LWW-merge with existing data so an import never deletes anything.
        db.setNotes(mergeByLWW(notesUR.state, imported.notes));
        db.setContacts(mergeByLWW(contactsUR.state, imported.contacts));
        db.setFlashcards(mergeByLWW(flashcardsUR.state, imported.flashcards));
        const count = imported.notes.length + imported.contacts.length + imported.flashcards.length;
        addToast(`Imported ${count} items (merged with existing).`, 'success');
      } catch {
        addToast('Import failed: not a valid StudyWorks export file.', 'error');
      }
    };
    reader.readAsText(file);
  };

  // ── Export / Import ───────────────────────────────────────────────────────
  const exportData = () => {
    // JSON export is a Free basic (your data is yours); PDF export is Pro.
    downloadJSON(buildExportPayload({
      notes:             notesUR.state,
      contacts:          contactsUR.state,
      flashcards:        flashcardsUR.state,
      folders:           db.folders,
      practiceQuestions: db.practiceQuestions,
      savedSearches:     db.savedSearches,
    }));
    addToast('Data exported!', 'success');
  };

  // ── Study plan ─────────────────────────────────────────────────────────────
  // Take the student from the plan to the thing they picked. Spaced
  // repetition is a Pro feature, so the same gate the flashcards page uses
  // applies here — the plan itself stays visible to everyone, because knowing
  // what is due is useful even if reviewing it is not.
  const handlePlanStartReview = (item: PlanItem) => {
    if (item.kind === 'note') {
      // A note in the plan is a note to recall, so it opens the recall
      // screen — that is the screen that can actually present it.
      setPendingPlanItem(item);
      setCurrentView('recall');
      return;
    }
    if (!tierAtLeast(tier, 'pro')) {
      addToast('Spaced repetition is a Pro feature!', 'info');
      setCurrentView('pricing');
      return;
    }
    setPendingPlanItem(item);
    setCurrentView('flashcards');
  };

  // ── Copilot actions ───────────────────────────────────────────────────────
  // The Copilot can run a task on the user's behalf, not just point at a page.
  // Tasks that need a control on another page click it after the view has
  // switched — the page wrapper is keyed by view, so the button is remounted
  // and only exists once React has painted the new page.
  const handleCopilotAction = (action: CopilotActionId) => {
    const clickOn = (selector: string) =>
      setTimeout(() => document.querySelector<HTMLElement>(selector)?.click(), 140);

    switch (action) {
      case 'new-note':
        setCurrentView('notes');
        clickOn('[data-copilot="new-note"]');
        break;
      case 'start-review':
        setCurrentView('flashcards');
        clickOn('[data-copilot="start-review"]');
        break;
      case 'start-timer':
        setCurrentView('timer');
        setTimeout(() => {
          const control = document.querySelector<HTMLElement>('[data-copilot="start-timer"]');
          // Starting an already-running timer must not pause it.
          if (control?.getAttribute('data-running') !== 'true') control?.click();
        }, 140);
        break;
      case 'ask-tutor':
        setCurrentView('tutor');
        break;
      case 'toggle-theme':
        cycleTheme();
        break;
      case 'export-data':
        exportData();
        break;
      case 'show-shortcuts':
        setShowShortcuts(true);
        break;
      case 'command-palette':
        setCmdkOpen(true);
        break;
      case 'sync-now':
        doPullSync();
        break;
      default: {
        // Exhaustiveness guard: adding an action to COPILOT_ACTION_IDS without
        // handling it here fails the type-check instead of silently doing
        // nothing when the user clicks it.
        const unhandled: never = action;
        void unhandled;
      }
    }
  };

  /**
   * Hand a study question to the tutor.
   *
   * The copilot does not answer these. It opens the tutor, writes the question
   * into the thread and lets the page answer, so the answer is somewhere the
   * student can read it, scroll back to it, and find again tomorrow — which a
   * spoken sentence is not. Afterwards she says one thing: that the answer has
   * arrived. Reading it aloud is what made the copilot a tutor, and it is the
   * one thing the student asked her not to do.
   *
   * The nonce is what makes the same question asked twice two events; the
   * string alone would not change and so would fire nothing.
   */
  const handOffToTutor = useCallback((question: string) => {
    const ask = question.trim();
    if (!ask) return;
    handoffPendingRef.current = ask;
    setPendingVoiceQuestion(ask);
    setPendingAskNonce(n => n + 1);
    setCurrentView('tutor');
  }, []);

  /**
   * The tutor page has written an answer.
   *
   * Only worth saying anything for the question that was handed over: a typed
   * question was asked on the page, so the student is already reading it, and
   * matching on the question keeps a later typed answer from claiming the
   * handover. In tutor mode the page reads the answer itself, and a second
   * voice saying "this is the answer I got" would talk over it.
   */
  const handleTutorAnswer = useCallback(({ question }: { question: string; answer: string }) => {
    if (handoffPendingRef.current !== question) return;
    handoffPendingRef.current = null;
    if (tutorMode) return;
    speakText(HANDOFF_LINE);
  }, [tutorMode]);

  /**
   * What the student said, and what it should do.
   *
   * Mia has the same knowledge the assistant panel has, so she can do what the
   * panel can do: open a page, run a task, turn the tutor on, or say where
   * something lives. Anything else is a study question, and a study question
   * is not hers to answer — it goes to the tutor.
   */
  const handleVoiceCommand = useCallback((text: string) => {
    const turn = planVoiceTurn(text, { tutorMode });
    if (!turn) return;

    switch (turn.kind) {
      case 'navigate':
        navigateTo(turn.view);
        // "open the tutor and explain fractions" is one instruction: the page
        // opens and the question is already waiting in it.
        if (turn.ask) handOffToTutor(turn.ask);
        addToast(turn.say, 'success');
        speakText(turn.say);
        break;
      case 'act':
        handleCopilotAction(turn.action);
        addToast(turn.say, 'success');
        speakText(turn.say);
        break;
      case 'tutorMode':
        // The switch and the place are the same decision: turning the tutor on
        // while the student is looking at something else changes how the
        // microphone behaves and shows them nothing.
        changeTutorMode(turn.on);
        addToast(turn.say, turn.on ? 'success' : 'info');
        speakText(turn.say);
        break;
      case 'say':
        addToast(turn.say, 'info');
        speakText(turn.say);
        break;
      case 'answer':
      case 'handoff':
        // Both end up in the same place: the tutor page owns the answer, and
        // the page is what decides whether it is read out.
        handOffToTutor(turn.question);
        break;
    }
  }, [addToast, changeTutorMode, handleCopilotAction, handOffToTutor, navigateTo, tutorMode]);

  /** Her name on its own gets a personal answer; a same-breath request goes
   * straight to the work so two replies do not overlap. */
  const handleVoiceWake = useCallback((hasCommand: boolean) => {
    if (hasCommand) return;
    // A bare name is a deliberate address, so answer it — out loud and on the
    // toast rail. The Copilot panel is deliberately not opened here: it used
    // to slide over the page every time the student said her name, which
    // covered whatever they were reading at the exact moment they asked for
    // help. The panel is still one click away, and the microphone button
    // already shows that she heard.
    const greeting = personalGreeting(userName);
    addToast(greeting, 'info');
    speakText(greeting);
  }, [addToast, userName]);

  /**
   * Tutor mode heard a sentence.
   *
   * The copilot is the assistant outside the tutor, and its job is the app. It
   * does not answer the room: outside tutor mode only a sentence that named
   * her is a request, and anything else is conversation she is not part of.
   *
   * Every study question — named or not, in tutor mode or not — goes to the
   * tutor page, which writes both sides of it down. That is the whole design:
   * the copilot routes, the tutor teaches, and the conversation is in one
   * place rather than scattered across whatever page the student happened to
   * be on.
   */
  const handleUtterance = useCallback(async (
    utterance: string,
    addressed?: boolean,
  ): Promise<string | null> => {
    // An instruction to the app is not a question about a subject. Commands
    // come first because they cost nothing and need no AI access.
    if (isAppCommand(utterance)) {
      handleVoiceCommand(utterance);
      return null;
    }

    if (!addressed && !tutorMode) return null;

    // The wake phrase is not part of the question, and writing "Mia, what is a
    // fraction" into the thread reads like the student talking to a person
    // rather than asking about fractions.
    handOffToTutor(stripWake(utterance, tutorMode) || utterance);
    return null;
  }, [handleVoiceCommand, handOffToTutor, tutorMode]);

  // ── Loading / error / auth gate ──────────────────────────────────────────
  // IMPORTANT: all hooks (useState/useEffect/useMemo/useRef/useCallback) MUST be
  // declared before these early returns, otherwise the hook call order changes
  // between the auth/loading render and the authenticated render and React
  // throws "change in the order of Hooks" → blank screen.
  const commands = useMemo<Command[]>(() => ([
    ...NAV_ITEMS.map(item => {
      const Icon = item.icon;
      return {
        id: `nav-${item.view}`,
        label: `Go to ${item.label}`,
        icon: <Icon size={16} />,
        group: 'Navigate',
        run: () => setCurrentView(item.view),
      };
    }),
    { id: 'action-new-note', label: 'New note', icon: <IconNotes size={16} />, group: 'Actions', hint: 'N', run: () => { setCurrentView('notes'); setTimeout(() => document.querySelector<HTMLButtonElement>('button.btn-primary')?.click(), 50); } },
    { id: 'action-review', label: 'Start flashcard review', icon: <IconTarget size={16} />, group: 'Actions', run: () => setCurrentView('flashcards') },
    { id: 'action-theme', label: `Toggle theme (${THEME_LABEL[theme]})`, icon: <ThemeIcon size={16} />, group: 'Actions', run: () => cycleTheme() },
    { id: 'action-shortcuts', label: 'Keyboard shortcuts', icon: <IconKeyboard size={16} />, group: 'Actions', run: () => setShowShortcuts(true) },
    { id: 'action-sync', label: 'Sync now', icon: <IconCloud size={16} />, group: 'Actions', run: () => doPullSync() },
    { id: 'action-export', label: 'Export data (JSON)', icon: <IconUpload size={16} />, group: 'Actions', run: () => exportData() },
    { id: 'action-signout', label: 'Sign out', icon: <IconLogout size={16} />, group: 'Actions', danger: true, run: () => handleSignOut() },
  ]), [theme]);

  const prefersReducedMotion =
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  if (db.status === 'loading' || session.status === 'loading') {
    return <OpeningSequence reducedMotion={prefersReducedMotion} productName={productProfile.name} />;
  }
  if (db.status === 'error')   return <LoadingScreen error />;

  // The browser lands here after a Google sign-in started from the desktop
  // app. It confirms the sign-in and hands it to the app — so it must not
  // sit behind the app's own auth gate.
  if (isDesktopAuthPage) return <DesktopAuthView />;

  if (session.status === 'unauthenticated') {
    return <AuthPage onAuth={user => { session.setUser(user); }} desktopAuthError={desktopAuthError} resetToken={passwordResetToken} />;
  }

  // Mandatory first-run questions. Nothing else in the app renders until the
  // student has answered them — password and Google accounts alike.
  if (profileStatus === 'needed') {
    return (
      <ProfileSetup
        userName={session.user?.name?.trim() || session.user?.email}
        initial={profileInitial}
        onComplete={handleProfileComplete}
        onSignOut={handleSignOut}
      />
    );
  }
  if (profileStatus !== 'ready') {
    return <OpeningSequence reducedMotion={prefersReducedMotion} productName={productProfile.name} />;
  }

  // ── Render ────────────────────────────────────────────────────────────────
  const isAdmin = !!(session.user && import.meta.env.VITE_ADMIN_EMAIL &&
    session.user.email.toLowerCase() === (import.meta.env.VITE_ADMIN_EMAIL as string).toLowerCase());

  return (
    <ProgressionProvider
      authenticated={session.status === 'authenticated'}
      onToast={addToast}
    >
    <div className="app">
      <AppShell
        currentView={currentView}
        onNavigate={navigateTo}
        pageTitle={PAGE_TITLES[currentView]}
        userName={userName}
        userEmail={session.user?.email}
        userSub={profileSummary || undefined}
        tier={tier}
        trialDaysLeft={trialDaysLeft}
        totalItems={totalItems}
        notesCount={notesUR.state.length}
        dueFlashcards={dueFlashcards}
        accentId={accentId}
        onAccentChange={db.setAccent}
        onOpenCommandPalette={() => setCmdkOpen(true)}
        onOpenNotifications={() => navigateTo('settings')}
        onOpenPricing={() => setCurrentView('pricing')}
        onSignOut={handleSignOut}
        profileUser={session.user}
        tierLabel={`${TIER_LABEL[tier]} plan`}
        onProfileSaved={(u) => session.setUser(u)}
        addToast={addToast}
        isAdmin={isAdmin}
        highlightView={tourHighlight}
        topbarExtra={(
          <>
            {syncing && (
              <span className="sw-chip" title="Syncing with the server">
                <IconSpinner /> Syncing
              </span>
            )}
            <LevelBadge />
            <Achievements />
          </>
        )}
        sidebarExtra={(
          <div className="sw-side-deck">
            <div className="sw-side-deck-row">
              <button
                type="button"
                className="sw-deck-btn sw-deck-theme"
                onClick={cycleTheme}
                title={`Theme: ${THEME_LABEL[theme]} — click to cycle`}
              >
                <ThemeIcon size={15} /> <span>{THEME_LABEL[theme]}</span>
              </button>
              <button type="button" className="sw-deck-btn sw-deck-icon" onClick={exportData} title="Export JSON">
                <IconDownload size={14} />
              </button>
              {tierAtLeast(tier, 'pro') && (
                <label className="sw-deck-btn sw-deck-icon" style={{ cursor: 'pointer' }} title="Import data (JSON export file)">
                  <input type="file" accept=".json" onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) handleImportFile(file);
                    e.target.value = ''; // allow re-selecting the same file
                  }} style={{ display: 'none' }} />
                </label>
              )}
            </div>
            <button
              type="button"
              className="sw-deck-btn sw-deck-wide"
              onClick={() => setShowShortcuts(true)}
            >
              <span>Shortcuts</span>
              <span className="sw-deck-dots" aria-hidden="true">···</span>
            </button>
          </div>
        )}
      >

        {/* Pages — keyed wrapper animates on view switch */}
        <div className={`page-content view-enter${currentView === 'tutor' ? ' page-content-agent' : ''}`} key={currentView}>
          {/* Notification permission nudge — shows once until granted or
              dismissed. Hidden on Settings, which owns a full Notifications
              card, so the two don't compete. */}
          {notif.supported && notif.permission === 'default' && currentView !== 'settings' && currentView !== 'tutor' && (
            <NotifBanner onEnable={async () => {
              const result = await notif.request();
              if (result === 'granted') addToast('Reminders enabled! You\'ll get notified when items are due.', 'success');
            }} />
          )}
          {currentView === 'dashboard' && (
            <Dashboard
              userName={userName}
              trialDaysLeft={trialDaysLeft}
              notes={notesUR.state} contacts={contactsUR.state} flashcards={flashcardsUR.state}
              tier={tier} totalItems={totalItems}
              aiSummariesThisMonth={db.aiSummariesThisMonth} qaQueriesThisMonth={db.qaQueriesThisMonth}
              folders={db.folders} practiceQuestions={db.practiceQuestions}
              setCurrentView={navigateTo}
              aiReady={ai.isReady} aiProvider={ai.config.provider}
              onGenerateInsights={handleGenerateInsights}
              weeklyInsights={weeklyInsights}
              insightsLoading={insightsLoading}
              addToast={addToast}
              authenticated={session.status === 'authenticated'}
              onStartReview={handlePlanStartReview}
            />
          )}
          {currentView === 'plan' && (
            <StudyPlanView
              flashcards={flashcardsUR.state}
              practiceQuestions={db.practiceQuestions}
              notes={notesUR.state}
              setCurrentView={navigateTo}
              onStartReview={handlePlanStartReview}
            />
          )}
          {currentView === 'recall' && (
            <NoteRecallView
              notes={notesUR.state}
              setNotes={notesUR.set}
              onExit={() => { setPendingPlanItem(null); setCurrentView('plan'); }}
              onOpenNote={noteId => {
                setPendingPlanItem({ id: noteId, kind: 'note', title: '', detail: '', priority: 0, reason: 'due', isNew: false });
                setCurrentView('notes');
              }}
            />
          )}
          {currentView === 'collab' && (
            <CollabView
              token={pendingCollabToken}
              folders={db.folders}
              userId={session.user!.id}
              userName={session.user!.name || session.user!.email.split('@')[0]}
              addToast={addToast}
            />
          )}
          {currentView === 'notes' && (
            <NotesView
              pendingNoteId={pendingPlanItem?.kind === 'note' ? pendingPlanItem.id : null}
              onPendingNoteHandled={() => setPendingPlanItem(null)}
              authenticated={session.status === 'authenticated'}
              notes={notesUR.state} setNotes={notesUR.set}
              flashcards={flashcardsUR.state} setFlashcards={flashcardsUR.set}
              tier={tier} setCurrentView={navigateTo} addToast={addToast}
              totalItems={totalItems}
              incrementAiSummaries={incrementAiSummaries} aiSummariesThisMonth={db.aiSummariesThisMonth}
              folders={db.folders} setFolders={db.setFolders}
              practiceQuestions={db.practiceQuestions} setPracticeQuestions={db.setPracticeQuestions}
              incrementQaQueries={incrementQaQueries} qaQueriesThisMonth={db.qaQueriesThisMonth}
              savedSearches={db.savedSearches} setSavedSearches={db.setSavedSearches}
              documents={db.documents} setDocuments={db.setDocuments}
              ai={ai}
              loadStarterPack={db.loadStarterPack}
            />
          )}
          {currentView === 'contacts' && (
            <ContactsView
              contacts={contactsUR.state} setContacts={contactsUR.set}
              addToast={addToast} tier={tier} setCurrentView={navigateTo}
              totalItems={totalItems} folders={db.folders} setFolders={db.setFolders}
            />
          )}
          {currentView === 'flashcards' && (
            <FlashcardsView
              flashcards={flashcardsUR.state} setFlashcards={flashcardsUR.set}
              addToast={addToast} tier={tier} setCurrentView={navigateTo}
              totalItems={totalItems} folders={db.folders} setFolders={db.setFolders}
              practiceQuestions={db.practiceQuestions} setPracticeQuestions={db.setPracticeQuestions}
              pendingItem={pendingPlanItem && pendingPlanItem.kind !== 'note'
                ? { kind: pendingPlanItem.kind, id: pendingPlanItem.id }
                : null}
              onPendingItemHandled={() => setPendingPlanItem(null)}
            />
          )}
          {currentView === 'pricing' && (
            <PricingView
              currentTier={tier}
              onCheckoutResult={handleCheckoutResult}
              addToast={addToast}
            />
          )}
          {currentView === 'studyRoom' && (
            <StudyRoom
              userId={session.user!.id}
              userName={session.user!.name || session.user!.email.split('@')[0]}
              tier={tier}
              setCurrentView={navigateTo}
              addToast={addToast}
              signalingUrl={resolveVoiceServerUrl()}
              joinRoom={pendingStudyRoom}
              onRoomConsumed={() => setPendingStudyRoom(null)}
              onStudyWithTutor={studySharedFile}
              onQuizFiles={startQuizFromFiles}
              onDuelFiles={startDuelFromFiles}
            />
          )}
          {currentView === 'lobby' && (
            <LobbyView
              code={pendingLobbyCode}
              onCodeConsumed={(code) => {
                setPendingLobbyCode(code);
                try { sessionStorage.removeItem('studyworks:pendingLobby'); } catch {}
              }}
              onEnterQuiz={enterQuizFromLobby}
              onEnterStudy={enterStudyFromLobby}
              addToast={addToast}
              onStudyWithTutor={studySharedFile}
              onQuizFiles={startQuizFromFiles}
              onDuelFiles={startDuelFromFiles}
            />
          )}          {currentView === 'tutor' && (
            <TutorChat
              tier={tier}
              aiUnlocked={ai.isReady || ai.hasOwnKey}
              setCurrentView={navigateTo}
              addToast={addToast}
              pendingQuestion={pendingVoiceQuestion}
              askNonce={pendingAskNonce}
              onPendingQuestionConsumed={() => setPendingVoiceQuestion(null)}
              onAnswerShown={handleTutorAnswer}
              interruptSignal={tutorInterrupt}
              tutorMode={tutorMode}
              onTutorModeChange={changeTutorMode}
              level={studentLevel}
              teachingLevel={teachingLevel}
              addDocuments={(docs) => {
                db.setDocuments([...docs, ...db.documents]);
              }}
            />
          )}
          {currentView === 'noteMaker' && (
            <TutorView
              tier={tier}
              aiUnlocked={ai.isReady || ai.hasOwnKey}
              setCurrentView={navigateTo}
              addToast={addToast}
              notes={notesUR.state}
              addDocuments={(docs) => {
                db.setDocuments([...docs, ...db.documents]);
              }}
              updateDocument={(id, patch) => {
                db.setDocuments(db.documents.map(d => d.id === id ? { ...d, ...patch } : d));
              }}
              onSaveNote={(note) => {
                notesUR.set([{
                  id: crypto.randomUUID(),
                  title: note.title,
                  content: note.content,
                  tags: note.tags || [],
                  type: 'note',
                  createdAt: new Date(),
                  updatedAt: new Date(),
                  files: [],
                  highlights: [],
                  personalNotes: [],
                  document: note.document,
                }, ...notesUR.state]);
              }}
              onSaveFlashcard={(card) => {
                flashcardsUR.set([{
                  id: crypto.randomUUID(),
                  question: card.question,
                  answer: card.answer,
                  tags: [],
                  createdAt: new Date(),
                  updatedAt: new Date(),
                  topic: card.topic,
                  type: 'standard',
                  source: 'tutor',
                  repetitions: 0,
                  interval: 0,
                  ef: 2.5,
                  leechCount: 0,
                }, ...flashcardsUR.state]);
              }}
              pendingDocument={pendingTutorDoc}
              onPendingDocumentConsumed={() => setPendingTutorDoc(null)}
              initialQuestion={pendingVoiceQuestion}
              onInitialQuestionConsumed={() => setPendingVoiceQuestion(null)}
            />
          )}
          {currentView === 'settings' && (
            <SettingsView
              notif={notif} tier={tier} onAddToast={addToast}
              onShowShortcuts={() => setShowShortcuts(true)}
              onTakeTour={() => setTourOpen(true)}
              onAISaved={ai.reloadConfig}
              folders={db.folders}
              theme={theme} onThemeChange={db.setTheme}
              accent={db.accent} onAccentChange={db.setAccent}
              data={{
                notes:             notesUR.state,
                contacts:          contactsUR.state,
                flashcards:        flashcardsUR.state,
                practiceQuestions: db.practiceQuestions,
                savedSearches:     db.savedSearches,
              }}
              setFlashcards={flashcardsUR.set}
              displayName={userName}
            />
          )}
          {currentView === 'multiplayer' && (
            <MultiplayerQuiz
              db={db}
              userId={session.user!.id}
              userName={session.user!.name || session.user!.email.split('@')[0]}
              tier={tier}
              setCurrentView={navigateTo}
              addToast={addToast}
              initialRoomCode={pendingQuizRoom}
              onRoomConsumed={() => setPendingQuizRoom(null)}
              onCreatedLobby={openCreatedLobby}
              onStudyWithTutor={studySharedFile}
              onQuizFiles={startQuizFromFiles}
              onDuelFiles={startDuelFromFiles}
            />
          )}
          {currentView === 'timer' && (
            <StudyTimer />
          )}
          {currentView === 'grades' && (
            <GradesView
              authenticated={session.status === 'authenticated'}
              addToast={addToast}
            />
          )}
          {currentView === 'citations' && (
            <CitationsView
              authenticated={session.status === 'authenticated'}
              addToast={addToast}
              notes={notesUR.state.map(n => ({ id: n.id, title: n.title }))}
            />
          )}
          {currentView === 'leaderboard' && (
            <LeaderboardView />
          )}
          {currentView === 'duel' && (
            <DuelView
              onToast={addToast}
              initialCode={pendingDuelCode}
              tier={tier}
              setCurrentView={navigateTo}
            />
          )}
          {currentView === 'admin' && (
            <AdminDashboard
              adminEmail={session.user!.email}
              addToast={addToast}
            />
          )}
        </div>
      </AppShell>

      {/* One assistant, one name, wherever the student happens to be. */}
      <MiaVoiceButton
        tutorMode={tutorMode}
        onTutorModeChange={changeTutorMode}
        onCommand={handleVoiceCommand}
        onWake={handleVoiceWake}
        onUtterance={handleUtterance}
        onInterrupt={() => {
          // Her name immediately cuts off whatever she is saying.
          stopSpeaking();
          if (currentView === 'tutor') setTutorInterrupt(c => c + 1);
        }}
        onOpenPanel={() => setCopilotOpen(true)}
      />

      {/* Toasts */}
      <div className="toast-stack">
        {toasts.map(t => <Toast key={t.id} message={t.message} type={t.type} onClose={() => removeToast(t.id)} />)}
      </div>

      {/* Desktop auto-update banner — invisible in the browser build */}
      <UpdateNotifier />

      {/* Modals */}
      {/* The welcome tour. A new account is shown it once — and anyone can
          take it again from Settings. */}
      {(!db.onboardingDone || accountTourPending) && (
        <Onboarding
          onComplete={() => {
            db.setOnboardingDone();
            setAccountTourPending(false);
            markWelcomeTourSeen();
            setTourHighlight(undefined);
          }}
          product={productProfile}
          onLoadStarterPack={db.loadStarterPack}
          onAISaved={ai.reloadConfig}
          onHighlight={setTourHighlight}
          onNavigate={navigateTo}
        />
      )}
      {tourOpen && (
        <Onboarding
          mode="tour"
          onComplete={() => {
            setTourOpen(false);
            setTourHighlight(undefined);
          }}
          product={productProfile}
          onLoadStarterPack={db.loadStarterPack}
          onAISaved={ai.reloadConfig}
          onHighlight={setTourHighlight}
          onNavigate={navigateTo}
        />
      )}
      {showShortcuts      && <ShortcutsModal onClose={() => setShowShortcuts(false)} />}


      {/* Command palette */}
      <CommandPalette
        open={cmdkOpen}
        onClose={() => setCmdkOpen(false)}
        commands={commands}
      />

      {/* Copilot — the in-app guide */}
      <Copilot
        open={copilotOpen}
        onOpen={() => setCopilotOpen(true)}
        onClose={() => setCopilotOpen(false)}
        currentView={currentView}
        onNavigate={navigateTo}
        onAction={handleCopilotAction}
        onAskTutor={(question) => {
          handOffToTutor(question);
          setCopilotOpen(false);
        }}
      />
    </div>
    </ProgressionProvider>
  );
}
