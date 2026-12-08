import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { logger } from 'hono/logger';
import { secureHeaders } from 'hono/secure-headers';

import { TRUSTED_ORIGINS } from './lib/origins.js';

import { authRouter } from './routes/auth.js';
import { desktopAuthRouter } from './routes/desktopAuth.js';
import { notesRouter } from './routes/notes.js';
import { contactsRouter } from './routes/contacts.js';
import { flashcardsRouter } from './routes/flashcards.js';
import { foldersRouter } from './routes/folders.js';
import { practiceRouter } from './routes/practice.js';
import { searchRouter } from './routes/search.js';
import { syncRouter } from './routes/sync.js';
import { stripeRouter } from './routes/stripe.js';
import { paystackRouter } from './routes/paystack.js';
import { aiRouter } from './routes/ai.js';
import { attachmentsRouter } from './routes/attachments.js';
import { streakRouter } from './routes/streak.js';
import { unfurlRouter } from './routes/unfurl.js';
import { sharesRouter } from './routes/shares.js';
import { supportRouter } from './routes/support.js';
import { emailSaveRouter, inboundEmailRouter } from './routes/emailSave.js';
import { gameRouter } from './routes/game.js';
import { studyRoomRouter } from './routes/studyRoom.js';
import { lobbyRouter } from './routes/lobby.js';
import { roomFilesRouter } from './routes/roomFiles.js';
import { adminRouter } from './routes/admin.js';
import { progressionRouter } from './routes/progression.js';
import { duelsRouter } from './routes/duels.js';
import { examsRouter } from './routes/exams.js';
import { gradesRouter } from './routes/grades.js';
import { citationsRouter } from './routes/citations.js';
import { collabRouter } from './routes/collab.js';
import { digestRouter } from './routes/digest.js';

export const app = new Hono();

// ── Middleware ────────────────────────────────────────────────────────────────
app.use('*', logger());
app.use('*', secureHeaders());
app.use('*', cors({
  // One list, shared with Better Auth's trustedOrigins — see lib/origins.ts.
  // When the two lists drifted, the desktop app's sign-in broke in two
  // different ways depending on which gate rejected it first.
  origin:      TRUSTED_ORIGINS,
  credentials: true,
  allowHeaders:  ['Content-Type', 'Authorization'],
  allowMethods:  ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
}));

// ── Health check ──────────────────────────────────────────────────────────────
// Registered at both /health (direct hosting) and /api/health (Vercel, whose
// rewrites only forward /api/* and /auth/* here).
app.get('/health',    c => c.json({ status: 'ok', timestamp: new Date().toISOString() }));
app.get('/api/health', c => c.json({ status: 'ok', timestamp: new Date().toISOString() }));

// ── Routes ────────────────────────────────────────────────────────────────────
app.route('/auth',      authRouter);
app.route('/api/desktop-auth', desktopAuthRouter);
app.route('/api/notes',     notesRouter);
app.route('/api/contacts',  contactsRouter);
app.route('/api/flashcards',flashcardsRouter);
app.route('/api/folders',   foldersRouter);
app.route('/api/practice',  practiceRouter);
app.route('/api/search',    searchRouter);
app.route('/api/sync',      syncRouter);
app.route('/api/stripe',    stripeRouter);
app.route('/api/paystack',  paystackRouter);
app.route('/api/ai',        aiRouter);
app.route('/api/attachments', attachmentsRouter);

// Phase 2
app.route('/api/streak',       streakRouter);
app.route('/api/unfurl',       unfurlRouter);
app.route('/api/shares',       sharesRouter);
app.route('/api/support',      supportRouter);
app.route('/api/email-save',   emailSaveRouter);
app.route('/api/inbound-email', inboundEmailRouter);

// Phase 3: multiplayer quiz
app.route('/api/game',    gameRouter);
app.route('/api/study-room', studyRoomRouter);

// Phase 4: lobby — the shareable front door to a live session
app.route('/api/lobby',   lobbyRouter);
// Phase 6: the group's shared study files, dropped into that lobby
app.route('/api/lobby',   roomFilesRouter);

// Phase 5: progression (XP, quests, achievements, season), duels and exams
app.route('/api/progression', progressionRouter);
app.route('/api/duels',       duelsRouter);
app.route('/api/exams',       examsRouter);
app.route('/api/grades',      gradesRouter);
app.route('/api/citations',   citationsRouter);
app.route('/api/collab',      collabRouter);
app.route('/api/digest',     digestRouter);

// Admin
app.route('/api/admin', adminRouter);

// ── Desktop app auto-updater manifest ────────────────────────────────────────
// Served from the API so it works even with a private GitHub repo.
// The updater in tauri.conf.json points here.
app.get('/api/releases/latest', c => {
  return c.json({
    version: '0.2.26',
    notes: "The wake word now runs on your device. Two small models recognise 'Hi Quill' and 'Hi Tutor' locally, so the microphone no longer records and sends everything it hears — only the few seconds around a real wake word are transcribed, and a quiet room costs nothing. 'Hey Quill' works as well as 'Hi Quill'. If the models cannot load, the app falls back to transcribing and the microphone keeps working. This build also carries the microphone fix from 0.2.25, which was never published: transcriptions had never left the desktop app, so neither wake word was heard at all. Spoken questions keep their numbers, punctuation and wording, a new wake word stops the previous answer at once, and the button shows when the microphone is blocked and offers a retry.",
    pub_date: "2026-12-08T07:26:34Z",
    platforms: {
      'windows-x86_64': {
        signature: "dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZSBmcm9tIHRhdXJpIHNlY3JldCBrZXkKUlVRdTU5SG1nUTkrLy94U0I1MG9xRlcySm04TldpeU9XTldMaTRhUVpLWFBiZ245SUZpRTdWT2hsWWFDdWxQcHBmb2lqUExIbWEvWDM2eTV5Y2FIWTJzSXdrckRBbWZPU0E0PQp0cnVzdGVkIGNvbW1lbnQ6IHRpbWVzdGFtcDoxNzk2NzE0Nzk0CWZpbGU6U3R1ZHlXb3Jrc18wLjIuMjZfeDY0LXNldHVwLmV4ZQl2ZXJzaW9uOjAuMi4yNgpob3lQN083dWJZeXhoVFRMYWpZU3hUbXpoSFNTMmFiVkxuT0V0UTRPdXVodGVGT1o1NVJGODRSS0cwM3hyR2ZPeWx2SWdOTjRMcE5qOHlUemRVaXBCUT09Cg==",
        url: 'https://github.com/miesindepious-design/studyworks/releases/download/v0.2.26/StudyWorks_0.2.26_x64-setup.exe',
      },
    },
  });
});

// ── 404 ────────────────────────────────────────────────────────────────────────
app.notFound(c => c.json({ error: 'Not found' }, 404));
app.onError((err, c) => {
  console.error(err);
  return c.json({ error: 'Internal server error' }, 500);
});

export type AppType = typeof app;