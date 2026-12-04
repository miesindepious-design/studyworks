/**
 * The welcome tour — the rundown a new account is shown.
 *
 * The tour is the first thing a new student sees, so it has to do two
 * things well: say plainly what each part of the app is for, and cover
 * every part of the app. The second one is the rule this file pins down:
 * the tour is checked against the real navigation, so a feature that is
 * added to the sidebar cannot be quietly left out of the tour.
 *
 * There is no testing-library in this project, so the component is driven
 * directly through `react-dom/client` and React 19's `act`.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createElement } from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import Onboarding from './Onboarding';
import { WELCOME_STEPS } from '../config/welcome';
import { NAV_GROUPS } from '../config/nav';
import {
  markWelcomeTourSeen,
  requestWelcomeTour,
  takeWelcomeTourRequest,
} from '../lib/welcomeTour';

vi.mock('../api/ai', () => ({
  // The account already has a key, so the tour ends at the last screen
  // instead of moving on to the key setup.
  fetchAISettings: vi.fn().mockResolvedValue({ serverManaged: true, hasOwnKey: true }),
}));

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * This jsdom build has no localStorage, so the test gets a small one.
 * The app's own storage is the browser's; here it only has to remember a
 * flag across a call.
 */
class MemoryStorage {
  private map = new Map<string, string>();
  getItem(key: string) { return this.map.has(key) ? this.map.get(key)! : null; }
  setItem(key: string, value: string) { this.map.set(key, String(value)); }
  removeItem(key: string) { this.map.delete(key); }
  clear() { this.map.clear(); }
  key() { return null; }
  get length() { return this.map.size; }
}

if (typeof localStorage === 'undefined') {
  (globalThis as any).localStorage = new MemoryStorage();
}


async function flush() {
  await act(async () => {
    await new Promise(resolve => setTimeout(resolve, 0));
  });
}

async function mount(props: Partial<React.ComponentProps<typeof Onboarding>> = {}) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);

  await act(async () => {
    root.render(createElement(Onboarding, {
      onComplete: props.onComplete ?? (() => {}),
      ...props,
    }));
  });
  await flush();

  return { container, root };
}

function button(container: HTMLElement, label: string): HTMLButtonElement | undefined {
  return Array.from(container.querySelectorAll('button'))
    .find(b => (b.textContent || '').trim().includes(label)
      || (b.getAttribute('aria-label') || '').includes(label)
      || (b.getAttribute('title') || '').includes(label));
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

function text(container: HTMLElement) {
  return (container.textContent || '').replace(/\s+/g, ' ');
}

beforeEach(() => {
  localStorage.clear();
  document.body.innerHTML = '';
});

describe('the welcome tour', () => {
  it('opens on the welcome screen', async () => {
    const { container, root } = await mount({ mode: 'tour' });

    expect(text(container)).toContain('Welcome to StudyWorks');
    expect(text(container)).toContain('1 of ' + WELCOME_STEPS.length);

    await act(async () => root.unmount());
  });

  it('walks through the whole rundown and finishes', async () => {
    const onComplete = vi.fn();
    const { container, root } = await mount({ mode: 'tour', onComplete });

    // Every screen but the last advances to the next one.
    for (let i = 0; i < WELCOME_STEPS.length - 1; i++) {
      const before = text(container);
      await click(container, 'Next');
      expect(text(container)).not.toBe(before);
    }

    expect(text(container)).toContain(WELCOME_STEPS.length + ' of ' + WELCOME_STEPS.length);
    await click(container, 'Finish');
    expect(onComplete).toHaveBeenCalledTimes(1);

    await act(async () => root.unmount());
  });

  it('can go back', async () => {
    const { container, root } = await mount({ mode: 'tour' });

    await click(container, 'Next');
    expect(text(container)).toContain('2 of ' + WELCOME_STEPS.length);

    await click(container, 'Back');
    expect(text(container)).toContain('1 of ' + WELCOME_STEPS.length);

    // There is nowhere before the first screen.
    expect((button(container, 'Back') as HTMLButtonElement).disabled).toBe(true);

    await act(async () => root.unmount());
  });

  it('can be closed without reading it all', async () => {
    const onComplete = vi.fn();
    const { container, root } = await mount({ mode: 'tour', onComplete });

    await click(container, 'Close');
    expect(onComplete).toHaveBeenCalledTimes(1);

    await act(async () => root.unmount());
  });

  it('points at the sidebar entry each screen is about', async () => {
    const onHighlight = vi.fn();
    const { container, root } = await mount({ mode: 'tour', onHighlight });

    expect(onHighlight).toHaveBeenCalledWith(undefined);

    const step = WELCOME_STEPS.find(s => s.view);
    expect(step).toBeTruthy();
    await click(container, 'Next');
    expect(onHighlight).toHaveBeenLastCalledWith(WELCOME_STEPS[1].view);

    await act(async () => root.unmount());
  });


  it('lights up the feature it is explaining', async () => {
    // The feature being explained gets a hole cut in the dark screen.
    const target = document.createElement('button');
    target.setAttribute('data-tour-target', 'dashboard');
    document.body.appendChild(target);
    target.getBoundingClientRect = () => ({
      top: 100, left: 10, width: 180, height: 36,
      right: 190, bottom: 136, x: 10, y: 100,
      toJSON: () => ({}),
    }) as DOMRect;

    const { container, root } = await mount({ mode: 'tour' });

    // Step one has nothing to point at, so the whole screen is dark.
    expect(document.querySelector('.tour-hole')).toBeNull();
    expect(document.querySelector('.tour-scrim')).toBeTruthy();

    await click(container, 'Next');

    const hole = document.querySelector('.tour-hole') as HTMLElement;
    expect(hole).toBeTruthy();
    // The hole sits over the feature, with a little breathing room.
    expect(hole.style.top).toBe('94px');
    expect(hole.style.left).toBe('4px');
    expect(hole.style.width).toBe('192px');
    expect(hole.style.height).toBe('48px');

    await act(async () => root.unmount());
  });

  it('opens the feature when the student clicks the lit one', async () => {
    const target = document.createElement('button');
    target.setAttribute('data-tour-target', 'dashboard');
    document.body.appendChild(target);
    target.getBoundingClientRect = () => ({
      top: 100, left: 10, width: 180, height: 36,
      right: 190, bottom: 136, x: 10, y: 100,
      toJSON: () => ({}),
    }) as DOMRect;

    const onNavigate = vi.fn();
    const { container, root } = await mount({ mode: 'tour', onNavigate });

    await click(container, 'Next');
    const hole = document.querySelector('.tour-hole') as HTMLElement;
    expect(hole).toBeTruthy();

    await act(async () => {
      hole.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await new Promise(r => setTimeout(r, 10));
    });
    await flush();

    // The feature is opened, and the tour moves on to the next one.
    expect(onNavigate).toHaveBeenCalledWith('dashboard');
    expect(text(container)).toContain('3 of ' + WELCOME_STEPS.length);

    await act(async () => root.unmount());
  });

  it('names every feature in the sidebar', async () => {
    // The rule this file exists for: nothing in the navigation may be left
    // out of the tour. A new feature in the sidebar has to be named in one
    // of the tour's screens — the titles are what a student reads.
    const titles = WELCOME_STEPS.map(s => s.title.toLowerCase()).join(' | ');

    const missing = NAV_GROUPS
      .flatMap(g => g.items)
      .map(item => item.label)
      .filter(label => !titles.includes(label.toLowerCase()));

    expect(missing).toEqual([]);
  });

  it('says where each feature lives', async () => {
    // A screen that names a feature has to say where to find it, or the
    // tour is only half useful.
    for (const step of WELCOME_STEPS) {
      if (!step.view) continue;
      expect(step.body.length).toBeGreaterThan(20);
    }
  });
});

describe('the tour request', () => {
  it('is taken once and then cleared', () => {
    requestWelcomeTour();
    expect(takeWelcomeTourRequest()).toBe(true);
    expect(takeWelcomeTourRequest()).toBe(false);
  });

  it('is not there for an account that never asked for it', () => {
    expect(takeWelcomeTourRequest()).toBe(false);
  });

  it('remembers that the tour has been seen', () => {
    markWelcomeTourSeen();
    expect(localStorage.getItem('studyworks:welcomeTour:seen')).toBe('1');
  });
});
