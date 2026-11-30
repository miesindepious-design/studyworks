import { createPortal } from 'react-dom';

import { IconClose } from '../components/icons';

interface ConfirmModalProps {
  title:       string;
  description: string;
  confirmLabel?: string;
  cancelLabel?:  string;
  danger?:       boolean;
  onConfirm:   () => void;
  onCancel:    () => void;
}

export default function ConfirmModal({
  title, description, confirmLabel = 'Confirm', cancelLabel = 'Cancel',
  danger = false, onConfirm, onCancel,
}: ConfirmModalProps) {
  const panel = (
    <div className="modal-backdrop" onClick={onCancel}>
      <div
        className="modal-panel"
        onClick={e => e.stopPropagation()}
      >
        <div className="modal-header">
          <span className="modal-title">{title}</span>
          <button className="btn btn-ghost btn-sm" onClick={onCancel} style={{ color: 'var(--text-3)' }}><IconClose size={15} /></button>
        </div>
        <div className="modal-body">
          <p style={{ lineHeight: 1.7, fontSize: '0.9375rem', color: 'var(--text-2)' }}>{description}</p>
        </div>
        <div className="modal-footer">
          <button className="btn btn-secondary" onClick={onCancel}>{cancelLabel}</button>
          <button
            className={`btn ${danger ? 'btn-danger' : 'btn-primary'}`}
            onClick={() => { onConfirm(); }}
            style={danger ? { background: 'var(--danger)', color: '#fff', border: 'none' } : undefined}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );

  // The confirmation is rendered at the top level, not where it was asked
  // for.
  //
  // A modal is `position: fixed`, which normally means the screen. But an
  // ancestor with a transform — and the page wrapper animates in, leaving a
  // transform behind — captures that, so the modal is placed against the
  // whole page instead. On a long page it lands thousands of pixels below
  // the fold: the student sees a blurred screen and no dialog at all.
  //
  // Rendering outside the page tree means no ancestor can capture it.
  if (typeof document === 'undefined') return null;
  return createPortal(panel, document.body);
}
