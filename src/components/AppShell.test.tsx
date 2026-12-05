/** The shell's notification control must be visible and actually go somewhere. */
import { describe, it, expect, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';

import AppShell from './AppShell';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

describe('the plan card', () => {
  it('does not tell a free user they already have Pro', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(createElement(AppShell, {
        currentView: 'dashboard', onNavigate: vi.fn(), userName: 'Free Student',
        tier: 'free', trialDaysLeft: 0, totalItems: 2, notesCount: 1,
        dueFlashcards: 0, accentId: 'violet', onAccentChange: vi.fn(),
        onOpenCommandPalette: vi.fn(), onOpenPricing: vi.fn(), onSignOut: vi.fn(),
        children: createElement('div'),
      }));
    });
    expect(container.textContent).toContain('Free plan');
    expect(container.textContent).not.toContain('You are on the Pro plan');
    await act(async () => root.unmount());
  });
});

describe('the shell notification control', () => {
  it('shows a bell and opens notification settings', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    const onOpenNotifications = vi.fn();
    await act(async () => {
      root.render(createElement(AppShell, {
        currentView: 'dashboard', onNavigate: vi.fn(), userName: 'Test Student',
        tier: 'pro', trialDaysLeft: 0, totalItems: 0, notesCount: 0,
        dueFlashcards: 0, accentId: 'violet', onAccentChange: vi.fn(),
        onOpenCommandPalette: vi.fn(), onOpenPricing: vi.fn(), onSignOut: vi.fn(),
        onOpenNotifications,
        children: createElement('div'),
      }));
    });
    const button = container.querySelector('button[title="Notifications"]') as HTMLButtonElement;
    expect(button.querySelector('svg')).not.toBeNull();
    await act(async () => { button.click(); });
    expect(onOpenNotifications).toHaveBeenCalledTimes(1);
    await act(async () => root.unmount());
  });
});
