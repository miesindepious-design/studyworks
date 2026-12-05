/** Export choices for one note. The menu exists only while it is open. */
import { useState } from 'react';
import { IconClipboard, IconFile, IconNotes, IconPrinter, IconUpload } from './icons';

interface Props {
  onMarkdown: () => void;
  onPlainText: () => void;
  onCopy: () => void;
  onPdf: () => void;
}

export default function NoteExportMenu({ onMarkdown, onPlainText, onCopy, onPdf }: Props) {
  const [open, setOpen] = useState(false);
  const choose = (action: () => void) => {
    setOpen(false);
    action();
  };
  const itemStyle = { width: '100%', justifyContent: 'flex-start' } as const;

  return (
    <div style={{ position: 'relative' }}>
      <button
        type="button"
        className="btn btn-ghost btn-xs"
        title="Export"
        aria-label="Export note"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(value => !value)}
      ><IconUpload size={14} /></button>
      {open && (
        <div
          role="menu"
          aria-label="Export note"
          style={{ position: 'absolute', right: 0, top: '110%', zIndex: 40, background: 'var(--surface-1)', border: '1px solid var(--border)', borderRadius: 'var(--radius)', padding: '4px', boxShadow: 'var(--shadow-lg)', minWidth: '150px' }}
        >
          <button type="button" role="menuitem" className="btn btn-ghost btn-xs" style={itemStyle} onClick={() => choose(onMarkdown)}><IconFile size={14} /> Markdown</button>
          <button type="button" role="menuitem" className="btn btn-ghost btn-xs" style={itemStyle} onClick={() => choose(onPlainText)}><IconNotes size={14} /> Plain Text</button>
          <button type="button" role="menuitem" className="btn btn-ghost btn-xs" style={itemStyle} onClick={() => choose(onCopy)}><IconClipboard size={14} /> Copy</button>
          <button type="button" role="menuitem" className="btn btn-ghost btn-xs" style={itemStyle} onClick={() => choose(onPdf)}><IconPrinter size={14} /> PDF</button>
        </div>
      )}
    </div>
  );
}
