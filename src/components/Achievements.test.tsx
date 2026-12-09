/** The achievement button and its dialog must not be blank icon frames. */
import { describe, it, expect, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';

import Achievements from './Achievements';

vi.mock('../hooks/useAchievements', () => ({
  useAchievements: () => ({
    allAchievements: [], unlocked: [], progress: () => 0,
    isUnlocked: () => false, newlyUnlocked: null, dismissCelebration: vi.fn(),
  }),
  getRarityStyle: () => ({}),
}));

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

describe('the achievements dialog controls', () => {
  it('shows a trophy and a labelled close button', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => root.render(createElement(Achievements)));
    const trigger = container.querySelector('button[title="Achievements"]') as HTMLButtonElement;
    expect(trigger.querySelector('svg')).not.toBeNull();
    expect(trigger.getAttribute('aria-label')).toBe('Achievements');

    await act(async () => { trigger.click(); });
    // The dialog is portalled out of the component on purpose: the trigger
    // lives in the topbar, and `.sw-topbar` has a `backdrop-filter`, which
    // makes it the containing block for `position: fixed`. Rendered in place,
    // the overlay's `inset: 0` meant the 68px topbar, so the panel was centred
    // in that strip and its first row of cards was cut off above the window.
    expect(container.querySelector('.achievements-modal')).toBeNull();
    const modal = document.body.querySelector('.achievements-modal');
    expect(modal).not.toBeNull();
    expect(document.body.querySelector('.achievements-overlay')).not.toBeNull();
    const close = modal!.querySelector('button[aria-label="Close achievements"]');
    expect(close).not.toBeNull();
    expect(close?.querySelector('svg')).not.toBeNull();
    await act(async () => root.unmount());
  });
});
