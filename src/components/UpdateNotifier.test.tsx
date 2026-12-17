/** Updates are checked on startup, but installed only after consent. */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import UpdateNotifier from './UpdateNotifier';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
let invoke: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.useFakeTimers();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  invoke = vi.fn();
  (window as any).__TAURI__ = { core: { invoke } };
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  delete (window as any).__TAURI__;
  vi.useRealTimers();
});

describe('the updater consent flow', () => {
  it('checks on startup but installs only after Install now', async () => {
    invoke.mockImplementation((command: string) => {
      if (command === 'check_for_updates') {
        return Promise.resolve(JSON.stringify({ status: 'available', version: '9.9.9', notes: 'Test release' }));
      }
      if (command === 'install_update') {
        return Promise.resolve(JSON.stringify({ status: 'installed' }));
      }
      throw new Error(`unexpected command ${command}`);
    });

    await act(async () => { root.render(createElement(UpdateNotifier)); });
    await act(async () => { vi.advanceTimersByTime(3100); await Promise.resolve(); });

    expect(container.textContent).toContain('StudyWorks 9.9.9 is available');
    expect(invoke).toHaveBeenCalledWith('check_for_updates');
    expect(invoke).not.toHaveBeenCalledWith('install_update');

    const install = Array.from(container.querySelectorAll('button')).find(b => (b.textContent || '').includes('Install now'))!;
    await act(async () => { install.click(); await Promise.resolve(); });
    expect(invoke).toHaveBeenCalledWith('install_update');
    expect(container.textContent).toContain('Update installed');
  });

  it('shows an installation failure instead of reporting success', async () => {
    invoke.mockImplementation((command: string) => {
      if (command === 'check_for_updates') {
        return Promise.resolve(JSON.stringify({ status: 'available', version: '9.9.9', notes: '' }));
      }
      if (command === 'install_update') return Promise.reject(new Error('Signature rejected'));
      throw new Error(`unexpected command ${command}`);
    });

    await act(async () => { root.render(createElement(UpdateNotifier)); });
    await act(async () => { vi.advanceTimersByTime(3100); await Promise.resolve(); });
    const install = Array.from(container.querySelectorAll('button')).find(b => (b.textContent || '').includes('Install now'))!;
    await act(async () => { install.click(); await Promise.resolve(); });

    expect(container.textContent).toContain('Signature rejected');
    expect(container.textContent).not.toContain('Update installed');
  });
});

describe('the corner update card', () => {
  it('shows in a corner card and remembers Later for that version', async () => {
    if (typeof localStorage === 'undefined') {
      const map = new Map<string, string>();
      (globalThis as any).localStorage = {
        getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
        setItem: (k: string, v: string) => { map.set(k, String(v)); },
        removeItem: (k: string) => { map.delete(k); },
        clear: () => { map.clear(); },
      };
    }
    localStorage.clear();
    invoke.mockImplementation((command: string) => {
      if (command === 'check_for_updates') {
        return Promise.resolve(JSON.stringify({ status: 'available', version: '9.9.9', notes: 'A long release note '.repeat(20) }));
      }
      throw new Error('unexpected command ' + command);
    });

    await act(async () => { root.render(createElement(UpdateNotifier)); });
    await act(async () => { vi.advanceTimersByTime(3100); await Promise.resolve(); });
    expect(container.querySelector('.update-card')).not.toBeNull();
    expect(container.textContent).toContain('StudyWorks 9.9.9 is available');

    const later = Array.from(container.querySelectorAll('button')).find(b => (b.textContent || '').trim() === 'Later')!;
    await act(async () => { later.click(); await Promise.resolve(); });
    expect(container.querySelector('.update-card')).toBeNull();
    expect(localStorage.getItem('studyworks:updateDismissedVersion')).toBe('9.9.9');

    // Same version on the next launch stays quiet.
    await act(async () => root.unmount());
    root = createRoot(container);
    await act(async () => { root.render(createElement(UpdateNotifier)); });
    await act(async () => { vi.advanceTimersByTime(3100); await Promise.resolve(); });
    expect(container.querySelector('.update-card')).toBeNull();
  });
});
