/**
 * Student profile → prompt context.
 *
 * The signup flow captures the student's exact education stage (primary /
 * secondary class or university year) and, at university, the course they are
 * studying. AI features (tutor, flashcards, quiz battles, the room copilot)
 * use this helper to tailor vocabulary, depth, curriculum coverage and exam
 * style to that exact level and course.
 *
 * The phrases here carry **no article**: "university student in Year 2
 * studying Computer Science", not "a university student…". Callers put the
 * article where the sentence wants it, through `studentAudience` or
 * `levelAudience`. That split is not cosmetic — the prompts used to build
 * "exam notes for a a university student in Year 2 studying Computer Science
 * student", and a phrase that reads like a typo is a phrase the model reads
 * less carefully.
 */

/**
 * How each study level reads inside a sentence.
 *
 * These are the values the level dropdown stores. "PhD" is the one that
 * needs care: "a PhD student" is not how anyone says it.
 */
const LEVEL_NOUNS: Record<string, string> = {
  'high-school':       'high school student',
  'college-freshman':  'first-year college student',
  'college-sophomore': 'second-year college student',
  'college-junior':    'third-year college student',
  'college-senior':    'final-year college student',
  'university':        'university student',
  'graduate':          'graduate student',
  'phd':               'PhD researcher',
  'college':           'college student',
};

export interface StudentProfileUser {
  schoolStage?:    string | null;
  schoolClass?:    string | null;
  universityYear?: string | null;
  department?:     string | null;
  educationLevel?: string | null;
}

/**
 * The student's level and course as one phrase, article included.
 *
 * "a university student in Year 2 studying Computer Science".
 */
export function studentAudience(bits: string[]): string {
  if (!bits.length) return '';
  return `a ${bits.join(', ')}`;
}

/**
 * The audience for a level value on its own — "a first-year college student".
 *
 * Used when the student has a level but no captured class, year or course.
 */
export function levelAudience(level: string | null | undefined): string {
  const key = (level ?? '').trim();
  if (!key) return 'a college student';
  return `a ${LEVEL_NOUNS[key] ?? `${key} student`}`;
}

/**
 * The student's level and course, as separate pieces.
 *
 * The exact class/year captured at signup is more specific than the generic
 * level dropdown, so it wins when both exist. Empty when nothing is known.
 */
export function studentProfileBits(user: StudentProfileUser): string[] {
  const bits: string[] = [];

  if (user.schoolStage === 'primary' && user.schoolClass) {
    bits.push(`primary school pupil in ${user.schoolClass}`);
    return bits;
  }
  if (user.schoolStage === 'secondary' && user.schoolClass) {
    bits.push(`secondary school student in ${user.schoolClass}`);
    return bits;
  }
  if (user.schoolStage === 'university') {
    const year = user.universityYear ? ` in ${user.universityYear}` : '';
    const dept = user.department ? ` studying ${user.department}` : '';
    // A university student with only a course of study is still a university
    // student; the old chain dropped the stage and called them a plain
    // "Computer Science student", which lost the year they are in.
    if (year || dept) {
      bits.push(`university student${year}${dept}`);
      return bits;
    }
  }
  if (user.department) {
    bits.push(`${user.department} student`);
    return bits;
  }
  if (user.educationLevel) {
    const key = user.educationLevel.trim();
    bits.push(LEVEL_NOUNS[key] ?? `${key} student`);
  }
  return bits;
}

/**
 * Appended to a system prompt to make generation level-aware.
 * Empty string when the student has no profile captured.
 */
export function studentPromptContext(bits: string[]): string {
  if (bits.length === 0) return '';
  const audience = studentAudience(bits);
  return ` The student you are creating this content for is ${audience}. Tailor vocabulary, depth, curriculum coverage, examples and exam style to that exact class, year and course of study (align with what is taught at that stage, not above it).`;
}

/**
 * The same rider, for prompts that are a conversation rather than a document.
 *
 * "You are creating this content for" is wrong when Mia is talking to the
 * student, and the wording matters: the tutor has to be told to *match* the
 * level, not merely to mention it.
 */
export function studentSpeakingContext(bits: string[]): string {
  if (bits.length === 0) return '';
  const audience = studentAudience(bits);
  return ` The student you are speaking to is ${audience}. Match your vocabulary, depth, examples and curriculum to that exact class, year and course of study (align with what is taught at that stage, not above it).`;
}
