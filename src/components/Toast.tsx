import { useEffect, useState, type ReactNode } from 'react';

import { IconAlert, IconCheck, IconClose } from '../components/icons';
interface ToastProps {
  message: string;
  type: 'success' | 'error' | 'info';
  onClose: () => void;
}

/**
 * The mark and the colour for each kind of message.
 *
 * A toast is a flat sheet of colour with one line on it — no gradient, no
 * shadow bloom, no second hue. The distinction between success, error and
 * information is carried by a single mark and a single flat fill.
 */
const CONFIG: Record<ToastProps['type'], { icon: ReactNode; bg: string }> = {
  success: { icon: <IconCheck size={16} />, bg: '#127a4d' },
  error:   { icon: <IconAlert size={16} />, bg: '#b3261e' },
  info:    { icon: <IconAlert size={16} />, bg: '#1c4f8b' },
};

export default function Toast({ message, type, onClose }: ToastProps) {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    // trigger entrance
    requestAnimationFrame(() => setVisible(true));
    const timer = setTimeout(() => {
      setVisible(false);
      setTimeout(onClose, 250);
    }, 3500);
    return () => clearTimeout(timer);
  }, [onClose]);

  const { icon, bg } = CONFIG[type];

  return (
    <div style={{
      background: bg,
      color: '#fff',
      padding: '0.7rem 1rem',
      borderRadius: 'var(--sw-r, 7px)',
      boxShadow: '0 4px 14px rgb(0 0 0 / .18)',
      display: 'flex',
      alignItems: 'center',
      gap: '0.625rem',
      fontSize: '0.875rem',
      fontWeight: 500,
      maxWidth: '340px',
      opacity: visible ? 1 : 0,
      transform: visible ? 'none' : 'translateX(24px)',
      transition: 'opacity 200ms ease, transform 200ms ease',
      cursor: 'pointer',
    }} onClick={() => { setVisible(false); setTimeout(onClose, 200); }}>
      <span style={{ display: 'grid', placeItems: 'center', flexShrink: 0 }}>{icon}</span>
      <span style={{ flex: 1 }}>{message}</span>
      <span style={{ opacity: 0.7, fontSize: '0.75rem', marginLeft: '0.25rem' }}><IconClose size={14} /></span>
    </div>
  );
}
