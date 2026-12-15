/**
 * Phase2Tools — folder sharing, email-to-save, and support inbox.
 *
 * Self-contained: fetches its own share list, inbound address, and tickets.
 * Rendered inside SettingsView. Folder sharing is Pro-only (enforced server
 * side too); the UI shows an upgrade nudge for free users.
 */
import { useEffect, useState, type ReactNode } from 'react';
import type { Folder } from '../types';
import {
  listShares, createShare, revokeShare, type FolderShare, type ShareRole,
  getInboundAddress, type InboundAddress,
  listTickets, createTicket, type SupportTicket,
} from '../api/phase2';
import { IconChat, IconFolder, IconLink, IconMail } from '../components/icons';
import { tierAtLeast } from '../config/plans';
interface Props {
  folders: Folder[];
  tier: string;
  onAddToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
  /** True when the settings search doesn't match these cards — hide them. */
  filtered?: boolean;
}

export default function Phase2Tools({ folders, tier, onAddToast, filtered = false }: Props) {
  const isPro = tierAtLeast(tier, 'pro');
  const isMax = tierAtLeast(tier, 'max');

  // ── Folder sharing ──────────────────────────────────────────────────────────
  const [shares, setShares] = useState<FolderShare[]>([]);
  const [shareFolder, setShareFolder] = useState('');
  const [shareRole, setShareRole] = useState<ShareRole>('viewer');
  const [creating, setCreating] = useState(false);

  // ── Email-to-save ───────────────────────────────────────────────────────────
  const [inbound, setInbound] = useState<InboundAddress | null>(null);

  // ── Support ─────────────────────────────────────────────────────────────────
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (isPro) listShares().then(setShares).catch(() => {});
    if (isPro) getInboundAddress().then(setInbound).catch(() => {});
    listTickets().then(setTickets).catch(() => {});
  }, [isPro]);

  const shareUrl = (token: string) => `${window.location.origin}/shared/${token}`;

  const handleCreateShare = async () => {
    if (!shareFolder) { onAddToast('Pick a folder to share.', 'info'); return; }
    if (shareRole === 'editor' && !isMax) {
      onAddToast('Study-group editor links need the Max plan.', 'info');
      return;
    }
    setCreating(true);
    try {
      const share = await createShare(shareFolder, undefined, shareRole);
      setShares([share, ...shares]);
      await navigator.clipboard?.writeText(shareUrl(share.token)).catch(() => {});
      onAddToast(
        shareRole === 'editor'
          ? 'Study-group link created & copied!'
          : 'Share link created & copied!',
        'success',
      );
    } catch (e: any) {
      onAddToast(e?.message || 'Could not create share link.', 'error');
    } finally {
      setCreating(false);
    }
  };

  const handleRevoke = async (id: string) => {
    try {
      await revokeShare(id);
      setShares(shares.filter(s => s.id !== id));
      onAddToast('Share link revoked.', 'success');
    } catch (e: any) {
      onAddToast(e?.message || 'Could not revoke.', 'error');
    }
  };

  const handleSubmitTicket = async () => {
    if (!subject.trim() || !body.trim()) { onAddToast('Fill in subject and message.', 'info'); return; }
    setSending(true);
    try {
      const t = await createTicket(subject.trim(), body.trim());
      setTickets([t, ...tickets]);
      setSubject(''); setBody('');
      onAddToast('Support request sent!', 'success');
    } catch (e: any) {
      onAddToast(e?.message || 'Could not send.', 'error');
    } finally {
      setSending(false);
    }
  };

  const folderName = (id: string) => folders.find(f => f.id === id)?.name ?? 'Unknown folder';

  /** Each tool sits in its own grid cell so the three cards line up. */
  const panel = (_delay: number, card: ReactNode) => (
    <div className={`sw-settings-cell sw-span-2${filtered ? ' is-filtered' : ''}`}>{card}</div>
  );

  return (
    <>
      {/* ── Folder sharing ── */}
      {panel(0, (
      <div className="card">
        <div className="card-header">
          <span className="card-title"><IconLink size={15} />Folder Sharing</span>
          {!isPro && <span className="tag accent text-xs">Pro</span>}
        </div>
        {!isPro ? (
          <p className="text-sm text-muted">Upgrade to Pro to create read-only share links for your folders.</p>
        ) : (
          <>
            <p className="text-sm text-muted" style={{ marginBottom: '0.75rem' }}>
              Create a public link to any folder. A <strong>viewer</strong> link opens a
              read-only page anybody can look at. An <strong>editor</strong> link turns the
              folder into a study group: classmates who sign in can write in it with you.
            </p>
            <div style={{ display: 'flex', gap: '0.75rem', marginBottom: '1rem', flexWrap: 'wrap' }}>
              <select className="select" value={shareFolder} onChange={e => setShareFolder(e.target.value)} style={{ flex: 1, minWidth: 160 }}>
                <option value="">Select a folder…</option>
                {folders.filter(f => f.id !== 'default').map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
              </select>
              <select
                className="select"
                value={shareRole}
                onChange={e => setShareRole(e.target.value as ShareRole)}
                style={{ width: 130 }}
                aria-label="What the link lets people do"
              >
                <option value="viewer">Viewer</option>
                <option value="editor" disabled={!isMax}>Editor{isMax ? '' : ' (Max)'}</option>
              </select>
              <button className="btn btn-primary" onClick={handleCreateShare} disabled={creating || !shareFolder}>{creating ? 'Creating…' : 'Create link'}</button>
            </div>
            {shares.length === 0 ? (
              <p className="text-sm text-muted">No active share links.</p>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                {shares.map(s => (
                  <div key={s.id} style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', background: 'var(--surface-2)', padding: '0.5rem 0.75rem', borderRadius: 'var(--radius)', border: '1px solid var(--border)' }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div className="text-sm" style={{ fontWeight: 600 }}>
                        <IconFolder size={15} /> {folderName(s.folderId)}{' '}
                        <span className="tag accent text-xs">{s.role ?? 'viewer'}</span>
                      </div>
                      <div className="text-xs text-muted" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{shareUrl(s.token)}</div>
                    </div>
                    <button className="btn btn-secondary btn-xs" onClick={() => { navigator.clipboard?.writeText(shareUrl(s.token)); onAddToast('Copied!', 'success'); }}>Copy</button>
                    <button className="btn btn-ghost btn-xs" style={{ color: 'var(--danger)' }} onClick={() => handleRevoke(s.id)}>Revoke</button>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>
      ))}

      {/* ── Email-to-save ── */}
      {panel(60, (
      <div className="card">
        <div className="card-header">
          <span className="card-title"><IconMail size={15} />Save by Email</span>
          {!isPro && <span className="tag accent text-xs">Pro</span>}
        </div>
        {!isPro ? (
          <p className="text-sm text-muted">Upgrade to Pro to get your personal email-to-save address.</p>
        ) : inbound?.enabled && inbound.address ? (
          <>
            <p className="text-sm text-muted" style={{ marginBottom: '0.75rem' }}>Email anything to this address and it becomes a note automatically:</p>
            <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
              <code style={{ flex: 1, background: 'var(--surface-2)', padding: '0.5rem 0.75rem', borderRadius: 'var(--radius)', border: '1px solid var(--border)', fontSize: '0.8125rem', overflow: 'hidden', textOverflow: 'ellipsis' }}>{inbound.address}</code>
              <button className="btn btn-secondary btn-sm" onClick={() => { navigator.clipboard?.writeText(inbound.address!); onAddToast('Copied!', 'success'); }}>Copy</button>
            </div>
          </>
        ) : (
          <p className="text-sm text-muted">Email-to-save isn't configured on this server yet. Once an inbound email domain is set up, your personal save address will appear here.</p>
        )}
      </div>
      ))}

      {/* ── Support ── */}
      {panel(120, (
      <div className="card">
        <div className="card-header"><span className="card-title"><IconChat size={15} /> Contact Support</span></div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem', marginBottom: '1rem' }}>
          <input className="input" placeholder="Subject" value={subject} onChange={e => setSubject(e.target.value)} />
          <textarea className="input" placeholder="How can we help?" value={body} onChange={e => setBody(e.target.value)} rows={4} style={{ resize: 'vertical' }} />
          <button className="btn btn-primary" onClick={handleSubmitTicket} disabled={sending} style={{ alignSelf: 'flex-start' }}>{sending ? 'Sending…' : 'Send message'}</button>
        </div>
        {tickets.length > 0 && (
          <div style={{ borderTop: '1px solid var(--border)', paddingTop: '0.75rem' }}>
            <div className="text-xs text-muted" style={{ marginBottom: '0.5rem', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Your requests</div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
              {tickets.map(t => (
                <div key={t.id} style={{ background: 'var(--surface-2)', padding: '0.625rem 0.75rem', borderRadius: 'var(--radius)', border: '1px solid var(--border)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span className="text-sm" style={{ fontWeight: 600 }}>{t.subject}</span>
                    <span className={`tag text-xs ${t.status === 'open' ? 'accent' : t.status === 'replied' ? 'success' : ''}`}>{t.status}</span>
                  </div>
                  {t.reply && <p className="text-sm" style={{ marginTop: '0.5rem', color: 'var(--success)' }}>↳ {t.reply}</p>}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
      ))}
    </>
  );
}
