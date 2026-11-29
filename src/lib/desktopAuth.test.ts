/**
 * The desktop sign-in handoff.
 *
 * The bug this guards against: Tauri injects `window.__TAURI__` into the
 * page *after* the app's scripts start, so a module-level check for it runs
 * too early and is forever false. That silently disables the whole handoff —
 * the app never picks up the code, and nothing says why.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { isTauri, whenTauriReady, desktopAuthDeepLink } from './desktopAuth';

describe('isTauri', () => {
  afterEach(() => {
    delete (window as any).__TAURI__;
  });

  it('is decided when it is used, not when the module was loaded', () => {
    // The module was imported before the desktop shell injected its global.
    expect(isTauri()).toBe(false);

    // Now the shell appears.
    (window as any).__TAURI__ = {};
    expect(isTauri()).toBe(true);
  });
});

describe('whenTauriReady', () => {
  afterEach(() => {
    delete (window as any).__TAURI__;
  });

  it('resolves as soon as the desktop shell appears', async () => {
    expect(await whenTauriReady(1000)).toBe(false); // never appears
    setTimeout(() => { (window as any).__TAURI__ = {}; }, 30);
    expect(await whenTauriReady(2000)).toBe(true);
  });

  it('gives up instead of waiting forever', async () => {
    const started = Date.now();
    expect(await whenTauriReady(120)).toBe(false);
    expect(Date.now() - started).toBeLessThan(1500);
  });
});

describe('desktopAuthDeepLink', () => {
  it('carries the code to the app', () => {
    expect(desktopAuthDeepLink('abc-123')).toBe('studyworks://auth/callback?code=abc-123');
  });

  it('escapes a code that needs it', () => {
    expect(desktopAuthDeepLink('a b&c')).toContain('code=a%20b%26c');
  });
});
