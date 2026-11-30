/**
 * icons.tsx — the line-icon set for the StudyWorks shell.
 *
 * The reference design uses thin, single-weight outline icons (1.6–1.75px
 * stroke, round caps) rather than emoji, so the sidebar, topbar and stat
 * tiles all read as one coherent family. Every icon inherits `currentColor`
 * and is sized in `em` so it scales with its label.
 *
 * Usage:  <IconNotes />            → 16px default
 *         <IconNotes size={20} />   → explicit px
 */

import type { CSSProperties } from 'react';

export interface IconProps {
  size?: number;
  strokeWidth?: number;
  className?: string;
  style?: CSSProperties;
}

/**
 * The shape of an icon in this set.
 *
 * Data records hold an icon — an achievement's mark, a document kind, a
 * subject — as a *value* rather than as a glyph, so the record survives a
 * save/load round trip and the same icon can be resized at the point of
 * use. `icon: IconNotes` in a record, `<record.icon size={15} />` where it
 * is drawn.
 */
export type IconComponent = (props: IconProps) => React.ReactElement;

function Svg({ size = 18, strokeWidth = 1.7, className, style, children }: IconProps & { children: React.ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className={className}
      style={style}
    >
      {children}
    </svg>
  );
}

/* ── Navigation ─────────────────────────────────────────────────────────── */

export function IconDashboard(p: IconProps) {
  return (
    <Svg {...p}>
      <rect x="3" y="3" width="7.5" height="7.5" rx="2" />
      <rect x="13.5" y="3" width="7.5" height="7.5" rx="2" />
      <rect x="3" y="13.5" width="7.5" height="7.5" rx="2" />
      <rect x="13.5" y="13.5" width="7.5" height="7.5" rx="2" />
    </Svg>
  );
}

export function IconNotes(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
      <path d="M14 3v5h5" />
      <path d="M9 13h6M9 17h4" />
    </Svg>
  );
}

export function IconPeople(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M16 20v-1.5a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4V20" />
      <circle cx="9" cy="7" r="3.5" />
      <path d="M22 20v-1.5a4 4 0 0 0-3-3.87" />
      <path d="M16.5 3.63a4 4 0 0 1 0 7.75" />
    </Svg>
  );
}

/**
 * A folder with somebody in it — a study group: one folder, several people
 * writing in it. Distinct from IconNotes (a page) and IconPeople (a pair of
 * people with no folder in sight).
 */
export function IconCollab(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M3 8.5A2 2 0 0 1 5 6.5h4l2 2.5h8a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
      <circle cx="12" cy="13.5" r="2.2" />
      <path d="M8.6 18a3.5 3.5 0 0 1 6.8 0" />
    </Svg>
  );
}

export function IconCards(p: IconProps) {
  return (
    <Svg {...p}>
      <rect x="7" y="3" width="13" height="15" rx="2.5" />
      <path d="M4 6.5v11a3.5 3.5 0 0 0 3.5 3.5H14" />
    </Svg>
  );
}

export function IconTimer(p: IconProps) {
  return (
    <Svg {...p}>
      <circle cx="12" cy="13" r="8" />
      <path d="M12 9v4l2.5 1.5" />
      <path d="M9 2h6" />
    </Svg>
  );
}

export function IconTutor(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M12 3 2 8l10 5 10-5-10-5Z" />
      <path d="M6 10.5V16c0 1.5 2.7 3 6 3s6-1.5 6-3v-5.5" />
      <path d="M22 8v6" />
    </Svg>
  );
}

export function IconStudyRoom(p: IconProps) {
  return (
    <Svg {...p}>
      <rect x="2" y="6" width="14" height="12" rx="2.5" />
      <path d="M16 10.5 21.5 8v8L16 13.5" />
    </Svg>
  );
}

export function IconQuiz(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M7 4h10v4a5 5 0 0 1-10 0V4Z" />
      <path d="M7 6H4.5a1.5 1.5 0 0 0-1.5 1.5v1A3 3 0 0 0 6 11.5" />
      <path d="M17 6h2.5A1.5 1.5 0 0 1 21 7.5v1a3 3 0 0 1-3 3.5" />
      <path d="M12 13v3.5" />
      <path d="M8.5 20.5h7" />
      <path d="M12 16.5v4" />
    </Svg>
  );
}

export function IconLobby(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M3 20V9l9-5 9 5v11" />
      <path d="M3 20h18" />
      <path d="M9.5 20v-5.5a2.5 2.5 0 0 1 5 0V20" />
      <path d="M12 4v3.5" />
    </Svg>
  );
}

export function IconPricing(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M6 3h12l3 6-9 12L3 9l3-6Z" />
      <path d="M3 9h18M6 3l-3 6M18 3l3 6M12 21 8.5 9M12 21l3.5-12" />
    </Svg>
  );
}

export function IconSettings(p: IconProps) {
  return (
    <Svg {...p}>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.6h.09A1.65 1.65 0 0 0 10 3.09V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9v.09a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" />
    </Svg>
  );
}

/* ── Shell ───────────────────────────────────────────────────────────────── */

export function IconSearch(p: IconProps) {
  return (
    <Svg {...p}>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
    </Svg>
  );
}

export function IconBell(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M18 8a6 6 0 1 0-12 0c0 6-2 7-2 7h16s-2-1-2-7" />
      <path d="M13.7 20a2 2 0 0 1-3.4 0" />
    </Svg>
  );
}

export function IconCrown(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M3 17.5 4.5 6l4.5 4L12 4l3 6 4.5-4L21 17.5H3Z" />
      <path d="M3 20.5h18" />
    </Svg>
  );
}

/** A trophy — the leaderboard. */
export function IconTrophy(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M7 4h10v5a5 5 0 0 1-10 0V4Z" />
      <path d="M7 6H4v2a3 3 0 0 0 3 3" />
      <path d="M17 6h3v2a3 3 0 0 1-3 3" />
      <path d="M12 14v4" />
      <path d="M8.5 21h7" />
    </Svg>
  );
}

/** Crossed swords — a duel. */
export function IconDuel(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M4 4l7 7" />
      <path d="M20 4l-7 7" />
      <path d="M3 21l4-4" />
      <path d="M21 21l-4-4" />
      <path d="M11 11l2 2" />
    </Svg>
  );
}

export function IconChevronRight(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="m9 5 7 7-7 7" />
    </Svg>
  );
}

export function IconArrowRight(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M4 12h15" />
      <path d="m13 6 6 6-6 6" />
    </Svg>
  );
}

export function IconFlame(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M12 22a7 7 0 0 0 7-7c0-4.5-4-6.5-4-10 0 0-3 1.5-3 5 0 1.5-1 2-1.5 1.5S9 10 8 12c-1 2-3 2.5-3 3.5A7 7 0 0 0 12 22Z" />
    </Svg>
  );
}

export function IconMoon(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5Z" />
    </Svg>
  );
}

export function IconTarget(p: IconProps) {
  return (
    <Svg {...p}>
      <circle cx="12" cy="12" r="8.5" />
      <circle cx="12" cy="12" r="4.5" />
      <circle cx="12" cy="12" r="1" fill="currentColor" />
    </Svg>
  );
}

/** A report card — the grade tracker. */
export function IconGrades(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M6 3.75h9.5L19 7.25v13H6z" />
      <path d="M15 3.75v3.5h3.5" />
      <path d="M9.5 12.5h6M9.5 16h4" />
    </Svg>
  );
}

/** An open book with a citation marker — the bibliography. */
export function IconCitations(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M12 6.5S9.8 4.75 5.5 4.75H4v13h1.5c4.3 0 6.5 1.75 6.5 1.75" />
      <path d="M12 6.5s2.2-1.75 6.5-1.75H20v13h-1.5c-4.3 0-6.5 1.75-6.5 1.75" />
      <path d="M12 6.5v13" />
      <path d="M7 9h2.5M14.5 9H17" />
    </Svg>
  );
}

export function IconSparkles(p: IconProps) {  return (
    <Svg {...p}>
      <path d="m12 3 1.9 4.6L18.5 9.5l-4.6 1.9L12 16l-1.9-4.6L5.5 9.5l4.6-1.9L12 3Z" />
      <path d="M18.5 15.5 19.4 18l2.5.9-2.5.9-.9 2.5-.9-2.5-2.5-.9 2.5-.9.9-2.5Z" />
    </Svg>
  );
}

export function IconLock(p: IconProps) {
  return (
    <Svg {...p}>
      <rect x="4.5" y="10" width="15" height="10.5" rx="2.5" />
      <path d="M8 10V7a4 4 0 0 1 8 0v3" />
    </Svg>
  );
}

export function IconPlay(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M8 5.5v13l10-6.5-10-6.5Z" />
    </Svg>
  );
}

export function IconPause(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M9 5v14M15 5v14" />
    </Svg>
  );
}

export function IconDots(p: IconProps) {
  return (
    <Svg {...p}>
      <circle cx="6" cy="12" r="1" fill="currentColor" stroke="none" />
      <circle cx="12" cy="12" r="1" fill="currentColor" stroke="none" />
      <circle cx="18" cy="12" r="1" fill="currentColor" stroke="none" />
    </Svg>
  );
}

export function IconArrowUpRight(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M7 17 17 7" />
      <path d="M9 7h8v8" />
    </Svg>
  );
}

export function IconUpload(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M12 16V4" />
      <path d="m7.5 8.5 4.5-4.5 4.5 4.5" />
      <path d="M4 15v3.5A2.5 2.5 0 0 0 6.5 21h11a2.5 2.5 0 0 0 2.5-2.5V15" />
    </Svg>
  );
}

export function IconDownload(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M12 4v12" />
      <path d="m7.5 11.5 4.5 4.5 4.5-4.5" />
      <path d="M4 15v3.5A2.5 2.5 0 0 0 6.5 21h11a2.5 2.5 0 0 0 2.5-2.5V15" />
    </Svg>
  );
}

export function IconLogout(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M9 21H5.5A2.5 2.5 0 0 1 3 18.5v-13A2.5 2.5 0 0 1 5.5 3H9" />
      <path d="m16 16 5-4-5-4" />
      <path d="M21 12H9" />
    </Svg>
  );
}

export function IconPlus(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M12 5v14M5 12h14" />
    </Svg>
  );
}

export function IconTrash(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M4 7h16" />
      <path d="M9 7V4.5A1.5 1.5 0 0 1 10.5 3h3A1.5 1.5 0 0 1 15 4.5V7" />
      <path d="M6.5 7 7.4 19.2A2 2 0 0 0 9.4 21h5.2a2 2 0 0 0 2-1.8L17.5 7" />
    </Svg>
  );
}

export function IconShield(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M12 3 5 6v6c0 4.5 3 8 7 9 4-1 7-4.5 7-9V6l-7-3Z" />
      <path d="m9 12 2 2 4-4" />
    </Svg>
  );
}

export function IconCheck(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="m4.5 12.5 5 5 10-11" />
    </Svg>
  );
}

export function IconSpinner(p: IconProps) {  return (
    <svg
      width={p.size ?? 18}
      height={p.size ?? 18}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={p.strokeWidth ?? 2}
      strokeLinecap="round"
      aria-hidden="true"
      focusable="false"
      className={p.className}
      style={{ ...p.style, animation: 'sw-spin 900ms linear infinite' }}
    >
      <path d="M12 3a9 9 0 1 0 9 9" />
    </svg>
  );
}

/* ── Extended set ──────────────────────────────────────────────────────────
   Added so that no screen has to reach for an emoji. Emoji render as
   full-colour glyphs from whatever font the OS ships — they ignore the
   line weight of everything around them, and they are the single clearest
   signal that a layout was assembled rather than designed. Every icon
   here is the same 24-grid, the same 1.7px stroke, the same round caps
   as the set above. */

export function IconMail(p: IconProps) {
  return (
    <Svg {...p}>
      <rect x="3" y="5" width="18" height="14" rx="2.5" />
      <path d="m3.5 7 8.5 6 8.5-6" />
    </Svg>
  );
}

export function IconPalette(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M12 3a9 9 0 0 0 0 18c.9 0 1.6-.7 1.6-1.6 0-.4-.2-.8-.5-1.1-.3-.3-.4-.7-.4-1.1 0-.9.7-1.6 1.6-1.6H16a5 5 0 0 0 5-5c0-4.1-4-7.6-9-7.6Z" />
      <circle cx="7.5" cy="11.5" r="1.1" fill="currentColor" stroke="none" />
      <circle cx="10.5" cy="7.5" r="1.1" fill="currentColor" stroke="none" />
      <circle cx="15" cy="8.5" r="1.1" fill="currentColor" stroke="none" />
    </Svg>
  );
}

export function IconDevice(p: IconProps) {
  return (
    <Svg {...p}>
      <rect x="7" y="2.5" width="10" height="19" rx="2.5" />
      <path d="M10.5 18.5h3" />
    </Svg>
  );
}

export function IconKeyboard(p: IconProps) {
  return (
    <Svg {...p}>
      <rect x="2.5" y="6" width="19" height="12" rx="2.5" />
      <path d="M6 9.5h.01M9.5 9.5h.01M13 9.5h.01M16.5 9.5h.01M6 13h.01M9.5 13h.01M13 13h.01M16.5 13h.01" />
      <path d="M8 15.5h8" />
    </Svg>
  );
}

export function IconBrain(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M12 5.5a3 3 0 0 0-5.7-1.3A2.8 2.8 0 0 0 4 7.4c0 .5.1 1 .4 1.4A3 3 0 0 0 4.7 13 2.9 2.9 0 0 0 6 17.2 2.8 2.8 0 0 0 9 19a2.6 2.6 0 0 0 3-2.4" />
      <path d="M12 5.5a3 3 0 0 1 5.7-1.3A2.8 2.8 0 0 1 20 7.4c0 .5-.1 1-.4 1.4A3 3 0 0 1 19.3 13a2.9 2.9 0 0 1-1.3 4.2A2.8 2.8 0 0 1 15 19a2.6 2.6 0 0 1-3-2.4" />
      <path d="M12 5.5v11.1" />
    </Svg>
  );
}

export function IconChart(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M4 20V4" />
      <path d="M4 20h16" />
      <path d="M8 16v-4M12.5 16V7.5M17 16v-6.5" />
    </Svg>
  );
}

export function IconFolder(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M3 7.5A2.5 2.5 0 0 1 5.5 5h3.2a2 2 0 0 1 1.5.7l1.1 1.3h7.2A2.5 2.5 0 0 1 21 9.5v8A2.5 2.5 0 0 1 18.5 20h-13A2.5 2.5 0 0 1 3 17.5Z" />
    </Svg>
  );
}

export function IconLink(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M10.5 13.5a4 4 0 0 0 5.7 0l2.6-2.6a4 4 0 0 0-5.7-5.7l-1.4 1.4" />
      <path d="M13.5 10.5a4 4 0 0 0-5.7 0l-2.6 2.6a4 4 0 1 0 5.7 5.7l1.4-1.4" />
    </Svg>
  );
}

export function IconChat(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M20 14.5a2.5 2.5 0 0 1-2.5 2.5H8l-4 3.5v-3.5H6.5A2.5 2.5 0 0 1 4 14.5v-8A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5Z" />
    </Svg>
  );
}

export function IconDatabase(p: IconProps) {
  return (
    <Svg {...p}>
      <ellipse cx="12" cy="6" rx="7.5" ry="3" />
      <path d="M4.5 6v12c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3V6" />
      <path d="M4.5 12c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3" />
    </Svg>
  );
}

export function IconClock(p: IconProps) {
  return (
    <Svg {...p}>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3 1.8" />
    </Svg>
  );
}

export function IconCalendar(p: IconProps) {
  return (
    <Svg {...p}>
      <rect x="3.5" y="5" width="17" height="15.5" rx="2.5" />
      <path d="M3.5 9.5h17M8 3v4M16 3v4" />
    </Svg>
  );
}

export function IconStar(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="m12 4 2.5 5.2 5.5.8-4 3.9 1 5.6-5-2.7-5 2.7 1-5.6-4-3.9 5.5-.8Z" />
    </Svg>
  );
}

export function IconGrid(p: IconProps) {
  return (
    <Svg {...p}>
      <rect x="3.5" y="3.5" width="7" height="7" rx="1.5" />
      <rect x="13.5" y="3.5" width="7" height="7" rx="1.5" />
      <rect x="3.5" y="13.5" width="7" height="7" rx="1.5" />
      <rect x="13.5" y="13.5" width="7" height="7" rx="1.5" />
    </Svg>
  );
}

export function IconBook(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M4 5.5A2 2 0 0 1 6 3.5h13v14H6a2 2 0 0 0-2 2Z" />
      <path d="M4 17.5a2 2 0 0 1 2-2h13v5H6a2 2 0 0 1-2-2Z" />
    </Svg>
  );
}

export function IconQuestion(p: IconProps) {
  return (
    <Svg {...p}>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M9.7 9.5a2.4 2.4 0 0 1 4.6.8c0 1.6-2.3 2.2-2.3 3.7" />
      <path d="M12 17h.01" />
    </Svg>
  );
}

export function IconBulb(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M9 17.5h6M10 21h4" />
      <path d="M12 3a6 6 0 0 0-3.5 10.9V17h7v-3.1A6 6 0 0 0 12 3Z" />
    </Svg>
  );
}

export function IconLayers(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="m12 3 8.5 4.5L12 12 3.5 7.5 12 3Z" />
      <path d="m3.5 12.5 8.5 4.5 8.5-4.5" />
      <path d="m3.5 17 8.5 4.5 8.5-4.5" />
    </Svg>
  );
}

export function IconSun(p: IconProps) {
  return (
    <Svg {...p}>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2.5v2M12 19.5v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M2.5 12h2M19.5 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4" />
    </Svg>
  );
}

export function IconMonitor(p: IconProps) {
  return (
    <Svg {...p}>
      <rect x="2.5" y="4" width="19" height="13" rx="2" />
      <path d="M8.5 21h7M12 17v4" />
    </Svg>
  );
}

export function IconGem(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M6 3h12l3.5 5.5L12 21 2.5 8.5 6 3Z" />
      <path d="M2.5 8.5h19M9 3 6.8 8.5 12 21M15 3l2.2 5.5L12 21" />
    </Svg>
  );
}

export function IconRocket(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M12 3c3 1.5 4.8 4.6 4.8 8.2L15 15H9l-1.8-3.8C7.2 7.6 9 4.5 12 3Z" />
      <path d="M9 15l-2 6 4-2M15 15l2 6-4-2" />
      <circle cx="12" cy="9" r="1.6" />
    </Svg>
  );
}

export function IconScissors(p: IconProps) {
  return (
    <Svg {...p}>
      <circle cx="6" cy="6" r="2.5" />
      <circle cx="6" cy="18" r="2.5" />
      <path d="M8 7.5 20 19M20 5 8 16.5" />
    </Svg>
  );
}

export function IconSend(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M21 3 10.5 13.5" />
      <path d="M21 3 14.5 21l-4-7.5L3 9.5 21 3Z" />
    </Svg>
  );
}

/* ── Second extended set ───────────────────────────────────────────────────
   The remaining vocabulary the screens actually use. Same rules as above:
   24-grid, 1.7px stroke, round caps, no fills. Where a concept has an
   obvious geometric form (a key, a flag, a flag on a pole) the drawing
   stays literal; where it does not (a party, a medal) the shape is
   simplified to a single confident gesture rather than illustrated. */

export function IconClose(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="m6 6 12 12M18 6 6 18" />
    </Svg>
  );
}

export function IconFile(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
      <path d="M14 3v5h5M9 13h6M9 17h4" />
    </Svg>
  );
}

export function IconBot(p: IconProps) {
  return (
    <Svg {...p}>
      <rect x="4" y="8" width="16" height="12" rx="3" />
      <path d="M12 4.5V8M8.5 13h.01M15.5 13h.01M9.5 16.5h5" />
      <path d="M1.8 12.5v3M22.2 12.5v3" />
    </Svg>
  );
}

export function IconCap(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="m12 4 9 4.5-9 4.5-9-4.5L12 4Z" />
      <path d="M6.5 10.8v4.7c0 1.6 2.5 2.8 5.5 2.8s5.5-1.2 5.5-2.8v-4.7" />
      <path d="M21 8.5v5" />
    </Svg>
  );
}

export function IconPencil(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M4 20h4L19.5 8.5a2.1 2.1 0 0 0-3-3L5 17v3Z" />
      <path d="m14.5 6.5 3 3" />
    </Svg>
  );
}

export function IconParty(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="m4 20 4.5-11.5L15 15 4 20Z" />
      <path d="M14 3.5v2M19 6.5l-1.4 1.4M20.5 12H18M7.5 8 6 6.5M9 3.5 8 5" />
      <path d="M16.5 11.5c1.6 1.6 2.5 3 2.5 4a2.5 2.5 0 0 1-5 0c0-1 .9-2.4 2.5-4Z" />
    </Svg>
  );
}

export function IconEye(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" />
      <circle cx="12" cy="12" r="3" />
    </Svg>
  );
}

export function IconEyeOff(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M9.9 5.8A9.6 9.6 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a17 17 0 0 1-2.7 3.5M6.2 7.8A16.7 16.7 0 0 0 2.5 12S6 18.5 12 18.5c1 0 1.9-.2 2.7-.5" />
      <path d="M10 10a3 3 0 0 0 4 4M3 3l18 18" />
    </Svg>
  );
}

export function IconAlert(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M12 4 2.8 20h18.4L12 4Z" />
      <path d="M12 10v4.5M12 17h.01" />
    </Svg>
  );
}

export function IconImage(p: IconProps) {
  return (
    <Svg {...p}>
      <rect x="3" y="4.5" width="18" height="15" rx="2.5" />
      <circle cx="8.5" cy="9.5" r="1.6" />
      <path d="m4 17 4.5-4.5 3.5 3.5 3-2.5L20 18" />
    </Svg>
  );
}

export function IconSave(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M4 4.5h12l4 4V19a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 19V6a1.5 1.5 0 0 1 1.5-1.5Z" />
      <path d="M8 4.5v5h7v-5M7.5 20.5v-5.5h9v5.5" />
    </Svg>
  );
}

export function IconTag(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M3.5 11.2V4.5a1 1 0 0 1 1-1h6.7a1 1 0 0 1 .7.3l8.3 8.3a1 1 0 0 1 0 1.4l-6.7 6.7a1 1 0 0 1-1.4 0L3.8 11.9a1 1 0 0 1-.3-.7Z" />
      <circle cx="8" cy="8" r="1.4" />
    </Svg>
  );
}

export function IconGift(p: IconProps) {
  return (
    <Svg {...p}>
      <rect x="3.5" y="9" width="17" height="11.5" rx="1.5" />
      <path d="M2.5 9h19M12 9v11.5" />
      <path d="M12 9S9.5 3.5 7 4.5s0 4.5 5 4.5Zm0 0s2.5-5.5 5-4.5-.2 4.5-5 4.5Z" />
    </Svg>
  );
}

export function IconCheckSquare(p: IconProps) {
  return (
    <Svg {...p}>
      <rect x="3.5" y="3.5" width="17" height="17" rx="2.5" />
      <path d="m7.5 12 3 3 6-6.5" />
    </Svg>
  );
}

export function IconCheckbox(p: IconProps) {
  return (
    <Svg {...p}>
      <rect x="3.5" y="3.5" width="17" height="17" rx="2.5" />
    </Svg>
  );
}

export function IconGlobe(p: IconProps) {
  return (
    <Svg {...p}>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M3.5 12h17M12 3.5c2.2 2.4 3.4 5.4 3.4 8.5s-1.2 6.1-3.4 8.5c-2.2-2.4-3.4-5.4-3.4-8.5S9.8 5.9 12 3.5Z" />
    </Svg>
  );
}

export function IconKey(p: IconProps) {
  return (
    <Svg {...p}>
      <circle cx="8" cy="8" r="4.5" />
      <path d="m11.2 11.2 8.3 8.3M16 16.5l2-2M14 14.5l2-2" />
    </Svg>
  );
}

export function IconPaperclip(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M20 11.5 12 19.5a5 5 0 0 1-7-7l8.5-8.5a3.4 3.4 0 0 1 4.8 4.8L9.8 17.3a1.8 1.8 0 0 1-2.5-2.5l7.8-7.8" />
    </Svg>
  );
}

export function IconCloud(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M7 18.5A4 4 0 0 1 7.3 10.6a5.5 5.5 0 0 1 10.5 1.6A3.5 3.5 0 0 1 17.5 18.5Z" />
    </Svg>
  );
}

export function IconMenu(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M3.5 7h17M3.5 12h17M3.5 17h17" />
    </Svg>
  );
}

export function IconClipboard(p: IconProps) {
  return (
    <Svg {...p}>
      <rect x="5" y="4.5" width="14" height="16" rx="2" />
      <path d="M9 4.5V3.5h6v1M9 10h6M9 14h6M9 18h3" />
    </Svg>
  );
}

export function IconBookmark(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M6 4.5h12v16l-6-4-6 4v-16Z" />
    </Svg>
  );
}

export function IconRefresh(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M20 11a8 8 0 0 0-13.7-4.7L3.5 9" />
      <path d="M3.5 4.5V9H8" />
      <path d="M4 13a8 8 0 0 0 13.7 4.7l2.8-2.7" />
      <path d="M20.5 19.5V15H16" />
    </Svg>
  );
}

export function IconCompass(p: IconProps) {
  return (
    <Svg {...p}>
      <circle cx="12" cy="12" r="8.5" />
      <path d="m15.5 8.5-2 5-5 2 2-5 5-2Z" />
    </Svg>
  );
}

export function IconFlag(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M5.5 21V4M5.5 4.5h11l-2 3.5 2 3.5h-11" />
    </Svg>
  );
}

export function IconTree(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M12 3 6 11h3l-4 6h5v4h4v-4h5l-4-6h3L12 3Z" />
    </Svg>
  );
}

export function IconPrinter(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M7 9V3.5h10V9" />
      <rect x="3.5" y="9" width="17" height="7.5" rx="2" />
      <path d="M7 14h10v6.5H7z" />
    </Svg>
  );
}

export function IconTrendUp(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="m3 16.5 6-6 4 4 8-8" />
      <path d="M15 6.5h6v6" />
    </Svg>
  );
}

export function IconInbox(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M3.5 13.5h4l1.5 3h6l1.5-3h4" />
      <path d="M5.8 5h12.4l2.3 8.5V19a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 19v-5.5L5.8 5Z" />
    </Svg>
  );
}

export function IconFlask(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M9.5 3v6.5L4.5 18a2 2 0 0 0 1.7 3h11.6a2 2 0 0 0 1.7-3l-5-8.5V3" />
      <path d="M8 3h8M7.5 14h9" />
    </Svg>
  );
}

export function IconVolume(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M4 9.5h3L12 5v14l-5-4.5H4v-5Z" />
      <path d="M16 9a4 4 0 0 1 0 6M18.5 6.5a7.5 7.5 0 0 1 0 11" />
    </Svg>
  );
}

export function IconVolumeOff(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M4 9.5h3L12 5v14l-5-4.5H4v-5Z" />
      <path d="m16 9.5 5 5M21 9.5l-5 5" />
    </Svg>
  );
}

export function IconMute(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M4 9.5h3L12 5v14l-5-4.5H4v-5Z" />
      <path d="m16 9.5 5 5M21 9.5l-5 5" />
      <path d="M16 5v.01" />
    </Svg>
  );
}

export function IconCoffee(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M4 8h13v6a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5V8Z" />
      <path d="M17 9.5h1.5a2.5 2.5 0 0 1 0 5H17" />
      <path d="M7 3v2M11 3v2" />
    </Svg>
  );
}

export function IconMic(p: IconProps) {
  return (
    <Svg {...p}>
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3" />
    </Svg>
  );
}

export function IconMicroscope(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M9.5 4h4l1.5 8H8L9.5 4Z" />
      <path d="M8 12h7a4 4 0 0 1 0 8H8a4 4 0 0 1 0-8Z" />
      <path d="M14 15h5M6 20h12" />
    </Svg>
  );
}

export function IconPlug(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M9 3v5M15 3v5" />
      <path d="M6.5 8h11v3.5a5.5 5.5 0 0 1-11 0V8Z" />
      <path d="M12 17v4" />
    </Svg>
  );
}

export function IconPackage(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="m12 3 8 4v10l-8 4-8-4V7l8-4Z" />
      <path d="M4 7l8 4 8-4M12 11v10" />
    </Svg>
  );
}

export function IconType(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M4 6.5V4.5h16v2" />
      <path d="M12 4.5v15M9 19.5h6" />
    </Svg>
  );
}

export function IconMedal(p: IconProps) {
  return (
    <Svg {...p}>
      <circle cx="12" cy="15" r="5.5" />
      <path d="m8.5 10.5-3-7h5l2 4M15.5 10.5l3-7h-5l-2 4M12 12.5l.9 1.8 2 .3-1.4 1.4.3 2-1.8-1-1.8 1 .3-2-1.4-1.4 2-.3.9-1.8Z" />
    </Svg>
  );
}

export function IconMegaphone(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M3.5 10v4a1.5 1.5 0 0 0 1.5 1.5H7l1 5h3l-1-5 9 3.5V6L10 9.5H5a1.5 1.5 0 0 0-1.5 1.5Z" />
    </Svg>
  );
}

export function IconBriefcase(p: IconProps) {
  return (
    <Svg {...p}>
      <rect x="3" y="7.5" width="18" height="12.5" rx="2" />
      <path d="M8.5 7.5V5.5A1.5 1.5 0 0 1 10 4h4a1.5 1.5 0 0 1 1.5 1.5v2M3 12.5h18" />
    </Svg>
  );
}

export function IconCamera(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M3.5 8.5h3l1.5-2.5h8l1.5 2.5h3v10h-17v-10Z" />
      <circle cx="12" cy="13" r="3.5" />
    </Svg>
  );
}

export function IconBan(p: IconProps) {
  return (
    <Svg {...p}>
      <circle cx="12" cy="12" r="8.5" />
      <path d="m6 6 12 12" />
    </Svg>
  );
}

export function IconMouse(p: IconProps) {
  return (
    <Svg {...p}>
      <rect x="6.5" y="3" width="11" height="18" rx="5.5" />
      <path d="M12 7v3.5" />
    </Svg>
  );
}

export function IconPhone(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M6.5 3.5h3l1.5 4-2 1.5a11 11 0 0 0 6 6l1.5-2 4 1.5v3a2 2 0 0 1-2.2 2A16.5 16.5 0 0 1 4.5 5.7a2 2 0 0 1 2-2.2Z" />
    </Svg>
  );
}

export function IconMusic(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M9 18V6l10-2v12" />
      <circle cx="6.5" cy="18" r="2.5" />
      <circle cx="16.5" cy="16" r="2.5" />
    </Svg>
  );
}

export function IconHandshake(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="m3 11.5 3.5-3.5 3 1 3-1.5 3 1 3-1L21 11" />
      <path d="m8 14 2.5 2.5a1.5 1.5 0 0 0 2.1 0l1.4-1.4 1.4 1.4a1.5 1.5 0 0 0 2.1-2.1L15 12" />
      <path d="M3 11.5v4l3 3M21 11.5v4l-3 3" />
    </Svg>
  );
}

/* The four recall ratings. Faces are hard to draw legibly at 14px, so these
   are drawn as a circle with a mouth — the expression carries the meaning,
   the eyes stay out of the way. */
export function IconFaceSad(p: IconProps) {
  return (
    <Svg {...p}>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M8 16.5a4.5 4.5 0 0 1 8 0" />
    </Svg>
  );
}

export function IconFaceMeh(p: IconProps) {
  return (
    <Svg {...p}>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M8.5 15.5h7" />
    </Svg>
  );
}

export function IconFaceSmile(p: IconProps) {
  return (
    <Svg {...p}>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M8 15a4.5 4.5 0 0 0 8 0" />
    </Svg>
  );
}

export function IconFace(p: IconProps) {
  return (
    <Svg {...p}>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M8.5 9.5h.01M15.5 9.5h.01" />
      <path d="M8 15a4.5 4.5 0 0 0 8 0" />
    </Svg>
  );
}

/* ── Third extended set ────────────────────────────────────────────────────
   The last few: focus, full-screen, disclosure, media, and the handful of
   objects that had no counterpart in the sets above. */

export function IconFocus(p: IconProps) {
  return (
    <Svg {...p}>
      <circle cx="12" cy="12" r="8.5" />
      <circle cx="12" cy="12" r="3.5" />
      <circle cx="12" cy="12" r="1" fill="currentColor" stroke="none" />
    </Svg>
  );
}

export function IconMaximize(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M9 4.5H4.5V9M15 4.5h4.5V9M15 19.5h4.5V15M9 19.5H4.5V15" />
    </Svg>
  );
}

export function IconVideo(p: IconProps) {
  return (
    <Svg {...p}>
      <rect x="2.5" y="6" width="13" height="12" rx="2.5" />
      <path d="m15.5 10.5 6-3.5v10l-6-3.5" />
    </Svg>
  );
}

export function IconGame(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M7.5 8h9a4.5 4.5 0 0 1 4.4 5.5l-.5 2.6a2.5 2.5 0 0 1-4.5 1.1L14.5 15h-5l-1.4 2.2a2.5 2.5 0 0 1-4.5-1.1l-.5-2.6A4.5 4.5 0 0 1 7.5 8Z" />
      <path d="M7 11v2.5M5.8 12.2h2.4M15.5 11.5h.01M17.5 13.2h.01" />
    </Svg>
  );
}

export function IconRuler(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="m3 15 12-12 6 6-12 12-6-6Z" />
      <path d="m7.5 10.5 2 2M10.5 7.5l2 2M13.5 4.5l2 2" />
    </Svg>
  );
}

export function IconChevronDown(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="m6 9.5 6 6 6-6" />
    </Svg>
  );
}

export function IconChevronUp(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="m6 14.5 6-6 6 6" />
    </Svg>
  );
}

export function IconPen(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="m12 19 7-7-6-6-7 7-1 7 7-1Z" />
      <path d="m13.5 6.5 4 4" />
    </Svg>
  );
}

export function IconScroll(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M6 4.5h12a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-11a2 2 0 0 1 2-2Z" />
      <path d="M6 4.5a2 2 0 0 1 2 2v13a2 2 0 0 0 2 2M9 9h7M9 13h7" />
    </Svg>
  );
}

export function IconDotsVertical(p: IconProps) {
  return (
    <Svg {...p}>
      <circle cx="12" cy="6" r="1.2" fill="currentColor" stroke="none" />
      <circle cx="12" cy="12" r="1.2" fill="currentColor" stroke="none" />
      <circle cx="12" cy="18" r="1.2" fill="currentColor" stroke="none" />
    </Svg>
  );
}
