/**
 * Signing up — the moment a new account is made.
 *
 * A new account is shown the welcome tour, and the request for it is
 * written here, at signup. That is deliberate: the app writes the request
 * and picks it up when it mounts, so the tour still appears if the app is
 * closed and reopened straight after signing up.
 *
 * There is no testing-library in this project, so the component is driven
 * directly through `react-dom/client` and React 19's `act`.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createElement } from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import AuthPage from './AuthPage';

const { authMock, welcomeMock, aiMock } = vi.hoisted(() => ({
  authMock: {
    signIn: vi.fn(),
    signUp: vi.fn(),
    forgotPassword: vi.fn(),
    resetPassword: vi.fn().mockResolvedValue(undefined),
    signInWithGoogle: vi.fn(),
  },
  welcomeMock: {
    requestWelcomeTour: vi.fn(),
  },
  aiMock: {
    saveStudentProfile: vi.fn().mockResolvedValue(undefined),
  },
}));

vi.mock('../api/auth', () => authMock);
vi.mock('../lib/welcomeTour', () => welcomeMock);
vi.mock('../api/ai', () => aiMock);

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

async function flush() {
  await act(async () => {
    await new Promise(resolve => setTimeout(resolve, 0));
  });
}

/** The form fades between modes over 200ms, so the switch needs a wait. */
async function wait(ms: number) {
  await act(async () => {
    await new Promise(resolve => setTimeout(resolve, ms));
  });
  await flush();
}

function input(container: HTMLElement, placeholder: string): HTMLInputElement {
  const el = Array.from(container.querySelectorAll('input'))
    .find(i => (i.getAttribute('placeholder') || '').includes(placeholder));
  if (!el) throw new Error(`no input with placeholder "${placeholder}"`);
  return el as HTMLInputElement;
}

function setValue(el: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  setter.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

function button(container: HTMLElement, label: string): HTMLButtonElement | undefined {
  return Array.from(container.querySelectorAll('button'))
    .find(b => (b.textContent || '').trim().includes(label)
      || (b.getAttribute('aria-label') || '').includes(label)) as HTMLButtonElement | undefined;
}

async function click(container: HTMLElement, label: string) {
  const target = button(container, label);
  if (!target) throw new Error(`no button labelled "${label}"`);
  await act(async () => {
    target.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await new Promise(r => setTimeout(r, 10));
  });
  await flush();
}

async function mount(resetToken?: string | null) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);

  await act(async () => {
    root.render(createElement(AuthPage, { onAuth: vi.fn(), resetToken }));
  });
  await flush();

  return { container, root };
}

beforeEach(() => {
  vi.clearAllMocks();
  document.body.innerHTML = '';
  authMock.signUp.mockResolvedValue({
    user: { id: 'u1', email: 'student@example.com', name: 'Ada' },
    token: 't',
  });
});

describe('password recovery', () => {
  it('uses the email link token to set a new password', async () => {
    const { container, root } = await mount('reset-token-123');
    const passwords = container.querySelectorAll('input[type="password"]');
    expect(passwords).toHaveLength(2);
    setValue(passwords[0] as HTMLInputElement, 'NewStudyworks123');
    setValue(passwords[1] as HTMLInputElement, 'NewStudyworks123');
    await flush();
    await click(container, 'Update password');
    expect(authMock.resetPassword).toHaveBeenCalledWith('reset-token-123', 'NewStudyworks123');
    expect(container.textContent).toContain('Password updated');
    await act(async () => root.unmount());
  });
});

describe('signing up', () => {
  it('asks for the welcome tour', async () => {
    const { container, root } = await mount();

    // Into the sign-up form.
    await click(container, 'Create one');
    await wait(260);

    setValue(input(container, 'Your name'), 'Ada');
    setValue(input(container, 'you@example.com'), 'student@example.com');
    await flush();

    // The password fields are the only ones without a placeholder, so
    // they are found by their type.
    const passwords = container.querySelectorAll('input[type="password"]');
    setValue(passwords[0] as HTMLInputElement, 'Studyworks123');
    setValue(passwords[1] as HTMLInputElement, 'Studyworks123');
    await flush();

    // The level of study — not strictly required, but a real student
    // always picks one.
    await click(container, 'primary');

    await click(container, 'Create Account');

    expect(authMock.signUp).toHaveBeenCalledTimes(1);
    expect(welcomeMock.requestWelcomeTour).toHaveBeenCalledTimes(1);

    await act(async () => root.unmount());
  });

  it('does not ask for the tour when signing in', async () => {
    authMock.signIn.mockResolvedValue({
      user: { id: 'u1', email: 'student@example.com', name: 'Ada' },
      token: 't',
    });
    const { container, root } = await mount();

    setValue(input(container, 'you@example.com'), 'student@example.com');
    const passwords = container.querySelectorAll('input[type="password"]');
    setValue(passwords[0] as HTMLInputElement, 'Studyworks123');
    await flush();

    await click(container, 'Sign In');

    expect(authMock.signIn).toHaveBeenCalledTimes(1);
    expect(welcomeMock.requestWelcomeTour).not.toHaveBeenCalled();

    await act(async () => root.unmount());
  });
});
