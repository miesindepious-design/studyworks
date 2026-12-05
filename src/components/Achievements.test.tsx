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
    expect(container.querySelector('.achievements-modal')).not.toBeNull();
    const close = container.querySelector('button[aria-label="Close achievements"]');
    expect(close).not.toBeNull();
    expect(close?.querySelector('svg')).not.toBeNull();
    await act(async () => root.unmount());
  });
});
