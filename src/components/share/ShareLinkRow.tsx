/** One share link made on this device: the address, Copy, Share (phones) and Delete. */
import { useRef, useState } from 'react';
import { Check, Copy, ExternalLink, Share2, Trash2 } from 'lucide-react';
import { Button } from '../ui';
import { deleteShare, type MyShare } from '../../lib/share/api';
import { toast } from '../../state/toastStore';

export async function copyText(text: string, input?: HTMLInputElement | null): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // older browsers: select it so the user can copy by hand
    input?.focus();
    input?.select();
    return false;
  }
}

export function ShareLinkRow({ share, showTitle, onDeleted }: { share: MyShare; showTitle?: boolean; onDeleted?: () => void }) {
  const [copied, setCopied] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  const copy = async () => {
    if (await copyText(share.url, inputRef.current)) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    }
  };
  const remove = async () => {
    setBusy(true);
    try {
      await deleteShare(share);
      toast.success('Link deleted', 'It no longer opens for anyone.');
      onDeleted?.();
    } catch (e) {
      toast.error('Couldn’t delete the link', (e as Error).message);
    } finally {
      setBusy(false);
      setConfirm(false);
    }
  };
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-ink-700 bg-ink-900/60 p-3" data-testid="share-link-row">
      {showTitle && (
        <div className="flex items-baseline justify-between gap-2">
          <span className="truncate text-[13px] font-medium text-ink-50">{share.title || 'Untitled'}</span>
          <span className="shrink-0 text-[11.5px] text-ink-400">{new Date(share.created).toLocaleDateString()}</span>
        </div>
      )}
      <div className="flex items-center gap-1.5">
        <input
          ref={inputRef}
          readOnly
          value={share.url}
          onFocus={(e) => e.currentTarget.select()}
          aria-label="Share link"
          className="focus-ring h-9 min-w-0 flex-1 rounded-[10px] border border-ink-600 bg-ink-800 px-3 font-mono text-[12.5px] text-ink-50"
        />
        <Button size="sm" variant="primary" icon={copied ? <Check size={15} /> : <Copy size={15} />} onClick={() => void copy()} className="max-sm:h-9">
          {copied ? 'Copied' : 'Copy'}
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {canShare && (
          <Button size="sm" variant="subtle" icon={<Share2 size={14} />} onClick={() => void navigator.share({ url: share.url, title: share.title }).catch(() => {})}>
            Share…
          </Button>
        )}
        <a href={share.url} target="_blank" rel="noopener noreferrer" className="focus-ring inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[13px] text-ink-200 hover:bg-ink-700/60 hover:text-ink-50">
          <ExternalLink size={14} /> Open
        </a>
        <span className="flex-1" />
        {confirm ? (
          <span className="flex items-center gap-1.5">
            <span className="text-[12px] text-ink-300">Delete for everyone?</span>
            <Button size="sm" variant="danger" onClick={() => void remove()} disabled={busy}>
              Delete
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setConfirm(false)} disabled={busy}>
              Keep
            </Button>
          </span>
        ) : (
          <Button size="sm" variant="ghost" icon={<Trash2 size={14} />} onClick={() => setConfirm(true)}>
            Delete this link
          </Button>
        )}
      </div>
    </div>
  );
}
