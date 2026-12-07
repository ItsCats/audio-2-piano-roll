/**
 * "Report this link" on a share page: a reason, optional details and an optional way to reach the
 * reporter (netlify/share/core.ts handleReport). Copyright owners are pointed to the copyright notice
 * form on the Copyright page, which is what a removal for copyright needs.
 */
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Flag, Loader2 } from 'lucide-react';
import { Button, Modal, cn } from '../ui';
import { sendReport } from '../../lib/share/api';

type Reason = 'copyright' | 'offensive' | 'spam' | 'other';
const REASONS: { value: Reason; label: string }[] = [
  { value: 'copyright', label: 'It uses my copyrighted work' },
  { value: 'offensive', label: 'Offensive or abusive title or text' },
  { value: 'spam', label: 'Spam or a misleading link' },
  { value: 'other', label: 'Something else' },
];

export const fieldClass = 'focus-ring w-full rounded-[10px] border border-ink-600 bg-ink-800 px-3 py-2 text-[13px] text-ink-50 placeholder:text-ink-400';

export function ReportDialog({ open, onClose, id, url }: { open: boolean; onClose: () => void; id: string; url: string }) {
  const [reason, setReason] = useState<Reason | null>(null);
  const [details, setDetails] = useState('');
  const [contact, setContact] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  const send = async () => {
    if (!reason) return;
    setBusy(true);
    setError(null);
    try {
      await sendReport({ type: 'report', id, reason, ...(details.trim() ? { details: details.trim() } : {}), ...(contact.trim() ? { contact: contact.trim() } : {}) });
      setSent(true);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const close = () => {
    onClose();
    // start fresh next time
    setTimeout(() => {
      setSent(false);
      setReason(null);
      setDetails('');
      setContact('');
      setError(null);
    }, 200);
  };
  const noticeHref = `/copyright?link=${encodeURIComponent(url)}#notice`;

  return (
    <Modal
      open={open}
      onClose={close}
      title="Report this link"
      footer={
        sent ? (
          <Button size="sm" variant="primary" onClick={close}>
            Close
          </Button>
        ) : (
          <>
            <Button size="sm" variant="ghost" onClick={close}>
              Cancel
            </Button>
            <Button size="sm" variant="primary" icon={busy ? <Loader2 size={15} className="animate-spin" /> : <Flag size={15} />} onClick={() => void send()} disabled={!reason || busy} data-testid="report-send">
              Send report
            </Button>
          </>
        )
      }
    >
      <div className="flex flex-col gap-3.5 p-5 text-[13px] leading-relaxed text-ink-200">
        {sent ? (
          <p className="text-ink-100" role="status">
            Thanks, we got your report and will look at it.
          </p>
        ) : (
          <>
            <fieldset className="flex flex-col gap-1.5">
              <legend className="mb-1 font-medium text-ink-50">What’s wrong?</legend>
              {REASONS.map((r) => (
                <label key={r.value} className={cn('flex cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-2', reason === r.value ? 'border-accent-500/60 bg-accent-500/[0.07]' : 'border-ink-700')}>
                  <input type="radio" name="report-reason" value={r.value} checked={reason === r.value} onChange={() => setReason(r.value)} className="accent-[var(--color-accent-500)]" />
                  {r.label}
                </label>
              ))}
            </fieldset>
            {reason === 'copyright' && (
              <p className="rounded-xl border border-ink-700 bg-ink-900/60 p-3">
                If you own the copyright (or act for the owner) and want this link removed, please send a{' '}
                <Link to={noticeHref} className="text-accent-400 hover:underline" onClick={close}>
                  copyright notice
                </Link>{' '}
                instead. A report without one helps us notice a problem, but a removal for copyright needs the notice.
              </p>
            )}
            <label className="flex flex-col gap-1">
              <span className="text-ink-100">Details (optional)</span>
              <textarea value={details} onChange={(e) => setDetails(e.target.value)} maxLength={2000} rows={3} className={fieldClass} />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-ink-100">Your email, if you want a reply (optional)</span>
              <input type="email" value={contact} onChange={(e) => setContact(e.target.value)} maxLength={200} autoComplete="email" className={cn(fieldClass, 'h-9 py-0')} />
            </label>
            <p className="text-[12px] text-ink-400">
              We use what you send only to look into this report. See <Link to="/privacy#share-links" className="text-accent-400 hover:underline" onClick={close}>Privacy</Link>.
            </p>
            {error && (
              <p className="text-bad" role="alert">
                {error}
              </p>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
