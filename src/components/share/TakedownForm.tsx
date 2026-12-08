/**
 * The copyright notice (takedown request) form on the Copyright page. It is sent to
 * /api/share-report and stored for the owner to review; nothing is removed automatically.
 * `?link=` in the page address fills in the link (the Report dialog on a share page links here).
 */
import { useState } from 'react';
import { Loader2, Send } from 'lucide-react';
import { Button, cn } from '../ui';
import { sendReport } from '../../lib/share/api';
import { fieldClass } from './ReportDialog';
import { COPYRIGHT_EMAIL } from '../../lib/site';

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-[13px] font-medium text-ink-100">{label}</span>
      {hint && <span className="text-[12px] text-ink-400">{hint}</span>}
      {children}
    </label>
  );
}

export function TakedownForm({ initialLink = '' }: { initialLink?: string }) {
  const [f, setF] = useState({ name: '', email: '', onBehalfOf: '', address: '', phone: '', work: '', links: initialLink, goodFaith: false, accurate: false, signature: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ref, setRef] = useState<string | null>(null);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  const links = f.links
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const ready = f.name.trim().length > 1 && /\S+@\S+\.\S+/.test(f.email) && f.work.trim().length > 2 && links.length > 0 && f.goodFaith && f.accurate && f.signature.trim().length > 1;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    try {
      const r = await sendReport({
        type: 'takedown',
        name: f.name.trim(),
        email: f.email.trim(),
        ...(f.onBehalfOf.trim() ? { onBehalfOf: f.onBehalfOf.trim() } : {}),
        ...(f.address.trim() ? { address: f.address.trim() } : {}),
        ...(f.phone.trim() ? { phone: f.phone.trim() } : {}),
        work: f.work.trim(),
        links,
        goodFaith: f.goodFaith,
        accurate: f.accurate,
        signature: f.signature.trim(),
      });
      setRef(r || 'received');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (ref)
    return (
      <div className="rounded-xl border border-ok/40 bg-ok/10 p-4 text-[14px] text-ink-100" role="status" data-testid="takedown-sent">
        <p className="font-medium">We received your notice.</p>
        <p className="mt-1">
          {ref !== 'received' && (
            <>
              Reference: <span className="font-mono">{ref}</span>.{' '}
            </>
          )}
          We’ll review it and reply to {f.email.trim()}.
        </p>
      </div>
    );

  return (
    <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-3.5 rounded-xl border border-ink-700 bg-ink-900/40 p-4" data-testid="takedown-form">
      <div className="grid gap-3.5 sm:grid-cols-2">
        <Field label="Your full name">
          <input value={f.name} onChange={(e) => set('name', e.target.value)} maxLength={120} autoComplete="name" required className={cn(fieldClass, 'h-9 py-0')} />
        </Field>
        <Field label="Your email">
          <input type="email" value={f.email} onChange={(e) => set('email', e.target.value)} maxLength={200} autoComplete="email" required className={cn(fieldClass, 'h-9 py-0')} />
        </Field>
        <Field label="Company or owner you act for (optional)">
          <input value={f.onBehalfOf} onChange={(e) => set('onBehalfOf', e.target.value)} maxLength={200} autoComplete="organization" className={cn(fieldClass, 'h-9 py-0')} />
        </Field>
        <Field label="Phone (optional)">
          <input type="tel" value={f.phone} onChange={(e) => set('phone', e.target.value)} maxLength={50} autoComplete="tel" className={cn(fieldClass, 'h-9 py-0')} />
        </Field>
      </div>
      <Field label="Mailing address (optional)">
        <textarea value={f.address} onChange={(e) => set('address', e.target.value)} maxLength={300} rows={2} autoComplete="street-address" className={fieldClass} />
      </Field>
      <Field label="The work you own" hint="For example: the song’s title, who wrote it, and a link to it.">
        <textarea value={f.work} onChange={(e) => set('work', e.target.value)} maxLength={2000} rows={3} required className={fieldClass} />
      </Field>
      <Field label="Share link(s) to remove" hint="One per line, like https://piano2vision.com/s/AbCd1234 (up to 20).">
        <textarea value={f.links} onChange={(e) => set('links', e.target.value)} maxLength={6000} rows={2} required className={cn(fieldClass, 'font-mono')} />
      </Field>
      <label className="flex cursor-pointer items-start gap-2.5 text-[13px] text-ink-200">
        <input type="checkbox" checked={f.goodFaith} onChange={(e) => set('goodFaith', e.target.checked)} className="mt-[3px] h-4 w-4 shrink-0 accent-[var(--color-accent-500)]" />
        <span>I believe in good faith that the use described above is not authorized by the copyright owner, its agent, or the law.</span>
      </label>
      <label className="flex cursor-pointer items-start gap-2.5 text-[13px] text-ink-200">
        <input type="checkbox" checked={f.accurate} onChange={(e) => set('accurate', e.target.checked)} className="mt-[3px] h-4 w-4 shrink-0 accent-[var(--color-accent-500)]" />
        <span>The information in this notice is accurate, and under penalty of perjury, I am the owner of the copyright or authorized to act on the owner’s behalf.</span>
      </label>
      <Field label="Signature" hint="Type your full name. This is your electronic signature.">
        <input value={f.signature} onChange={(e) => set('signature', e.target.value)} maxLength={120} required className={cn(fieldClass, 'h-9 py-0')} />
      </Field>
      {error && (
        <p className="text-[13px] text-bad" role="alert">
          {error} You can also email the notice to <a href={`mailto:${COPYRIGHT_EMAIL}`} className="underline">{COPYRIGHT_EMAIL}</a>.
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" size="md" variant="primary" icon={busy ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />} disabled={!ready || busy}>
          Send copyright notice
        </Button>
        <span className="text-[12px] text-ink-400">We use these details only to check the notice and to contact you (see Privacy).</span>
      </div>
    </form>
  );
}
