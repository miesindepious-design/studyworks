/**
 * Student profile options — shared by signup and Settings.
 *
 * The lists used to live only inside AuthPage, so the Settings page had to
 * re-declare them (and did so inconsistently). Now both surfaces import the
 * same definitions and a profile saved in Settings looks exactly like one
 * captured at signup.
 */

export type SchoolStage = 'primary' | 'secondary' | 'university';

export const PRIMARY_CLASSES = ['Primary 1', 'Primary 2', 'Primary 3', 'Primary 4', 'Primary 5', 'Primary 6'];

export const SECONDARY_CLASSES = ['JSS 1', 'JSS 2', 'JSS 3', 'SS 1', 'SS 2', 'SS 3'];

export const UNIVERSITY_YEARS = ['Year 1', 'Year 2', 'Year 3', 'Year 4', 'Year 5', 'Postgraduate'];

export const UNIVERSITY_DEPARTMENTS = [
  'Accounting', 'Agriculture', 'Anatomy', 'Architecture', 'Banking & Finance',
  'Biochemistry', 'Biology', 'Business Administration', 'Chemistry',
  'Computer Science', 'Dentistry', 'Economics', 'Education', 'Engineering',
  'English & Literary Studies', 'Estate Management', 'History',
  'International Relations', 'Law', 'Linguistics', 'Mass Communication',
  'Mathematics', 'Medicine & Surgery', 'Microbiology', 'Nursing Science',
  'Pharmacy', 'Physics', 'Physiology', 'Political Science', 'Psychology',
  'Sociology', 'Statistics', 'Other',
];

/** Generic study level — the knob the AI tutor uses when no stage is set. */
export interface EducationLevelOption { value: string; label: string; }

export const EDUCATION_LEVELS: EducationLevelOption[] = [
  { value: 'high-school',       label: 'High School' },
  { value: 'college-freshman',  label: 'College Freshman' },
  { value: 'college-sophomore', label: 'College Sophomore' },
  { value: 'college-junior',    label: 'College Junior' },
  { value: 'college-senior',    label: 'College Senior / Final Year' },
  { value: 'university',        label: 'University' },
  { value: 'graduate',          label: 'Graduate' },
  { value: 'phd',               label: 'PhD / Research' },
];

export const SCHOOL_STAGES: { value: SchoolStage; label: string; hint: string }[] = [
  { value: 'primary',   label: 'Primary school',   hint: 'Primary 1 – Primary 6' },
  { value: 'secondary', label: 'Secondary school', hint: 'JSS 1 – SS 3' },
  { value: 'university', label: 'University',       hint: 'Year 1 – Postgraduate' },
];

/** The exact class list for a stage (empty for university). */
export function classesForStage(stage: SchoolStage | '' | null): string[] {
  if (stage === 'primary') return PRIMARY_CLASSES;
  if (stage === 'secondary') return SECONDARY_CLASSES;
  return [];
}

/**
 * Default study level implied by a school stage.
 * Mirrors the server-side derivation in server/src/routes/ai.ts.
 */
export function levelForStage(stage: SchoolStage | '' | null): string {
  if (stage === 'primary' || stage === 'secondary') return 'high-school';
  if (stage === 'university') return 'university';
  return 'university';
}

/** One-line human summary of a profile, used in the Settings preview. */
export function describeProfile(p: {
  schoolStage?: string | null;
  schoolClass?: string | null;
  universityYear?: string | null;
  department?: string | null;
}): string {
  if (p.schoolStage === 'primary' && p.schoolClass)   return `Primary school · ${p.schoolClass}`;
  if (p.schoolStage === 'secondary' && p.schoolClass) return `Secondary school · ${p.schoolClass}`;
  if (p.schoolStage === 'university' && p.universityYear) {
    return `University · ${p.universityYear}${p.department ? ` · ${p.department}` : ''}`;
  }
  if (p.department) return `${p.department}`;
  return 'Not set yet';
}

/**
 * The level and course Mia is teaching at, in one line.
 *
 * The tutor page shows this. A student who cannot see which level she is
 * assuming has no way to tell whether she is tutoring at their level or at
 * nobody's — and "she stopped tutoring at my level" is exactly the complaint
 * this makes visible and fixable.
 */
export function describeTeachingLevel(p: {
  schoolStage?: string | null;
  schoolClass?: string | null;
  universityYear?: string | null;
  department?: string | null;
  educationLevel?: string | null;
}): string {
  const base = describeProfile(p);
  const level = EDUCATION_LEVELS.find(l => l.value === p.educationLevel)?.label ?? '';
  if (!level) return base;
  if (base === 'Not set yet') return level;
  // "University · Year 2 · Computer Science" already says university; the
  // generic level label would only repeat it.
  if (base.toLowerCase().includes(level.toLowerCase())) return base;
  return `${base} · ${level}`;
}

// ── Onboarding answers ───────────────────────────────────────────────────────
// Everything the mandatory onboarding flow asks for. These are learning
// details only — never a phone number, home address, school name or age.

export type StudyGoal = 'exams' | 'understand' | 'catch-up' | 'get-ahead' | 'assignments';

export const STUDY_GOALS: { value: StudyGoal; label: string; hint: string }[] = [
  { value: 'exams',       label: 'Ace my exams',        hint: 'Prepare for tests and final exams' },
  { value: 'understand',  label: 'Understand deeply',   hint: 'Really grasp the material, not just memorise it' },
  { value: 'catch-up',    label: 'Catch up',            hint: 'Cover ground I missed or fell behind on' },
  { value: 'get-ahead',   label: 'Get ahead',           hint: 'Study ahead of the class' },
  { value: 'assignments', label: 'Keep up with work',   hint: 'Stay on top of assignments and homework' },
];

export type StudyMethod = 'flashcards' | 'practice' | 'notes' | 'tutor' | 'quizzes';

export const STUDY_METHODS: { value: StudyMethod; label: string; hint: string }[] = [
  { value: 'flashcards', label: 'Flashcards',       hint: 'Quick recall with cards' },
  { value: 'practice',   label: 'Practice questions', hint: 'Learn by answering questions' },
  { value: 'notes',      label: 'Short notes',      hint: 'Read and write summaries' },
  { value: 'tutor',      label: 'Tutor explanations', hint: 'Talk it through with Mia' },
  { value: 'quizzes',    label: 'Quizzes & games',  hint: 'Compete and test yourself' },
];

/** Minutes a day the onboarding flow offers. Kept in step with the Settings slider. */
export const STUDY_TIME_OPTIONS = [15, 30, 45, 60, 90, 120];

export const PROFILE_LIMITS = {
  maxSubjects: 8,
  maxSubjectLength: 40,
};

/** Subject chips suggested at each stage — students can always type their own. */
export const SUBJECT_SUGGESTIONS: Record<SchoolStage, string[]> = {
  primary: [
    'Mathematics', 'English', 'Basic Science', 'Social Studies',
    'Civic Education', 'Computer Studies', 'Creative Arts',
  ],
  secondary: [
    'Mathematics', 'English', 'Physics', 'Chemistry', 'Biology',
    'Economics', 'Government', 'Literature', 'Geography', 'History',
    'Agricultural Science', 'Computer Studies', 'Civic Education',
  ],
  university: [
    'Mathematics', 'Statistics', 'Physics', 'Chemistry', 'Biology',
    'Computer Science', 'Economics', 'Accounting', 'Law', 'Medicine',
    'Engineering', 'Psychology', 'Mass Communication',
  ],
};

export function formatStudyTime(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const hours = minutes / 60;
  return `${Number.isInteger(hours) ? hours : hours.toFixed(1)} hr${hours === 1 ? '' : 's'}`;
}

export interface StudentProfileAnswers {
  schoolStage?: SchoolStage | '' | null;
  schoolClass?: string | null;
  universityYear?: string | null;
  department?: string | null;
  subjects?: string[] | null;
  studyGoal?: StudyGoal | '' | null;
  dailyStudyMinutes?: number | null;
  preferredStudyMethods?: StudyMethod[] | null;
  targetExamDate?: string | null;
}

/** Mirrors the server's isStudentProfileComplete — same rules, same gate. */
export function isProfileComplete(p: StudentProfileAnswers): boolean {
  if (!p.schoolStage) return false;
  if (p.schoolStage === 'primary' || p.schoolStage === 'secondary') {
    if (!p.schoolClass) return false;
  } else if (p.schoolStage === 'university') {
    if (!p.universityYear || !p.department) return false;
  } else {
    return false;
  }
  if (!p.subjects || p.subjects.length === 0) return false;
  if (!p.studyGoal) return false;
  if (typeof p.dailyStudyMinutes !== 'number' || p.dailyStudyMinutes < 5) return false;
  if (!p.preferredStudyMethods || p.preferredStudyMethods.length === 0) return false;
  return true;
}
