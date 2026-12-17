/**
 * ProfileSetup — the mandatory first-run questions.
 *
 * Shown straight after sign-in (password or Google) until the student has
 * answered enough for the app to personalise their study. There is no skip:
 * the app does not open until this is submitted. It asks for learning
 * details only — level, subjects, goal, study time and preferred methods —
 * and says plainly what is collected and why. No phone number, home address,
 * school name or age is ever requested, and everything here can be edited
 * later in Settings.
 */
import { useMemo, useState } from 'react';
import { saveStudentProfile, type StudentProfile, type StudentProfileResponse } from '../api/ai';
import { applyDailyStudyMinutes } from '../hooks/useStudyGoals';
import {
  PRIMARY_CLASSES,
  SECONDARY_CLASSES,
  UNIVERSITY_YEARS,
  UNIVERSITY_DEPARTMENTS,
  STUDY_GOALS,
  STUDY_METHODS,
  STUDY_TIME_OPTIONS,
  SUBJECT_SUGGESTIONS,
  PROFILE_LIMITS,
  formatStudyTime,
  type SchoolStage,
  type StudyGoal,
  type StudyMethod,
  type StudentProfileAnswers,
} from '../config/studentProfile';
import {
  IconArrowRight, IconBulb, IconCap, IconCheck, IconClose, IconLock,
  IconNotes, IconPlus, IconShield, IconSparkles, IconTarget, IconTimer,
} from './icons';

interface ProfileSetupProps {
  /** Shown in the greeting — first name or email prefix. */
  userName?: string;
  /** Anything already saved (e.g. an older signup or a Google account). */
  initial?: Partial<StudentProfileAnswers>;
  onComplete: (user: StudentProfileResponse['user']) => void;
  /** Lets a student on a shared device sign out instead of answering. */
  onSignOut?: () => void;
}

type StepId = 'level' | 'subjects' | 'goal' | 'habits' | 'privacy';

const STEPS: { id: StepId; title: string; eyebrow: string }[] = [
  { id: 'level',   title: 'Where are you in school?',        eyebrow: 'Your level' },
  { id: 'subjects', title: 'What are you studying?',         eyebrow: 'Your subjects' },
  { id: 'goal',    title: 'What do you want from studying?', eyebrow: 'Your goal' },
  { id: 'habits',  title: 'How do you like to study?',       eyebrow: 'Your habits' },
  { id: 'privacy', title: 'You are all set',                 eyebrow: 'Privacy & finish' },
];

function todayIso(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function normalizeSubject(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ').slice(0, PROFILE_LIMITS.maxSubjectLength);
}

export default function ProfileSetup({ userName, initial, onComplete, onSignOut }: ProfileSetupProps) {
  const initialDept = initial?.department ?? '';
  const deptIsListed = !initialDept || UNIVERSITY_DEPARTMENTS.includes(initialDept);

  const [stepIndex, setStepIndex] = useState(0);
  const [stage, setStage] = useState<SchoolStage | ''>((initial?.schoolStage as SchoolStage | '') ?? '');
  const [schoolClass, setSchoolClass] = useState(initial?.schoolClass ?? '');
  const [universityYear, setUniversityYear] = useState(initial?.universityYear ?? '');
  const [department, setDepartment] = useState(deptIsListed ? initialDept : 'Other');
  const [departmentOther, setDepartmentOther] = useState(deptIsListed ? '' : initialDept);
  const [subjects, setSubjects] = useState<string[]>(
    Array.isArray(initial?.subjects) ? initial!.subjects!.slice(0, PROFILE_LIMITS.maxSubjects) : [],
  );
  const [subjectDraft, setSubjectDraft] = useState('');
  const [studyGoal, setStudyGoal] = useState<StudyGoal | ''>((initial?.studyGoal as StudyGoal | '') ?? '');
  const [dailyStudyMinutes, setDailyStudyMinutes] = useState<number | null>(initial?.dailyStudyMinutes ?? null);
  const [methods, setMethods] = useState<StudyMethod[]>(
    Array.isArray(initial?.preferredStudyMethods) ? initial!.preferredStudyMethods!.slice() : [],
  );
  const [examDate, setExamDate] = useState(initial?.targetExamDate ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const step = STEPS[stepIndex];
  const isLast = stepIndex === STEPS.length - 1;
  const stageLabel = stage === 'primary' ? 'Primary school' : stage === 'secondary' ? 'Secondary school' : stage === 'university' ? 'University' : '';

  const classOptions = stage === 'primary' ? PRIMARY_CLASSES : stage === 'secondary' ? SECONDARY_CLASSES : [];
  const suggestions = stage ? SUBJECT_SUGGESTIONS[stage] : [];
  const resolvedDepartment = department === 'Other' ? departmentOther.trim() : department;

  const levelValid =
    !!stage && (
      stage === 'university'
        ? !!universityYear && !!resolvedDepartment
        : !!schoolClass
    );
  const subjectsValid = subjects.length >= 1 && subjects.length <= PROFILE_LIMITS.maxSubjects;
  const goalValid = !!studyGoal;
  const examDateValid = !examDate || examDate >= todayIso();
  const habitsValid = dailyStudyMinutes !== null && methods.length >= 1 && examDateValid;

  const stepValid =
    step.id === 'level' ? levelValid :
    step.id === 'subjects' ? subjectsValid :
    step.id === 'goal' ? goalValid :
    step.id === 'habits' ? habitsValid :
    true;

  const helper = useMemo(() => {
    if (step.id === 'level') {
      if (!stage) return 'Choose your level to continue.';
      if (stage === 'university' && !universityYear) return 'Choose your year to continue.';
      if (stage === 'university' && !resolvedDepartment) return 'Choose your department (or type it under "Other") to continue.';
      if (stage !== 'university' && !schoolClass) return 'Choose your class to continue.';
    }
    if (step.id === 'subjects' && subjects.length === 0) return 'Add at least one subject to continue.';
    if (step.id === 'goal' && !studyGoal) return 'Pick the goal that fits you best to continue.';
    if (step.id === 'habits') {
      if (dailyStudyMinutes === null) return 'Choose how much time you can study each day.';
      if (methods.length === 0) return 'Pick at least one way you like to study.';
      if (!examDateValid) return 'Pick today or a future date, or leave the exam date blank.';
    }
    return '';
  }, [step.id, stage, universityYear, resolvedDepartment, schoolClass, subjects.length, studyGoal, dailyStudyMinutes, methods.length, examDateValid]);

  const resetStage = (next: SchoolStage) => {
    setStage(next);
    setSchoolClass('');
    setUniversityYear('');
    setDepartment('');
    setDepartmentOther('');
  };

  const addSubject = (raw: string) => {
    const value = normalizeSubject(raw);
    if (!value) return;
    if (subjects.length >= PROFILE_LIMITS.maxSubjects) {
      setError(`You can add up to ${PROFILE_LIMITS.maxSubjects} subjects.`);
      return;
    }
    if (subjects.some(s => s.toLowerCase() === value.toLowerCase())) {
      setSubjectDraft('');
      return;
    }
    setSubjects(prev => [...prev, value]);
    setSubjectDraft('');
    setError(null);
  };

  const removeSubject = (value: string) => {
    setSubjects(prev => prev.filter(s => s !== value));
  };

  const toggleMethod = (value: StudyMethod) => {
    setMethods(prev => prev.includes(value) ? prev.filter(m => m !== value) : [...prev, value]);
  };

  const next = () => {
    if (!stepValid || saving) return;
    setError(null);
    if (isLast) { void submit(); return; }
    setStepIndex(i => Math.min(STEPS.length - 1, i + 1));
  };

  const back = () => {
    if (saving) return;
    setError(null);
    setStepIndex(i => Math.max(0, i - 1));
  };

  const submit = async () => {
    if (saving) return;
    setSaving(true);
    setError(null);

    const educationLevel =
      stage === 'university'
        ? (universityYear === 'Postgraduate' ? 'graduate' : 'university')
        : stage === 'primary' || stage === 'secondary'
          ? 'high-school'
          : null;

    const payload: StudentProfile = {
      educationLevel,
      schoolStage: stage || null,
      schoolClass: stage === 'primary' || stage === 'secondary' ? (schoolClass || null) : null,
      universityYear: stage === 'university' ? (universityYear || null) : null,
      department: stage === 'university' ? (resolvedDepartment || null) : null,
      subjects,
      studyGoal: studyGoal || null,
      dailyStudyMinutes,
      preferredStudyMethods: methods,
      targetExamDate: examDate || null,
      onboarding: true,
    };

    try {
      const res = await saveStudentProfile(payload);
      if (dailyStudyMinutes) applyDailyStudyMinutes(dailyStudyMinutes);
      if (res?.needsOnboarding) {
        setError('Some answers were missing. Please check each step and try again.');
        setSaving(false);
        return;
      }
      onComplete(res.user);
    } catch (err: any) {
      setError(err?.message || 'Could not save your profile. Check your connection and try again.');
      setSaving(false);
    }
  };

  const greetingName = userName?.trim().split(/\s+/)[0];

  return (
    <div className="setup-shell">
      <main className="setup-main">
        <div className="setup-col">
          <div className="setup-brand">
            <img src="/logo.svg" alt="" width={34} height={34} />
            <span>StudyWorks</span>
          </div>

          <div className="card elevated setup-card">
            <div className="setup-head">
              <div>
                <p className="setup-eyebrow">{step.eyebrow} · Step {stepIndex + 1} of {STEPS.length}</p>
                <h1 className="setup-title">
                  {stepIndex === 0 && greetingName ? `Welcome, ${greetingName}. ` : ''}
                  {step.title}
                </h1>
              </div>
              <div className="sw-tour-bar" aria-hidden="true">
                <span
                  className="sw-tour-bar-fill"
                  style={{ width: `${((stepIndex + 1) / STEPS.length) * 100}%` }}
                />
              </div>
            </div>

            {step.id === 'level' && (
              <div className="setup-body">
                <p className="setup-lead">
                  Mia, flashcards and quizzes use this to pitch everything at the right level —
                  not too easy, not above what you have been taught.
                </p>

                <div className="form-group">
                  <label className="form-label">Level of study</label>
                  <div className="setup-stage-row" role="group" aria-label="Level of study">
                    {(['primary', 'secondary', 'university'] as SchoolStage[]).map(s => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => resetStage(s)}
                        className={`setup-stage-btn${stage === s ? ' active' : ''}`}
                        aria-pressed={stage === s}
                      >
                        {s === 'primary' ? 'Primary' : s === 'secondary' ? 'Secondary' : 'University'}
                      </button>
                    ))}
                  </div>
                </div>

                {(stage === 'primary' || stage === 'secondary') && (
                  <div className="form-group">
                    <label className="form-label" htmlFor="setup-class">Which class are you in?</label>
                    <select
                      id="setup-class"
                      className="select"
                      value={schoolClass}
                      onChange={e => setSchoolClass(e.target.value)}
                    >
                      <option value="">Select your class…</option>
                      {classOptions.map(c => <option key={c} value={c}>{c}</option>)}
                    </select>
                  </div>
                )}

                {stage === 'university' && (
                  <>
                    <div className="form-group">
                      <label className="form-label" htmlFor="setup-year">Which year?</label>
                      <select
                        id="setup-year"
                        className="select"
                        value={universityYear}
                        onChange={e => setUniversityYear(e.target.value)}
                      >
                        <option value="">Select your year…</option>
                        {UNIVERSITY_YEARS.map(y => <option key={y} value={y}>{y}</option>)}
                      </select>
                    </div>

                    <div className="form-group">
                      <label className="form-label" htmlFor="setup-dept">Your department</label>
                      <select
                        id="setup-dept"
                        className="select"
                        value={department}
                        onChange={e => {
                          setDepartment(e.target.value);
                          if (e.target.value !== 'Other') setDepartmentOther('');
                        }}
                      >
                        <option value="">Select your department…</option>
                        {UNIVERSITY_DEPARTMENTS.map(d => <option key={d} value={d}>{d}</option>)}
                      </select>
                    </div>

                    {department === 'Other' && (
                      <div className="form-group">
                        <label className="form-label" htmlFor="setup-dept-other">Type your department</label>
                        <input
                          id="setup-dept-other"
                          className="input"
                          type="text"
                          value={departmentOther}
                          onChange={e => setDepartmentOther(e.target.value)}
                          placeholder="e.g. Agricultural Engineering"
                          maxLength={80}
                        />
                      </div>
                    )}
                  </>
                )}

                <p className="setup-why">
                  <IconLock size={14} /> We never ask for your school name, home address, phone number or age.
                </p>
              </div>
            )}

            {step.id === 'subjects' && (
              <div className="setup-body">
                <p className="setup-lead">
                  Pick the subjects or courses you are working on right now. Mia uses them for examples,
                  cards and quiz questions. You can add up to {PROFILE_LIMITS.maxSubjects}.
                </p>

                <div className="form-group">
                  <label className="form-label" htmlFor="setup-subject-input">Add a subject</label>
                  <div className="setup-subject-add">
                    <input
                      id="setup-subject-input"
                      className="input"
                      type="text"
                      value={subjectDraft}
                      onChange={e => setSubjectDraft(e.target.value)}
                      onKeyDown={e => {
                        if (e.key === 'Enter') { e.preventDefault(); addSubject(subjectDraft); }
                      }}
                      placeholder="Type a subject and press Enter"
                      maxLength={PROFILE_LIMITS.maxSubjectLength}
                    />
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={() => addSubject(subjectDraft)}
                      disabled={!subjectDraft.trim() || subjects.length >= PROFILE_LIMITS.maxSubjects}
                    >
                      <IconPlus size={14} /> Add
                    </button>
                  </div>
                </div>

                {suggestions.length > 0 && (
                  <div className="form-group">
                    <span className="form-label">Suggestions for {stageLabel.toLowerCase()}</span>
                    <div className="setup-chip-wrap">
                      {suggestions.map(s => {
                        const picked = subjects.some(x => x.toLowerCase() === s.toLowerCase());
                        return (
                          <button
                            key={s}
                            type="button"
                            className={`setup-pick-chip${picked ? ' active' : ''}`}
                            onClick={() => picked ? removeSubject(subjects.find(x => x.toLowerCase() === s.toLowerCase())!) : addSubject(s)}
                            aria-pressed={picked}
                          >
                            {picked && <IconCheck size={12} />}
                            {s}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {subjects.length > 0 && (
                  <div className="form-group">
                    <span className="form-label">Your subjects ({subjects.length}/{PROFILE_LIMITS.maxSubjects})</span>
                    <div className="setup-chip-wrap" aria-label="Selected subjects">
                      {subjects.map(s => (
                        <span key={s} className="setup-selected-chip">
                          {s}
                          <button
                            type="button"
                            aria-label={`Remove ${s}`}
                            title={`Remove ${s}`}
                            onClick={() => removeSubject(s)}
                          >
                            <IconClose size={11} />
                          </button>
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {step.id === 'goal' && (
              <div className="setup-body">
                <p className="setup-lead">
                  What matters most to you right now? This decides how Mia explains things and what your
                  study plan puts first.
                </p>
                <div className="setup-choice-grid" role="group" aria-label="Study goal">
                  {STUDY_GOALS.map(g => (
                    <button
                      key={g.value}
                      type="button"
                      className={`setup-choice${studyGoal === g.value ? ' active' : ''}`}
                      onClick={() => setStudyGoal(g.value)}
                      aria-pressed={studyGoal === g.value}
                    >
                      <span className="setup-choice-title">
                        {studyGoal === g.value && <IconCheck size={14} />}
                        {g.label}
                      </span>
                      <span className="setup-choice-hint">{g.hint}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {step.id === 'habits' && (
              <div className="setup-body">
                <p className="setup-lead">
                  A realistic daily target helps your plan fit around real life — and the way you like
                  to learn shapes how material is presented.
                </p>

                <div className="form-group">
                  <span className="form-label">How much time can you study each day?</span>
                  <div className="setup-chip-wrap" role="group" aria-label="Daily study time">
                    {STUDY_TIME_OPTIONS.map(minutes => (
                      <button
                        key={minutes}
                        type="button"
                        className={`setup-pick-chip${dailyStudyMinutes === minutes ? ' active' : ''}`}
                        onClick={() => setDailyStudyMinutes(minutes)}
                        aria-pressed={dailyStudyMinutes === minutes}
                      >
                        {formatStudyTime(minutes)}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="form-group">
                  <span className="form-label">How do you like to study? (pick all that apply)</span>
                  <div className="setup-choice-grid two-col" role="group" aria-label="Preferred study methods">
                    {STUDY_METHODS.map(m => {
                      const picked = methods.includes(m.value);
                      return (
                        <button
                          key={m.value}
                          type="button"
                          className={`setup-choice compact${picked ? ' active' : ''}`}
                          onClick={() => toggleMethod(m.value)}
                          aria-pressed={picked}
                        >
                          <span className="setup-choice-title">
                            {picked && <IconCheck size={14} />}
                            {m.label}
                          </span>
                          <span className="setup-choice-hint">{m.hint}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="form-group">
                  <label className="form-label" htmlFor="setup-exam-date">
                    Next big exam or deadline <span className="text-muted">(optional)</span>
                  </label>
                  <input
                    id="setup-exam-date"
                    className="input"
                    type="date"
                    value={examDate}
                    min={todayIso()}
                    onChange={e => setExamDate(e.target.value)}
                  />
                  <p className="text-xs text-muted" style={{ marginTop: '0.35rem' }}>
                    Used only to pace your study plan. Leave it blank if you do not have one yet.
                  </p>
                </div>
              </div>
            )}

            {step.id === 'privacy' && (
              <div className="setup-body">
                <p className="setup-lead">
                  Here is what StudyWorks will use to personalise your study. You can change any of it
                  later in Settings.
                </p>

                <dl className="setup-summary">
                  <div>
                    <dt><IconCap size={14} /> Level</dt>
                    <dd>
                      {stageLabel}
                      {stage === 'university'
                        ? `${universityYear ? ` · ${universityYear}` : ''}${resolvedDepartment ? ` · ${resolvedDepartment}` : ''}`
                        : schoolClass ? ` · ${schoolClass}` : ''}
                    </dd>
                  </div>
                  <div>
                    <dt><IconNotes size={14} /> Subjects</dt>
                    <dd>{subjects.join(', ')}</dd>
                  </div>
                  <div>
                    <dt><IconTarget size={14} /> Goal</dt>
                    <dd>{STUDY_GOALS.find(g => g.value === studyGoal)?.label ?? '—'}</dd>
                  </div>
                  <div>
                    <dt><IconTimer size={14} /> Daily study time</dt>
                    <dd>{dailyStudyMinutes ? formatStudyTime(dailyStudyMinutes) : '—'}</dd>
                  </div>
                  <div>
                    <dt><IconBulb size={14} /> Preferred methods</dt>
                    <dd>
                      {methods.map(m => STUDY_METHODS.find(x => x.value === m)?.label ?? m).join(', ')}
                    </dd>
                  </div>
                  {examDate && (
                    <div>
                      <dt><IconSparkles size={14} /> Next exam</dt>
                      <dd>{examDate}</dd>
                    </div>
                  )}
                </dl>

                <div className="setup-privacy">
                  <div className="setup-privacy-icon" aria-hidden="true"><IconShield size={18} /></div>
                  <div>
                    <p className="setup-privacy-title">Your privacy, in plain words</p>
                    <ul>
                      <li>We collect only what helps you learn: level, subjects, goal, study time and preferred methods.</li>
                      <li>We never ask for your phone number, home address, school name, age or payment details for this.</li>
                      <li>Your answers are stored on your account, never sold or shared with advertisers.</li>
                      <li>You can edit or remove them any time in Settings.</li>
                    </ul>
                  </div>
                </div>

                {error && (
                  <div className="setup-error" role="alert">
                    <IconClose size={14} /> {error}
                  </div>
                )}
              </div>
            )}

            {step.id !== 'privacy' && error && (
              <div className="setup-error" role="alert">
                <IconClose size={14} /> {error}
              </div>
            )}

            <div className="setup-foot">
              <div>
                {stepIndex > 0 && (
                  <button type="button" className="btn btn-ghost btn-sm" onClick={back} disabled={saving}>
                    Back
                  </button>
                )}
              </div>
              <div className="setup-foot-right">
                {helper && <span className="setup-helper">{helper}</span>}
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={next}
                  disabled={!stepValid || saving}
                >
                  {isLast
                    ? (saving ? 'Saving…' : 'Start studying')
                    : 'Continue'}
                  {!isLast && <IconArrowRight size={14} />}
                </button>
              </div>
            </div>

            {step.id === 'level' && (
              <p className="setup-required-note">
                <IconShield size={13} /> These questions are required so StudyWorks can personalise your study.
              </p>
            )}
          </div>

          <div className="setup-under">
            <span>Signed in{userName ? ` as ${userName}` : ''}</span>
            {onSignOut && (
              <button type="button" className="btn btn-ghost btn-xs" onClick={onSignOut}>
                Not you? Sign out
              </button>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
