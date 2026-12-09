/**
 * Layout contracts that only a stylesheet can break.
 *
 * These are tests on `design.css` because the failures are invisible to
 * jsdom: there is no layout, so a broken height chain or a fixed minimum
 * width looks like a perfectly good component tree. Both of these were
 * real, and both looked like "the page is frozen" and "the topbar is cut
 * off" in a browser.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const css = readFileSync(resolve(__dirname, 'design.css'), 'utf8');

/** The declarations of one top-level rule, without its selector. */
function rule(selector: string): string {
  const start = css.indexOf(`\n${selector} {`);
  if (start < 0) throw new Error(`${selector} is not in design.css`);
  const open = css.indexOf('{', start);
  const close = css.indexOf('}', open);
  return css.slice(open + 1, close);
}

/**
 * The agent page has to be exactly one screen tall.
 *
 * The rule that was missing: `.sw-content` sets `flex: 1`, and a flex-basis
 * wins over `height` on the main axis, so `.sw-content-agent`'s viewport
 * height was silently ignored. The conversation grew the page instead of
 * scrolling inside it, and `overscroll-behavior: contain` on the thread then
 * stopped the wheel reaching the document, so the page was frozen on the
 * first prompt and reply with the composer below the fold.
 */
describe('the agent page is one screen tall', () => {
  it('gives the agent column a viewport height that is not overridden', () => {
    const body = rule('.sw-content-agent');
    expect(body).toMatch(/flex:\s*none/);
    expect(body).toMatch(/height:\s*calc\(100dvh - var\(--sw-topbar-h\)\)/);
    expect(body).toMatch(/min-height:\s*0/);
  });

  it('lets the page fill that column', () => {
    expect(rule('.page-content-agent')).toMatch(/height:\s*100%/);
  });

  it('gives the chat a bounded row to scroll in', () => {
    expect(rule('.sw-chat')).toMatch(/grid-template-rows:\s*auto minmax\(0,\s*1fr\) auto/);
    expect(rule('.sw-chat-scroll')).toMatch(/overflow-y:\s*auto/);
    expect(rule('.sw-chat-scroll')).toMatch(/min-height:\s*0/);
  });
});

/**
 * The topbar has to give way before it runs off the edge.
 *
 * The search field used to be `min-width: 260px`, which is a floor, not a
 * width. At a 960px window the row was 761px inside a 716px bar and the
 * rightmost controls — the level badge and the achievements trophy — were
 * cut off by the window edge. Every item that can shrink needs to be able
 * to, and the page title keeps its width because it is the point of the bar.
 */
describe('the topbar gives way instead of overflowing', () => {
  it('lets the search field shrink and ellipsise', () => {
    const body = rule('.sw-search');
    expect(body).toMatch(/flex:\s*0 1 260px/);
    expect(body).toMatch(/min-width:\s*0/);
    expect(rule('.sw-search-text')).toMatch(/text-overflow:\s*ellipsis/);
  });

  it('keeps the page title, capped so it cannot crowd the controls', () => {
    const body = rule('.sw-topbar-title');
    expect(body).toMatch(/flex:\s*0 0 auto/);
    expect(body).toMatch(/max-width:\s*40%/);
  });

  it('lets the actions row shrink', () => {
    expect(rule('.sw-topbar-actions')).toMatch(/min-width:\s*0/);
  });
});
