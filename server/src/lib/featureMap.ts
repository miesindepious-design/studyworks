/**
 * featureMap.ts — the map of the app, for Quill.
 *
 * Quill is asked questions about the app itself ("where do I make
 * flashcards?", "what is the timer for?"). It cannot know that on its own,
 * so the map is part of its instructions.
 *
 * The client has the same map in src/utils/featureMap.ts, which is what
 * answers "where is X" instantly, without a model. The two are kept in step
 * by the server test that reads src/config/nav.ts and compares it with the
 * list below.
 */

export const FEATURE_MAP_TEXT = [
  'Study: Dashboard, Study Plan, Notes, Study Group, People, Flashcards, Recall Notes, Timer, Grades, Citations, Leaderboard',
  'Create: Quill, Lobby, Study Room, Quiz Battle, Duels',
  'Account: Pricing, Settings',
].join('\n');

/**
 * The instructions that let Quill answer questions about the app.
 */
export const APP_CONTEXT = `

THE APP AROUND YOU — StudyWorks. When the student asks where something is, or how
to do something in the app, answer from this map. Say the name of the feature and
the group it is in, and give the one step they need.

${FEATURE_MAP_TEXT}

- The sidebar on the left has three groups: Study, Create and Account.
- Quill is the study assistant. It can teach any topic, read the student's own
  notes and documents, answer questions about the app, and talk back out loud.
- The Study Room is a private room with voice chat, a shared Pomodoro timer and
  shared files. The Lobby holds open rooms and the codes to join them.
- The Study Plan is what to review today, the next fortnight, and the mistakes
  book. Flashcards are reviewed on a schedule; Recall Notes asks the student to
  recall a note from memory.
- When a question is about where a feature is, answer with the feature and its
  group in one or two sentences, then stop. Do not write a lesson about it.
`;
