/**
 * Mandatory onboarding profile.
 *
 * New accounts must answer a small set of learning questions before the app
 * opens. These tests pin the server contract: incomplete profiles report
 * needsOnboarding, an onboarding submission with gaps is refused, a complete
 * one is normalised and stamped, and the answers feed the AI prompt context.
 */
import { describe, it, expect } from 'vitest';
import { buildTestApp, prismaMock } from './helpers.js';
import { isStudentProfileComplete, studyHabitsContext, studentContextFor } from '../lib/studentProfile.js';

const completeProfile = {
  schoolStage: 'university',
  schoolClass: null,
  universityYear: 'Year 2',
  department: 'Computer Science',
  subjects: ['Data Structures', 'Mathematics'],
  studyGoal: 'exams',
  dailyStudyMinutes: 60,
  preferredStudyMethods: ['flashcards', 'practice'],
  targetExamDate: '2027-03-01',
};

describe('GET /api/ai/profile — onboarding state', () => {
  it('tells a new account it needs onboarding', async () => {
    const { request, login } = await buildTestApp();
    login({ id: 'u1', email: 'ada@example.com', name: 'Ada', tier: 'FREE' });

    const res = await request('/api/ai/profile');
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.needsOnboarding).toBe(true);
    expect(body.user.subjects).toEqual([]);
    expect(body.user.studyGoal).toBeNull();
  });

  it('reports a complete profile as done', async () => {
    const { request, login } = await buildTestApp();
    login({
      id: 'u1', email: 'ada@example.com', name: 'Ada', tier: 'FREE',
      profile: { ...completeProfile, onboardingCompletedAt: new Date() },
    });

    const res = await request('/api/ai/profile');
    const body = await res.json();
    expect(body.needsOnboarding).toBe(false);
    expect(body.user.subjects).toEqual(['Data Structures', 'Mathematics']);
    expect(body.user.dailyStudyMinutes).toBe(60);
  });
});

describe('PUT /api/ai/profile — onboarding submission', () => {
  it('refuses an incomplete onboarding submission and names what is missing', async () => {
    const { request, login } = await buildTestApp();
    login({ id: 'u1', email: 'ada@example.com', name: 'Ada', tier: 'FREE' });

    const res = await request('/api/ai/profile', {
      method: 'PUT',
      body: JSON.stringify({
        schoolStage: 'secondary',
        schoolClass: 'SS 2',
        onboarding: true,
      }),
    });

    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.code).toBe('profile_incomplete');
    expect(body.missing).toEqual(expect.arrayContaining([
      'subjects', 'studyGoal', 'dailyStudyMinutes', 'preferredStudyMethods',
    ]));
    expect(prismaMock.user.update).not.toHaveBeenCalled();
  });

  it('saves a complete profile, trims duplicates and records completion', async () => {
    prismaMock.user.update.mockResolvedValue({
      id: 'u1', email: 'ada@example.com', educationLevel: 'university',
      ...completeProfile, subjects: ['Mathematics', 'Physics'],
      onboardingCompletedAt: new Date(),
    } as any);
    const { request, login } = await buildTestApp();
    login({ id: 'u1', email: 'ada@example.com', name: 'Ada', tier: 'FREE' });

    const res = await request('/api/ai/profile', {
      method: 'PUT',
      body: JSON.stringify({
        schoolStage: 'university',
        universityYear: 'Year 2',
        department: 'Computer Science',
        subjects: [' Mathematics ', 'mathematics', 'Physics', '   '],
        studyGoal: 'exams',
        dailyStudyMinutes: 60,
        preferredStudyMethods: ['flashcards', 'practice', 'flashcards'],
        targetExamDate: '2027-03-01',
        onboarding: true,
      }),
    });

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.needsOnboarding).toBe(false);

    const data = prismaMock.user.update.mock.calls[0][0].data;
    expect(data.subjects).toEqual(['Mathematics', 'Physics']);
    expect(data.preferredStudyMethods).toEqual(['flashcards', 'practice']);
    expect(data.studyGoal).toBe('exams');
    expect(data.dailyStudyMinutes).toBe(60);
    expect(data.schoolClass).toBeNull();
    expect(data.onboardingCompletedAt).toBeInstanceOf(Date);
  });

  it('rejects values outside the offered options', async () => {
    const { request, login } = await buildTestApp();
    login({ id: 'u1', email: 'ada@example.com', name: 'Ada', tier: 'FREE' });

    const badGoal = await request('/api/ai/profile', {
      method: 'PUT',
      body: JSON.stringify({ studyGoal: 'become-rich' }),
    });
    expect(badGoal.status).toBe(400);

    const badMethods = await request('/api/ai/profile', {
      method: 'PUT',
      body: JSON.stringify({ preferredStudyMethods: ['telepathy'] }),
    });
    expect(badMethods.status).toBe(400);

    const badDate = await request('/api/ai/profile', {
      method: 'PUT',
      body: JSON.stringify({ targetExamDate: 'next week' }),
    });
    expect(badDate.status).toBe(400);
  });

  it('does not wipe the profile when only the tutor level changes', async () => {
    prismaMock.user.update.mockResolvedValue({
      id: 'u1', email: 'ada@example.com', educationLevel: 'phd',
      ...completeProfile, onboardingCompletedAt: new Date(),
    } as any);
    const { request, login } = await buildTestApp();
    login({
      id: 'u1', email: 'ada@example.com', name: 'Ada', tier: 'FREE',
      profile: { ...completeProfile, onboardingCompletedAt: new Date() },
    });

    const res = await request('/api/ai/profile', {
      method: 'PUT',
      body: JSON.stringify({ educationLevel: 'phd' }),
    });

    expect(res.status).toBe(200);
    const data = prismaMock.user.update.mock.calls[0][0].data;
    expect(data.educationLevel).toBe('phd');
    expect(data).not.toHaveProperty('schoolStage');
    expect(data).not.toHaveProperty('subjects');
    expect(data).not.toHaveProperty('onboardingCompletedAt');
  });

  it('accepts a profile without the optional exam date', async () => {
    prismaMock.user.update.mockResolvedValue({
      id: 'u1', email: 'ada@example.com', educationLevel: 'high-school',
      schoolStage: 'secondary', schoolClass: 'SS 2', universityYear: null, department: null,
      subjects: ['Mathematics'], studyGoal: 'understand', dailyStudyMinutes: 30,
      preferredStudyMethods: ['notes'], targetExamDate: null, onboardingCompletedAt: new Date(),
    } as any);
    const { request, login } = await buildTestApp();
    login({ id: 'u1', email: 'ada@example.com', name: 'Ada', tier: 'FREE' });

    const res = await request('/api/ai/profile', {
      method: 'PUT',
      body: JSON.stringify({
        schoolStage: 'secondary',
        schoolClass: 'SS 2',
        subjects: ['Mathematics'],
        studyGoal: 'understand',
        dailyStudyMinutes: 30,
        preferredStudyMethods: ['notes'],
        onboarding: true,
      }),
    });
    expect(res.status).toBe(200);
    expect((await res.json()).needsOnboarding).toBe(false);
  });
});

describe('study profile helpers', () => {
  it('knows when a profile is complete', () => {
    expect(isStudentProfileComplete({})).toBe(false);
    expect(isStudentProfileComplete(completeProfile)).toBe(true);
    expect(isStudentProfileComplete({ ...completeProfile, subjects: [] })).toBe(false);
    expect(isStudentProfileComplete({ ...completeProfile, dailyStudyMinutes: null })).toBe(false);
    expect(isStudentProfileComplete({ ...completeProfile, universityYear: null })).toBe(false);
    // Primary/secondary need the class, not a university year.
    expect(isStudentProfileComplete({
      schoolStage: 'primary', schoolClass: 'Primary 5',
      subjects: ['Mathematics'], studyGoal: 'exams', dailyStudyMinutes: 30,
      preferredStudyMethods: ['flashcards'],
    })).toBe(true);
  });

  it('turns the answers into prompt context', () => {
    const ctx = studyHabitsContext(completeProfile);
    expect(ctx).toContain('preparing for exams');
    expect(ctx).toContain('60 minutes a day');
    expect(ctx).toContain('flashcards and practice questions');
    expect(ctx).toContain('Data Structures and Mathematics');
    expect(ctx).toContain('2027-03-01');

    expect(studyHabitsContext({})).toBe('');

    const full = studentContextFor(completeProfile);
    expect(full).toContain('university student in Year 2 studying Computer Science');
    expect(full).toContain('Data Structures and Mathematics');
  });
});
