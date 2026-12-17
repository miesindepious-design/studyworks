/**
 * Mandatory first-run profile questions.
 *
 * The app does not open until these are answered, so the test walks the
 * whole flow and pins the things that matter: there is no skip, every
 * required step blocks Continue until answered, the payload carries only
 * learning details, and the privacy promise is on screen before finishing.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createElement } from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import ProfileSetup from './ProfileSetup';

const { saveStudentProfile } = vi.hoisted(() => ({
  saveStudentProfile: vi.fn(),
}));

vi.mock('../api/ai', () => ({ saveStudentProfile }));

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

async function flush() {
  await act(async () => {
    await new Promise(resolve => setTimeout(resolve, 0));
  });
}

function button(container: HTMLElement, label: string): HTMLButtonElement | undefined {
  return Array.from(container.querySelectorAll('button'))
    .find(b => (b.textContent || '').replace(/\s+/g, ' ').trim().includes(label)
      || (b.getAttribute('aria-label') || '').includes(label)) as HTMLButtonElement | undefined;
}

async function click(container: HTMLElement, label: string) {
  const target = button(container, label);
  if (!target) throw new Error(`no button labelled "${label}"`);
  if (target.disabled) throw new Error(`button "${label}" is disabled`);
  await act(async () => {
    target.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await new Promise(r => setTimeout(r, 10));
  });
  await flush();
}

function setSelect(el: HTMLSelectElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!;
  setter.call(el, value);
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

async function mount(props: Partial<React.ComponentProps<typeof ProfileSetup>> = {}) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);
  await act(async () => {
    root.render(createElement(ProfileSetup, {
      userName: 'Ada',
      onComplete: props.onComplete ?? (() => {}),
      ...props,
    }));
  });
  await flush();
  return { container, root };
}

function text(container: HTMLElement) {
  return (container.textContent || '').replace(/\s+/g, ' ');
}

beforeEach(() => {
  vi.clearAllMocks();
  document.body.innerHTML = '';
  saveStudentProfile.mockResolvedValue({
    user: {
      id: 'u1',
      email: 'ada@example.com',
      educationLevel: 'high-school',
      schoolStage: 'secondary',
      schoolClass: 'SS 2',
      universityYear: null,
      department: null,
      subjects: ['Mathematics'],
      studyGoal: 'exams',
      dailyStudyMinutes: 60,
      preferredStudyMethods: ['flashcards'],
      targetExamDate: null,
      onboardingCompletedAt: '2026-12-17T00:00:00.000Z',
    },
    needsOnboarding: false,
  });
});

describe('mandatory profile setup', () => {
  it('has no skip and blocks Continue until the level is answered', async () => {
    const { container, root } = await mount();

    expect(text(container)).toContain('Welcome, Ada');
    expect(text(container)).toContain('Step 1 of 5');
    expect(text(container)).not.toContain('Skip');
    expect(button(container, 'Continue')!.disabled).toBe(true);

    await click(container, 'Secondary');
    expect(button(container, 'Continue')!.disabled).toBe(true);
    const select = container.querySelector('#setup-class') as HTMLSelectElement;
    await act(async () => {
      setSelect(select, 'SS 2');
      await new Promise(r => setTimeout(r, 0));
    });
    expect(button(container, 'Continue')!.disabled).toBe(false);

    await act(async () => root.unmount());
  });

  it('walks every step, shows the privacy promise and saves only learning details', async () => {
    const onComplete = vi.fn();
    const { container, root } = await mount({ onComplete });

    // 1 — level
    await click(container, 'Secondary');
    await act(async () => {
      setSelect(container.querySelector('#setup-class') as HTMLSelectElement, 'SS 2');
      await new Promise(r => setTimeout(r, 0));
    });
    await click(container, 'Continue');

    // 2 — subjects
    expect(text(container)).toContain('What are you studying?');
    expect(button(container, 'Continue')!.disabled).toBe(true);
    await click(container, 'Mathematics');
    expect(text(container)).toContain('Your subjects (1/8)');
    await click(container, 'Continue');

    // 3 — goal
    expect(text(container)).toContain('What do you want from studying?');
    await click(container, 'Ace my exams');
    await click(container, 'Continue');

    // 4 — habits
    expect(text(container)).toContain('How do you like to study?');
    await click(container, '1 hr');
    await click(container, 'Flashcards');
    await click(container, 'Continue');

    // 5 — privacy & finish
    expect(text(container)).toContain('Step 5 of 5');
    expect(text(container)).toContain('never ask for your phone number');
    expect(text(container)).toContain('never sold or shared');
    expect(text(container)).toContain('SS 2');
    expect(text(container)).toContain('Mathematics');
    await click(container, 'Start studying');

    expect(saveStudentProfile).toHaveBeenCalledTimes(1);
    const payload = saveStudentProfile.mock.calls[0][0];
    expect(payload).toMatchObject({
      schoolStage: 'secondary',
      schoolClass: 'SS 2',
      subjects: ['Mathematics'],
      studyGoal: 'exams',
      dailyStudyMinutes: 60,
      preferredStudyMethods: ['flashcards'],
      onboarding: true,
    });
    // Nothing beyond learning details is sent.
    expect(Object.keys(payload).sort()).toEqual([
      'dailyStudyMinutes', 'department', 'educationLevel', 'onboarding',
      'preferredStudyMethods', 'schoolClass', 'schoolStage', 'studyGoal',
      'subjects', 'targetExamDate', 'universityYear',
    ]);
    expect(onComplete).toHaveBeenCalledWith(expect.objectContaining({ id: 'u1' }));

    await act(async () => root.unmount());
  });

  it('asks university students for year and department', async () => {
    const { container, root } = await mount();

    await click(container, 'University');
    expect(button(container, 'Continue')!.disabled).toBe(true);

    await act(async () => {
      setSelect(container.querySelector('#setup-year') as HTMLSelectElement, 'Year 2');
      await new Promise(r => setTimeout(r, 0));
    });
    expect(button(container, 'Continue')!.disabled).toBe(true);

    await act(async () => {
      setSelect(container.querySelector('#setup-dept') as HTMLSelectElement, 'Other');
      await new Promise(r => setTimeout(r, 0));
    });
    expect(button(container, 'Continue')!.disabled).toBe(true);

    const other = container.querySelector('#setup-dept-other') as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => {
      setter.call(other, 'Agricultural Engineering');
      other.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise(r => setTimeout(r, 0));
    });
    expect(button(container, 'Continue')!.disabled).toBe(false);

    await act(async () => root.unmount());
  });

  it('prefills anything already saved and keeps the student on screen if saving fails', async () => {
    saveStudentProfile.mockRejectedValueOnce(new Error('Network down'));
    const { container, root } = await mount({
      initial: {
        schoolStage: 'primary',
        schoolClass: 'Primary 5',
        subjects: ['Mathematics'],
        studyGoal: 'understand',
        dailyStudyMinutes: 30,
        preferredStudyMethods: ['notes'],
      },
    });

    // Level is already answered.
    expect(button(container, 'Continue')!.disabled).toBe(false);
    await click(container, 'Continue');
    await click(container, 'Continue');
    await click(container, 'Continue');
    await click(container, 'Continue');
    expect(text(container)).toContain('Step 5 of 5');
    await click(container, 'Start studying');

    expect(text(container)).toContain('Network down');
    expect(text(container)).toContain('Step 5 of 5');

    await act(async () => root.unmount());
  });
});
