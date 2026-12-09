/**
 * The agent page has to be exactly one screen tall.
 *
 * This is a contract test on the stylesheet because the failure is invisible
 * to jsdom: there is no layout, so a broken height chain looks like a
 * perfectly good component tree. In the browser it meant the conversation
 * grew the page instead of scrolling inside it, and `overscroll-behavior:
 * contain` on the thread then stopped the wheel reaching the document, so the
 * page was frozen on the first prompt and reply with the composer below the
 * fold.
 *
 * The rule that was missing: `.sw-content` sets `flex: 1`, and a flex-basis
 * wins over `height` on the main axis, so `.sw-content-agent`'s viewport
 * height was silently ignored. `flex: none` is what makes it apply.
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
