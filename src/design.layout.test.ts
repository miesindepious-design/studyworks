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
 * Every declaration block for a selector, wherever it lives — including the
 * ones nested inside media queries, which `rule` cannot reach because they
 * are indented. A selector that is overridden at several breakpoints needs
 * all of its blocks inspected, or a stale override passes unnoticed.
 */
function blocks(selector: string): string[] {
  const needle = `${selector} {`;
  const found: string[] = [];
  let from = 0;
  for (;;) {
    const at = css.indexOf(needle, from);
    if (at < 0) return found;
    const lineStart = css.lastIndexOf('\n', at) + 1;
    // A real selector starts its line; anything else is a longer selector
    // that happens to end the same way.
    if (!/^\s*$/.test(css.slice(lineStart, at))) {
      from = at + needle.length;
      continue;
    }
    const open = css.indexOf('{', at);
    const close = css.indexOf('}', open);
    found.push(css.slice(open + 1, close));
    from = close;
  }
}

/** Every value a property takes for a selector, across all its blocks. */
function values(selector: string, property: string): string[] {
  return blocks(selector).flatMap((body) =>
    // Comments are stripped first: these rules are heavily commented, and a
    // declaration that follows one is preceded by `*/` rather than by `;`.
    body
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .split(';')
      .map((declaration) => declaration.split(':'))
      .filter(([name]) => name?.trim() === property)
      .map((rest) => rest.slice(1).join(':').trim()),
  );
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

/**
 * The microphone and the Ask launcher must not want the same corner.
 *
 * Both are `position: fixed` in the bottom-right, and the microphone has the
 * higher z-index (900 against 60), so when the launcher was pinned at
 * `right: 22px` the 46px microphone sat on top of it and the "Ask" label was
 * simply not there. The launcher now sits beside the microphone, and its
 * offset is written in terms of the microphone's own width and inset rather
 * than as a second guess at the same number.
 *
 * These assertions are on the numbers because the two blocks that must agree
 * are far apart in the file, in different media queries, and jsdom has no
 * layout to catch the disagreement.
 */
describe('the floating controls share the corner instead of stacking', () => {
  /** The `Npx` inset out of `calc(var(--sw-mic-size) + Npx + var(--sw-fab-gap))`. */
  const insetOf = (value: string): string => {
    const match = value.match(/var\(--sw-mic-size\)\s*\+\s*([^+\s]+)\s*\+\s*var\(--sw-fab-gap\)/);
    if (!match) throw new Error(`the launcher's offset is not derived from the microphone: ${value}`);
    return match[1];
  };

  it('offsets the launcher by the microphone, never by a bare value', () => {
    const rights = values('.sw-copilot-fab', 'right');
    expect(rights.length).toBeGreaterThan(0);
    // A plain `22px` here is the bug: it is a second opinion about where the
    // microphone is, and the two opinions drift.
    for (const right of rights) insetOf(right);
  });

  it('uses the microphone’s own inset at each breakpoint', () => {
    const fabInsets = values('.sw-copilot-fab', 'right').map(insetOf).sort();
    const micInsets = values('.mia-voice', 'right').sort();
    expect(fabInsets).toEqual(micInsets);
  });

  it('puts the launcher on the microphone’s baseline', () => {
    expect(values('.sw-copilot-fab', 'bottom')).toEqual(values('.mia-voice', 'bottom'));
  });

  it('leaves the microphone the higher layer, so neither hides the other', () => {
    expect(rule('.mia-voice')).toMatch(/z-index:\s*\d+/);
    expect(rule('.sw-copilot-fab')).toMatch(/z-index:\s*\d+/);
  });

  it('stops the composer short of the pair on a wide screen', () => {
    // On a phone the two controls sit below the composer instead, which the
    // bottom padding on `.sw-chat-dock` handles; on a desktop they sit beside
    // it, and without this the launcher's left edge lands on the send button.
    const reserved = values('.sw-chat-dock', 'padding-right');
    expect(reserved.some((value) => /var\(--sw-mic-size\)/.test(value) && /var\(--sw-fab-w\)/.test(value))).toBe(
      true,
    );
  });
});
