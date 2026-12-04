/**
 * welcome.ts — what a new account is shown.
 *
 * The tour is a rundown, not a sales pitch: one screen per group of
 * features, saying in a sentence what each one is for and where to find
 * it. The wording is deliberately plain — the same voice the app uses in
 * its empty states.
 */
import type { ComponentType } from 'react';

import {
  IconCalendar, IconCards, IconChart, IconChat, IconClock, IconCollab,
  IconDashboard, IconDuel, IconFolder, IconGrades, IconLobby, IconNotes,
  IconPeople, IconPricing, IconQuiz, IconRocket, IconSearch, IconSettings,
  IconSparkles, IconStar, IconStudyRoom, IconTarget, IconTimer, IconTrophy,
  IconTutor,
  type IconProps,
} from '../components/icons';
import type { View } from './nav';

export interface WelcomeChip {
  icon: ComponentType<IconProps>;
  label: string;
}

export interface WelcomeStep {
  id: string;
  /** The feature's name. */
  title: string;
  /** What it is for, in one or two sentences. */
  body: string;
  /** The icon shown beside it. */
  icon: ComponentType<IconProps>;
  /** The features this screen is about. */
  chips: WelcomeChip[];
  /** The sidebar entry this step is about — it is pointed out as you read. */
  view?: View;
  /** Where to find it, for the steps that cover more than one entry. */
  where?: string;
  /** A line that saves a newcomer from a common stumble. */
  note?: string;
}

export const WELCOME_STEPS: WelcomeStep[] = [
  {
    id: 'welcome',
    title: 'Welcome to StudyWorks',
    body:
      'Everything you need to study — on your own or with other people — is in the sidebar. ' +
      'This tour walks through what each part is for. You can skip it and find it all again in Settings.',
    icon: IconSparkles,
    chips: [
      { icon: IconNotes, label: 'Your notes' },
      { icon: IconTutor, label: 'AI tutor' },
      { icon: IconStudyRoom, label: 'Study with others' },
    ],
  },
  {
    id: 'dashboard',
    title: 'Dashboard',
    body:
      'The one thing to do next, the subjects you are working on, and how far you have come this week.',
    icon: IconDashboard,
    chips: [
      { icon: IconChart, label: 'This week' },
      { icon: IconTarget, label: 'Your subjects' },
    ],
    view: 'dashboard',
  },
  {
    id: 'plan',
    title: 'Study Plan',
    body:
      'What to study right now, in one list and one order — the cards, questions and notes that are due, ' +
      'with the ones that need attention first at the top.',
    icon: IconTarget,
    chips: [
      { icon: IconTarget, label: 'Today\u2019s plan' },
      { icon: IconCalendar, label: 'Next fortnight' },
      { icon: IconStar, label: 'Mistakes book' },
    ],
    view: 'plan',
    note: 'The plan fills itself in as you make cards and questions.',
  },
  {
    id: 'notes',
    title: 'Notes',
    body:
      'Your knowledge base. Write notes, file them by subject, and let the AI tutor and the quiz builder read them.',
    icon: IconNotes,
    chips: [
      { icon: IconFolder, label: 'Subjects' },
      { icon: IconSearch, label: 'Full-text search' },
      { icon: IconSparkles, label: 'AI summaries' },
    ],
    view: 'notes',
  },
  {
    id: 'people',
    title: 'Study Group and People',
    body:
      'Notes you share with the group — everyone writes in the same place. ' +
      'People keeps your classmates and professors, with a reminder to catch up.',
    icon: IconCollab,
    chips: [
      { icon: IconCollab, label: 'Shared notes' },
      { icon: IconPeople, label: 'Contacts' },
      { icon: IconClock, label: 'Reminders' },
    ],
    view: 'collab',
    where: 'Study Group and People are in the sidebar under Study',
  },
  {
    id: 'flashcards',
    title: 'Flashcards and Recall Notes',
    body:
      'Make cards from anything and review them on a schedule, so you are asked what you are about to forget. ' +
      'Recall Notes does the same for your notes: it asks you to recall one from memory, then shows it.',
    icon: IconCards,
    chips: [
      { icon: IconCards, label: 'Spaced repetition' },
      { icon: IconChat, label: 'Recall from memory' },
    ],
    view: 'flashcards',
    where: 'Flashcards and Recall Notes are side by side in the sidebar',
    note: 'Cards you have not seen for a while come up first.',
  },
  {
    id: 'timer',
    title: 'Timer',
    body:
      'A focus session with a break after it. It keeps track of how long you actually worked.',
    icon: IconTimer,
    chips: [
      { icon: IconTimer, label: 'Focus sessions' },
      { icon: IconChart, label: 'Time studied' },
    ],
    view: 'timer',
  },
  {
    id: 'grades',
    title: 'Grades, citations and the leaderboard',
    body:
      'Grades shows what you need for the grade you are aiming for. Citations keeps your sources in order. ' +
      'The leaderboard shows how you are doing against everyone else.',
    icon: IconGrades,
    chips: [
      { icon: IconGrades, label: 'What you need' },
      { icon: IconFolder, label: 'Your sources' },
      { icon: IconTrophy, label: 'Where you stand' },
    ],
    view: 'grades',
    where: 'Grades, Citations and Leaderboard are side by side in the sidebar',
  },
  {
    id: 'tutor',
    title: 'Quill',
    body:
      'Ask anything and get an answer that teaches rather than tells. It knows your year and subject, it reads your own notes, and it can talk back to you.',
    icon: IconTutor,
    chips: [
      { icon: IconTutor, label: 'Socratic tutor' },
      { icon: IconChat, label: 'Reads your notes' },
      { icon: IconRocket, label: 'Your year and subject' },
    ],
    view: 'tutor',
    note: 'It can talk back to you too — press the microphone in the tutor.',
  },
  {
    id: 'notemaker',
    title: 'Note maker',
    body:
      'The other half of the tutor: give it a topic or a document and it writes the notes properly, ' +
      'with the formulas, the examples and the exam traps — ready to save as Word, a PDF or a slide deck.',
    icon: IconNotes,
    chips: [
      { icon: IconNotes, label: 'Exam-ready notes' },
      { icon: IconFolder, label: 'From a document' },
      { icon: IconTarget, label: 'Word, PDF or slides' },
    ],
    view: 'noteMaker',
    where: 'The Note maker is in the sidebar under Create, next to Quill',
  },
  {
    id: 'studyroom',
    title: 'Study Room',
    body:
      'A private room for you and the people you invite. Talk over voice chat, run a Pomodoro together and share the material you are studying.',
    icon: IconStudyRoom,
    chips: [
      { icon: IconStudyRoom, label: 'Voice chat' },
      { icon: IconTimer, label: 'Shared timer' },
      { icon: IconFolder, label: 'Shared material' },
    ],
    view: 'studyRoom',
    note: 'Share the six-digit code — anyone who enters it lands in your room.',
  },
  {
    id: 'lobby',
    title: 'Lobby',
    body:
      'The rooms other people have open, and the codes you need to join one.',
    icon: IconLobby,
    chips: [
      { icon: IconLobby, label: 'Open rooms' },
      { icon: IconQuiz, label: 'Join by code' },
    ],
    view: 'lobby',
  },
  {
    id: 'multiplayer',
    title: 'Quiz Battle and Duels',
    body:
      'Quiz your classmates in real time, or go head to head with one person on the same material.',
    icon: IconQuiz,
    chips: [
      { icon: IconQuiz, label: 'Live quiz' },
      { icon: IconDuel, label: 'One on one' },
    ],
    view: 'multiplayer',
    where: 'Quiz Battle and Duels are in the sidebar under Create',
    note: 'Both need someone else in the room.',
  },
  {
    id: 'account',
    title: 'Pricing and Settings',
    body:
      'Pricing is your plan. Settings is your profile, your accent colour, your AI key and your keyboard shortcuts.',
    icon: IconSettings,
    chips: [
      { icon: IconPricing, label: 'Your plan' },
      { icon: IconSettings, label: 'Profile and shortcuts' },
    ],
    view: 'settings',
    where: 'Pricing and Settings are under Account in the sidebar',
    note: 'You can take this tour again from Settings.',
  },
  {
    id: 'start',
    title: 'Where to start',
    body:
      'Add one exam to the Study Plan, write one note, then make a flashcard from it. ' +
      'That is enough to get the app working for you.',
    icon: IconTrophy,
    chips: [
      { icon: IconTarget, label: 'Add an exam' },
      { icon: IconNotes, label: 'Write a note' },
      { icon: IconCards, label: 'Make a card' },
    ],
  },
];
