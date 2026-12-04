/**
 * nav.ts — the app's navigation model.
 *
 * The sidebar renders `NAV_GROUPS`; `NAV_ITEMS` remains a flat list for
 * anything that needs to look a view up by id (command palette, shortcuts,
 * deep links).
 */
import type { ComponentType } from 'react';
import {
  IconDashboard, IconNotes, IconPeople, IconCards, IconTimer,
  IconTutor, IconStudyRoom, IconQuiz, IconLobby, IconPricing, IconSettings,
  IconTrophy, IconDuel, IconTarget, IconGrades, IconCitations, IconCollab,
  IconNotes as IconRecall,
  type IconProps,
} from '../components/icons';

export type View =
  | 'dashboard' | 'notes' | 'contacts' | 'flashcards' | 'pricing' | 'settings'
  | 'multiplayer' | 'studyRoom' | 'tutor' | 'noteMaker' | 'timer' | 'admin' | 'lobby'
  | 'leaderboard' | 'duel' | 'plan' | 'recall' | 'grades' | 'citations' | 'collab';

export interface NavItem {
  view: View;
  label: string;
  icon: ComponentType<IconProps>;
  /** Shows a live count next to the label (e.g. notes count). */
  count?: number;
  /** Draws attention with the accent colour even when inactive. */
  highlight?: boolean;
}

export interface NavGroup {
  label: string;
  items: NavItem[];
}

export const NAV_GROUPS: NavGroup[] = [
  {
    label: 'Study',
    items: [
      { view: 'dashboard',   label: 'Dashboard',   icon: IconDashboard },
      { view: 'plan',        label: 'Study Plan',  icon: IconTarget },
      { view: 'notes',       label: 'Notes',       icon: IconNotes },
      { view: 'collab',      label: 'Study Group', icon: IconCollab },
      { view: 'contacts',    label: 'People',      icon: IconPeople },
      { view: 'flashcards',  label: 'Flashcards',  icon: IconCards },
      { view: 'recall',      label: 'Recall Notes', icon: IconRecall },
      { view: 'timer',       label: 'Timer',       icon: IconTimer },
      { view: 'grades',      label: 'Grades',      icon: IconGrades },
      { view: 'citations',   label: 'Citations',   icon: IconCitations },
      { view: 'leaderboard', label: 'Leaderboard', icon: IconTrophy },
    ],
  },
  {
    label: 'Create',
    items: [
      { view: 'tutor',       label: 'Quill',       icon: IconTutor },
      { view: 'noteMaker',   label: 'Note maker',  icon: IconNotes },
      { view: 'lobby',       label: 'Lobby',       icon: IconLobby },
      { view: 'studyRoom',   label: 'Study Room',  icon: IconStudyRoom },
      { view: 'multiplayer', label: 'Quiz Battle', icon: IconQuiz },
      { view: 'duel',        label: 'Duels',       icon: IconDuel },
    ],
  },
  {
    label: 'Account',
    items: [
      { view: 'pricing',     label: 'Pricing',     icon: IconPricing },
      { view: 'settings',    label: 'Settings',    icon: IconSettings },
    ],
  },
];

/** Flat list of every navigable view (admin excluded — it is contextual). */
export const NAV_ITEMS: NavItem[] = NAV_GROUPS.flatMap(g => g.items);

export const PAGE_TITLES: Record<View, string> = {
  dashboard:   'Dashboard',
  plan:        'Study Plan',
  notes:       'Notes & Knowledge Base',
  collab:      'Study Group',
  contacts:    'People & Reminders',
  flashcards:  'Flashcards',
  recall:      'Recall Notes',
  pricing:     'Pricing',
  tutor:       'Quill',
  noteMaker:   'Note maker',
  multiplayer: 'Quiz Battle',
  studyRoom:   'Study Room',
  lobby:       'Lobby',
  timer:       'Study Timer',
  grades:      'Grades',
  citations:   'Citations',
  leaderboard: 'Leaderboard',
  duel:        'Duels',
  settings:    'Settings',
  admin:       'Admin Dashboard',
};
