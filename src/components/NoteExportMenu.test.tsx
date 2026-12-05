/** A note's export choices belong behind the Export button, not permanently open. */
import { describe, it, expect, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';

import NoteExportMenu from './NoteExportMenu';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

describe('the note export menu', () => {
  it('opens on demand and closes after a choice', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    const onMarkdown = vi.fn();
    const props = { onMarkdown, onPlainText: vi.fn(), onCopy: vi.fn(), onPdf: vi.fn() };
    await act(async () => root.render(createElement(NoteExportMenu, props)));
    expect(container.textContent).not.toContain('Plain Text');

    const trigger = container.querySelector('button[aria-label="Export note"]') as HTMLButtonElement;
    await act(async () => { trigger.click(); });
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(container.textContent).toContain('Plain Text');

    const markdown = Array.from(container.querySelectorAll('button')).find(b => (b.textContent || '').includes('Markdown'))!;
    await act(async () => { markdown.click(); });
    expect(onMarkdown).toHaveBeenCalledTimes(1);
    expect(container.textContent).not.toContain('Plain Text');
    await act(async () => root.unmount());
  });
});
