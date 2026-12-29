/**
 * /admin: the owner's page for share links (not linked anywhere, kept out of search). Sign in with
 * ADMIN_TOKEN, then review reports and copyright notices, look up a link and its sharer, remove,
 * restore or delete links, block repeat infringers, see the anonymous import and export counts, and check the email alerts. Every call goes to
 * /api/share-admin with the token (src/lib/share/admin.ts); nothing is stored on the server here
 * that the curl commands in docs/DEPLOYMENT.md couldn't do too. Phone first: one column, big buttons.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Ban, Check, ExternalLink, Flag, Loader2, LogOut, Mail, RotateCcw, Search, ShieldAlert, Trash2, Undo2, X } from 'lucide-react';
import { Badge, Button, Modal, cn } from '../components/ui';
import {
  AdminError,
  adminApi,
  refFromHash,
  savedToken,
  saveToken,
  shareIdFrom,
  totalOf,
  type AdminApi,
  type AdminReport,
  type AdminShare,
  type AlertStatus,
  type DayUse,
  type LinkState,
  type ReportStatus,
} from '../lib/share/admin';
import { USE_KINDS, type UseEvent } from '../lib/useKinds';
import { toast } from '../state/toastStore';

const field = 'focus-ring w-full rounded-xl border border-ink-600 bg-ink-850 px-3.5 text-[16px] text-ink-50 placeholder:text-ink-400';
const big = 'h-11 px-4 text-[15px]';

const when = (t: number) => new Date(t).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' });
const REASONS: Record<string, string> = { copyright: 'Copyright', offensive: 'Offensive or harmful', spam: 'Spam or misleading', other: 'Something else' };
const STATUS_TEXT: Record<ReportStatus, string> = { open: 'Open', done: 'Done', rejected: 'Rejected' };

/* ---------------- small pieces ---------------- */

function Choice<T extends string>({ value, options, onChange, label }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="grid grid-cols-2 gap-1 rounded-xl border border-ink-700 bg-ink-900 p-1 sm:flex">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn('focus-ring h-10 flex-1 rounded-lg px-3 text-[14px] font-medium', value === o.value ? 'bg-ink-850 text-ink-50 shadow-sm ring-1 ring-ink-600' : 'text-ink-300 hover:text-ink-100')}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  if (children === undefined || children === null || children === '') return null;
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-[12px] font-medium tracking-wide text-ink-400 uppercase">{label}</dt>
      <dd className="text-[14.5px] leading-relaxed break-words whitespace-pre-wrap text-ink-100">{children}</dd>
    </div>
  );
}

function Busy() {
  return (
    <div className="flex justify-center py-10 text-ink-300">
      <Loader2 className="animate-spin" size={22} aria-label="Loading" />
    </div>
  );
}

/* ---------------- the confirmation dialog ---------------- */

interface ConfirmSpec {
  title: string;
  body: ReactNode;
  confirmLabel: string;
  danger?: boolean;
  /** an optional note field, with this starting text */
  note?: string;
  /** remove a link: copyright (counts a strike) or another reason */
  reason?: 'copyright' | 'other';
  run: (note: string, reason: 'copyright' | 'other') => Promise<void>;
}

/** One dialog per question (the page mounts it with a new key each time), so it starts from `spec`. */
function ConfirmDialog({ spec, onClose }: { spec: ConfirmSpec; onClose: () => void }) {
  const [note, setNote] = useState(spec.note ?? '');
  const [reason, setReason] = useState<'copyright' | 'other'>(spec.reason ?? 'copyright');
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try {
      await spec.run(note.trim(), reason);
      onClose();
    } catch {
      setBusy(false);
    }
  };
  return (
    <Modal
      open
      onClose={busy ? () => {} : onClose}
      title={spec.title}
      footer={
        <>
          <Button className={big} variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button className={big} variant={spec.danger ? 'danger' : 'primary'} onClick={() => void go()} disabled={busy} data-testid="confirm-ok" icon={busy ? <Loader2 size={16} className="animate-spin" /> : undefined}>
            {spec.confirmLabel}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4 p-5 text-[15px] leading-relaxed text-ink-200">
        <div>{spec.body}</div>
        {spec.reason && (
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 font-medium text-ink-50">Why?</legend>
            {(
              [
                ['copyright', 'Copyright notice', 'Counts a strike against the sharer.'],
                ['other', 'Other (spam, offensive)', 'No strike.'],
              ] as const
            ).map(([v, label, hint]) => (
              <label key={v} className={cn('flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border px-3.5 py-2', reason === v ? 'border-accent-500/60 bg-accent-500/[0.07]' : 'border-ink-700')}>
                <input type="radio" name="remove-reason" value={v} checked={reason === v} onChange={() => setReason(v)} className="h-5 w-5 accent-[var(--color-accent-500)]" />
                <span className="flex flex-col">
                  <span className="text-ink-50">{label}</span>
                  <span className="text-[13px] text-ink-400">{hint}</span>
                </span>
              </label>
            ))}
          </fieldset>
        )}
        {spec.note !== undefined && (
          <label className="flex flex-col gap-1.5">
            {/* not text-ink-100: site.css turns that light inside the dialog backdrop (.bg-black/60) */}
            <span className="font-medium text-ink-50">Note (optional, only you see it)</span>
            <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} className={cn(field, 'h-11')} data-testid="confirm-note" />
          </label>
        )}
      </div>
    </Modal>
  );
}

type Ask = (spec: ConfirmSpec) => void;

/** Runs an admin call: a toast on success, the error as a toast (and sign-out on a bad token). */
function useRunner(onBadToken: () => void) {
  return useCallback(
    async <T,>(work: () => Promise<T>, done?: string | ((r: T) => string)): Promise<T> => {
      try {
        const r = await work();
        if (done) toast.success(typeof done === 'string' ? done : done(r));
        return r;
      } catch (e) {
        const msg = e instanceof Error ? e.message : 'Something went wrong.';
        toast.error(msg);
        if (e instanceof AdminError && e.status === 401) onBadToken();
        throw e;
      }
    },
    [onBadToken],
  );
}
type Runner = ReturnType<typeof useRunner>;

/* ---------------- sign in ---------------- */

function SignIn({ onSignedIn, error }: { onSignedIn: (token: string, remember: boolean, alerts: AlertStatus) => void; error: string }) {
  const [token, setToken] = useState('');
  const [remember, setRemember] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(error);
  useEffect(() => setErr(error), [error]);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const t = token.trim();
    if (!t) return;
    setBusy(true);
    setErr('');
    try {
      const alerts = await adminApi(t).alerts();
      onSignedIn(t, remember, alerts);
    } catch (x) {
      setErr(x instanceof Error ? x.message : 'Something went wrong.');
      setBusy(false);
    }
  };
  return (
    <form onSubmit={(e) => void submit(e)} className="panel flex flex-col gap-4 p-5" data-testid="admin-signin">
      <label className="flex flex-col gap-1.5">
        <span className="text-[15px] font-medium text-ink-50">Admin token</span>
        <input
          type="password"
          value={token}
          onChange={(e) => setToken(e.target.value)}
          autoComplete="current-password"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          className={cn(field, 'h-12')}
          aria-describedby="token-hint"
        />
        <span id="token-hint" className="text-[13px] text-ink-400">
          The ADMIN_TOKEN set in Netlify. It stays in this tab and is never put in the address.
        </span>
      </label>
      <label className="flex min-h-11 cursor-pointer items-center gap-3 text-[15px] text-ink-100">
        <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} className="h-5 w-5 accent-[var(--color-accent-500)]" />
        Remember on this tab
      </label>
      {err && (
        <p className="text-[14.5px] text-bad" role="alert">
          {err}
        </p>
      )}
      <Button type="submit" variant="primary" className={cn(big, 'w-full')} disabled={busy || !token.trim()} icon={busy ? <Loader2 size={16} className="animate-spin" /> : undefined}>
        Sign in
      </Button>
    </form>
  );
}

/* ---------------- reports ---------------- */

function LinkLine({ id, state, kind, report, api, run, ask, onChanged, onLookUp }: { id: string; state?: LinkState; kind: AdminReport['kind']; report: AdminReport; api: AdminApi; run: Runner; ask: Ask; onChanged: () => void; onLookUp: (id: string) => void }) {
  const gone = !!state && 'gone' in state;
  const live = state && !('gone' in state) ? state : null;
  const copyright = kind === 'takedown' || report.reason === 'copyright';
  return (
    <li className="flex flex-col gap-2 rounded-xl border border-ink-700 bg-ink-900/50 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-[14px] text-ink-100">{id}</span>
        {live && <span className="min-w-0 text-[14.5px] text-ink-50">“{live.title}”{live.artist ? ` by ${live.artist}` : ''}</span>}
        {gone && <Badge>Deleted</Badge>}
        {live?.removed && <Badge tone="bad">Removed ({live.removed.reason})</Badge>}
        {live && !live.removed && <Badge tone="ok">Live</Badge>}
      </div>
      <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
        <a href={`/s/${id}`} target="_blank" rel="noopener noreferrer" className={cn('focus-ring inline-flex items-center justify-center gap-2 rounded-[10px] border border-ink-700 bg-ink-800 font-medium text-ink-100 hover:bg-ink-700', big)}>
          <ExternalLink size={16} /> Open link
        </a>
        <Button className={big} variant="subtle" icon={<Search size={16} />} onClick={() => onLookUp(id)}>
          Look up
        </Button>
        {live && !live.removed && (
          <Button
            className={cn(big, 'col-span-2')}
            variant="danger"
            icon={<ShieldAlert size={16} />}
            data-testid={`remove-${id}`}
            onClick={() =>
              ask({
                title: 'Remove this link?',
                body: (
                  <>
                    <b className="text-ink-50">“{live.title}”</b> ({id}) stops working for everyone. Its data is kept hidden, so you can restore it after a valid counter-notice.
                  </>
                ),
                confirmLabel: 'Remove link',
                danger: true,
                reason: copyright ? 'copyright' : 'other',
                note: `ref ${report.ref}`,
                run: async (note, reason) => {
                  await run(() => api.remove(id, reason, note || undefined), (r) => (reason === 'copyright' ? `Link removed. The sharer has ${r.strikes} strike${r.strikes === 1 ? '' : 's'}.` : 'Link removed.'));
                  onChanged();
                },
              })
            }
          >
            Remove link
          </Button>
        )}
      </div>
    </li>
  );
}

function ReportCard({ r, links, highlight, api, run, ask, onChanged, onLookUp }: { r: AdminReport; links: Record<string, LinkState>; highlight: boolean; api: AdminApi; run: Runner; ask: Ask; onChanged: () => void; onLookUp: (id: string) => void }) {
  const takedown = r.kind === 'takedown';
  const resolve = async (status: ReportStatus, note?: string) => {
    await run(() => api.resolve(r.ref, status, note), status === 'done' ? 'Marked done.' : status === 'rejected' ? 'Rejected.' : 'Opened again.');
    onChanged();
  };
  return (
    <article id={`report-${r.ref}`} data-testid="report-card" className={cn('panel flex scroll-mt-4 flex-col gap-3.5 p-4 sm:p-5', highlight && 'ring-2 ring-accent-500')}>
      <header className="flex flex-wrap items-center gap-2">
        {takedown ? (
          <Badge tone="bad">
            <ShieldAlert size={12} /> Copyright notice
          </Badge>
        ) : (
          <Badge tone="warn">
            <Flag size={12} /> Report
          </Badge>
        )}
        {!takedown && <span className="text-[15px] font-medium text-ink-50">{REASONS[r.reason ?? 'other'] ?? 'Something else'}</span>}
        <Badge tone={r.status === 'open' ? 'accent' : 'neutral'}>{STATUS_TEXT[r.status]}</Badge>
        <span className="ml-auto text-[13px] text-ink-400">{when(r.at)}</span>
      </header>
      <ul className="flex flex-col gap-2">
        {r.ids.map((id) => (
          <LinkLine key={id} id={id} state={links[id]} kind={r.kind} report={r} api={api} run={run} ask={ask} onChanged={onChanged} onLookUp={onLookUp} />
        ))}
      </ul>
      <dl className="flex flex-col gap-3">
        <Row label="Details">{r.details}</Row>
        <Row label="Contact">{r.contact}</Row>
        {takedown && (
          <>
            <Row label="Name">{r.name}</Row>
            <Row label="Email">{r.email ? <a className="text-accent-400 underline-offset-2 hover:underline" href={`mailto:${r.email}`}>{r.email}</a> : undefined}</Row>
            <Row label="On behalf of">{r.onBehalfOf}</Row>
            <Row label="Address">{r.address}</Row>
            <Row label="Phone">{r.phone}</Row>
            <Row label="The work">{r.work}</Row>
            <Row label="Links as sent">{r.links?.join('\n')}</Row>
            <Row label="Statements">{`Good faith: ${r.goodFaith ? 'yes' : 'no'} · Accurate, under penalty of perjury: ${r.accurate ? 'yes' : 'no'}`}</Row>
            <Row label="Signature">{r.signature}</Row>
          </>
        )}
        <Row label="Your note">{r.note}</Row>
        <Row label="Ref">
          <span className="font-mono text-[13px]">{r.ref}</span>
        </Row>
      </dl>
      <footer className="grid grid-cols-2 gap-2 border-t border-ink-700 pt-3.5 sm:flex sm:flex-wrap">
        {r.status !== 'done' && (
          <Button className={big} variant="primary" icon={<Check size={16} />} onClick={() => void resolve('done').catch(() => {})}>
            Mark done
          </Button>
        )}
        {r.status !== 'rejected' && (
          <Button
            className={big}
            variant="subtle"
            icon={<X size={16} />}
            onClick={() => ask({ title: 'Reject this report?', body: 'It moves to Rejected. Nothing happens to the link.', confirmLabel: 'Reject', note: '', run: (note) => resolve('rejected', note || undefined) })}
          >
            Reject
          </Button>
        )}
        {r.status !== 'open' && (
          <Button className={big} variant="subtle" icon={<Undo2 size={16} />} onClick={() => void resolve('open').catch(() => {})}>
            Open again
          </Button>
        )}
        <Button
          className={big}
          variant="danger"
          icon={<Trash2 size={16} />}
          onClick={() =>
            ask({
              title: 'Delete this report?',
              body: 'The report is deleted for good. Keep copyright notices while a dispute is possible.',
              confirmLabel: 'Delete report',
              danger: true,
              run: async () => {
                await run(() => api.deleteReport(r.ref), 'Report deleted.');
                onChanged();
              },
            })
          }
        >
          Delete report
        </Button>
      </footer>
    </article>
  );
}

function Reports({ api, run, ask, focusRef, onLookUp }: { api: AdminApi; run: Runner; ask: Ask; focusRef: string | null; onLookUp: (id: string) => void }) {
  const [filter, setFilter] = useState<ReportStatus | 'all'>('open');
  const [data, setData] = useState<{ reports: AdminReport[]; links: Record<string, LinkState> } | null>(null);
  const [error, setError] = useState('');
  const focused = useRef(false);
  const load = useCallback(async () => {
    setError('');
    try {
      const j = await api.reports(filter);
      setData({ reports: j.reports, links: j.links ?? {} });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Couldn’t load the reports.');
      if (e instanceof AdminError && e.status === 401) void run(() => Promise.reject(e)).catch(() => {});
    }
  }, [api, filter, run]);
  useEffect(() => {
    setData(null);
    void load();
  }, [load]);
  // #ref=… from an alert email: show that report (in "All" if it isn't open) and scroll to it
  useEffect(() => {
    if (!focusRef || focused.current || !data) return;
    if (!data.reports.some((r) => r.ref === focusRef)) {
      if (filter !== 'all') setFilter('all');
      else focused.current = true;
      return;
    }
    focused.current = true;
    requestAnimationFrame(() => document.getElementById(`report-${focusRef}`)?.scrollIntoView({ block: 'start' }));
  }, [data, focusRef, filter]);
  const empty = filter === 'open' ? 'No open reports. Nice.' : filter === 'all' ? 'No reports yet.' : `No ${filter} reports.`;
  return (
    <section aria-labelledby="reports-h" className="flex flex-col gap-4">
      <h2 id="reports-h" className="sr-only">
        Reports
      </h2>
      <Choice
        label="Show"
        value={filter}
        onChange={setFilter}
        options={[
          { value: 'open', label: 'Open' },
          { value: 'done', label: 'Done' },
          { value: 'rejected', label: 'Rejected' },
          { value: 'all', label: 'All' },
        ]}
      />
      {error && (
        <p className="text-[14.5px] text-bad" role="alert">
          {error}
        </p>
      )}
      {!data && !error && <Busy />}
      {data && !data.reports.length && <p className="panel p-6 text-center text-[15px] text-ink-300" data-testid="reports-empty">{empty}</p>}
      {data?.reports.map((r) => (
        <ReportCard key={r.ref} r={r} links={data.links} highlight={r.ref === focusRef} api={api} run={run} ask={ask} onChanged={() => void load()} onLookUp={onLookUp} />
      ))}
    </section>
  );
}

/* ---------------- look up a link ---------------- */

function Lookup({ api, run, ask, initial }: { api: AdminApi; run: Runner; ask: Ask; initial: string }) {
  const [q, setQ] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [found, setFound] = useState<{ share: AdminShare; strikes: number; blocked: boolean; others: AdminShare[] | null } | null>(null);
  const find = useCallback(
    async (input: string) => {
      const id = shareIdFrom(input);
      setError('');
      if (!id) {
        setError('Enter a link id (8 letters and digits) or paste a share link.');
        return;
      }
      setBusy(true);
      try {
        const j = await api.share(id);
        setFound({ ...j, others: null });
        const s = await api.sharer(j.share.ipHash).catch(() => null);
        setFound({ ...j, blocked: s?.blocked ?? j.blocked, others: s ? s.shares.filter((x) => x.id !== id) : [] });
      } catch (e) {
        setFound(null);
        setError(e instanceof AdminError && e.status === 404 ? 'No link with that id.' : e instanceof Error ? e.message : 'Couldn’t look it up.');
      } finally {
        setBusy(false);
      }
    },
    [api],
  );
  useEffect(() => {
    if (initial) {
      setQ(initial);
      void find(initial);
    }
  }, [initial, find]);
  const s = found?.share;
  const again = () => (s ? find(s.id) : Promise.resolve());
  return (
    <section aria-labelledby="lookup-h" className="flex flex-col gap-4">
      <h2 id="lookup-h" className="sr-only">
        Look up a link
      </h2>
      <form
        className="flex flex-col gap-2 sm:flex-row"
        onSubmit={(e) => {
          e.preventDefault();
          void find(q);
        }}
      >
        <label className="sr-only" htmlFor="lookup-q">
          Link id or share link
        </label>
        <input id="lookup-q" value={q} onChange={(e) => setQ(e.target.value)} placeholder="AbCd1234 or https://…/s/AbCd1234" autoCapitalize="off" autoCorrect="off" spellCheck={false} className={cn(field, 'h-11')} />
        <Button type="submit" variant="primary" className={big} icon={busy ? <Loader2 size={16} className="animate-spin" /> : <Search size={16} />} disabled={busy}>
          Look up
        </Button>
      </form>
      {error && (
        <p className="text-[14.5px] text-bad" role="alert">
          {error}
        </p>
      )}
      {s && found && (
        <article className="panel flex flex-col gap-3.5 p-4 sm:p-5" data-testid="lookup-result">
          <header className="flex flex-col gap-1">
            <h3 className="text-[18px] font-semibold text-ink-50">
              “{s.title}”{s.artist ? ` by ${s.artist}` : ''}
            </h3>
            <div className="flex flex-wrap gap-2">
              {s.removed ? <Badge tone="bad">Removed ({s.removed.reason})</Badge> : <Badge tone="ok">Live</Badge>}
              {found.blocked && <Badge tone="bad">Sharer blocked</Badge>}
              <Badge tone={found.strikes ? 'warn' : 'neutral'}>
                {found.strikes} strike{found.strikes === 1 ? '' : 's'}
              </Badge>
            </div>
          </header>
          <dl className="flex flex-col gap-3">
            <Row label="Link">
              <span className="font-mono">{s.id}</span>
            </Row>
            <Row label="Created">{when(s.created)}</Row>
            <Row label="Size">{s.size ? `${Math.max(1, Math.round(s.size / 1024))} KB` : 'Data deleted by the sharer'}</Row>
            {s.removed && <Row label="Removed">{`${when(s.removed.at)}${s.removed.note ? ` · ${s.removed.note}` : ''}`}</Row>}
            <Row label="Sharer (hashed IP)">
              <span className="font-mono text-[13px] break-all">{s.ipHash}</span>
            </Row>
          </dl>
          <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
            <a href={`/s/${s.id}`} target="_blank" rel="noopener noreferrer" className={cn('focus-ring inline-flex items-center justify-center gap-2 rounded-[10px] border border-ink-700 bg-ink-800 font-medium text-ink-100 hover:bg-ink-700', big)}>
              <ExternalLink size={16} /> Open link
            </a>
            {s.removed ? (
              <Button
                className={big}
                variant="subtle"
                icon={<RotateCcw size={16} />}
                onClick={() =>
                  ask({
                    title: 'Restore this link?',
                    body: 'It works again for everyone, and its copyright strike is taken back. Do this after a valid counter-notice and no lawsuit within 10–14 business days.',
                    confirmLabel: 'Restore',
                    run: async () => {
                      await run(() => api.restore(s.id), 'Link restored.');
                      await again();
                    },
                  })
                }
              >
                Restore
              </Button>
            ) : (
              <Button
                className={big}
                variant="danger"
                icon={<ShieldAlert size={16} />}
                onClick={() =>
                  ask({
                    title: 'Remove this link?',
                    body: 'It stops working for everyone. Its data is kept hidden, so you can restore it later.',
                    confirmLabel: 'Remove link',
                    danger: true,
                    reason: 'copyright',
                    note: '',
                    run: async (note, reason) => {
                      await run(() => api.remove(s.id, reason, note || undefined), 'Link removed.');
                      await again();
                    },
                  })
                }
              >
                Remove
              </Button>
            )}
            <Button
              className={big}
              variant="danger"
              icon={<Trash2 size={16} />}
              onClick={() =>
                ask({
                  title: 'Delete this link for good?',
                  body: 'Its data and record are deleted and can’t be restored. A removed link’s record also counts toward repeat-infringer checks, so prefer Remove for copyright cases.',
                  confirmLabel: 'Delete for good',
                  danger: true,
                  run: async () => {
                    await run(() => api.deleteShare(s.id), 'Link deleted.');
                    setFound(null);
                  },
                })
              }
            >
              Delete for good
            </Button>
            {found.blocked ? (
              <Button
                className={big}
                variant="subtle"
                icon={<Undo2 size={16} />}
                onClick={() =>
                  ask({
                    title: 'Unblock this sharer?',
                    body: 'They can make share links again.',
                    confirmLabel: 'Unblock',
                    run: async () => {
                      await run(() => api.unblock(s.ipHash), 'Sharer unblocked.');
                      await again();
                    },
                  })
                }
              >
                Unblock sharer
              </Button>
            ) : (
              <Button
                className={big}
                variant="danger"
                icon={<Ban size={16} />}
                onClick={() =>
                  ask({
                    title: 'Block this sharer?',
                    body: 'Their connection can’t make new share links. Their existing links stay up unless you remove them.',
                    confirmLabel: 'Block sharer',
                    danger: true,
                    note: found.strikes ? `${found.strikes} strikes` : '',
                    run: async (note) => {
                      await run(() => api.block(s.ipHash, note || undefined), 'Sharer blocked.');
                      await again();
                    },
                  })
                }
              >
                Block sharer
              </Button>
            )}
          </div>
          <div className="flex flex-col gap-2 border-t border-ink-700 pt-3.5">
            <h4 className="text-[14px] font-semibold text-ink-50">The sharer’s other links</h4>
            {found.others === null ? (
              <Busy />
            ) : found.others.length ? (
              <ul className="flex flex-col gap-2">
                {found.others.map((o) => (
                  <li key={o.id}>
                    <button
                      type="button"
                      onClick={() => {
                        setQ(o.id);
                        void find(o.id);
                      }}
                      className="focus-ring flex min-h-12 w-full flex-wrap items-center gap-2 rounded-xl border border-ink-700 bg-ink-900/50 px-3 py-2 text-left hover:bg-ink-800"
                    >
                      <span className="font-mono text-[13.5px] text-ink-300">{o.id}</span>
                      <span className="text-[14.5px] text-ink-50">“{o.title}”</span>
                      {o.removed && <Badge tone="bad">Removed</Badge>}
                      <span className="ml-auto text-[12.5px] text-ink-400">{when(o.created)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-[14px] text-ink-300">None.</p>
            )}
          </div>
        </article>
      )}
    </section>
  );
}

/* ---------------- blocked sharers ---------------- */

function Blocked({ api, run, ask }: { api: AdminApi; run: Runner; ask: Ask }) {
  const [list, setList] = useState<{ ipHash: string; at: number; note?: string }[] | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    setError('');
    try {
      setList((await api.blocked()).blocked.sort((a, b) => b.at - a.at));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Couldn’t load the list.');
    }
  }, [api]);
  useEffect(() => void load(), [load]);
  return (
    <section aria-labelledby="blocked-h" className="flex flex-col gap-3">
      <h2 id="blocked-h" className="sr-only">
        Blocked sharers
      </h2>
      {error && (
        <p className="text-[14.5px] text-bad" role="alert">
          {error}
        </p>
      )}
      {!list && !error && <Busy />}
      {list && !list.length && <p className="panel p-6 text-center text-[15px] text-ink-300">Nobody is blocked.</p>}
      {list?.map((b) => (
        <article key={b.ipHash} className="panel flex flex-col gap-2 p-4">
          <span className="font-mono text-[13px] break-all text-ink-100">{b.ipHash}</span>
          <span className="text-[13.5px] text-ink-300">
            Blocked {when(b.at)}
            {b.note ? ` · ${b.note}` : ''}
          </span>
          <Button
            className={cn(big, 'self-start')}
            variant="subtle"
            icon={<Undo2 size={16} />}
            onClick={() =>
              ask({
                title: 'Unblock this sharer?',
                body: 'They can make share links again.',
                confirmLabel: 'Unblock',
                run: async () => {
                  await run(() => api.unblock(b.ipHash), 'Sharer unblocked.');
                  await load();
                },
              })
            }
          >
            Unblock
          </Button>
        </article>
      ))}
    </section>
  );
}

/* ---------------- anonymous import and export counts ---------------- */

const KIND_TEXT: Record<string, string> = { audio: 'Audio or video file', recording: 'Recording', midi: 'MIDI', sheet: 'Sheet music', video: 'Video', pdf: 'PDF', musicxml: 'MusicXML', wav: 'WAV', tab: 'Guitar tab', project: 'Project file' };
const EVENT_TEXT: Record<UseEvent, string> = { import: 'Imports', export: 'Exports' };
const EVENTS: UseEvent[] = ['import', 'export'];

function Usage({ api }: { api: AdminApi }) {
  const [days, setDays] = useState<DayUse[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    void api.counts(30).then(
      (r) => setDays(r.days),
      (e) => setError(e instanceof Error ? e.message : 'Couldn’t load the counts.'),
    );
  }, [api]);
  const cell = 'py-2 text-right tabular-nums';
  return (
    <section aria-labelledby="usage-h" className="panel flex flex-col gap-5 p-4 sm:p-5">
      <div className="flex flex-col gap-2">
        <h2 id="usage-h" className="text-[18px] font-semibold text-ink-50">
          Usage
        </h2>
        <p className="text-[14.5px] leading-relaxed text-ink-300">
          Finished imports and saved exports on the live site. They are anonymous, so one person can count many times, your own use counts too, and browsers that ask not to be tracked are left out. Days are in UTC.
        </p>
      </div>
      {error && (
        <p className="text-[14.5px] text-bad" role="alert">
          {error}
        </p>
      )}
      {!days && !error && <Busy />}
      {days && (
        <>
          <table className="w-full text-[14.5px] text-ink-100" data-testid="usage-totals">
            <thead className="text-[13px] text-ink-300">
              <tr>
                <th className="py-2 text-left font-medium">Type</th>
                <th className={cn(cell, 'font-medium')}>Today</th>
                <th className={cn(cell, 'font-medium')}>7 days</th>
                <th className={cn(cell, 'font-medium')}>30 days</th>
              </tr>
            </thead>
            {EVENTS.map((e) => (
              <tbody key={e}>
                <tr className="border-t border-ink-700 font-semibold text-ink-50">
                  <th className="py-2 text-left">{EVENT_TEXT[e]}</th>
                  {[1, 7, 30].map((n) => (
                    <td key={n} className={cell}>
                      {totalOf(days.slice(0, n), e)}
                    </td>
                  ))}
                </tr>
                {USE_KINDS[e].map((k) => (
                  <tr key={k} className="text-ink-200">
                    <th className="py-1.5 pl-3 text-left font-normal">{KIND_TEXT[k]}</th>
                    {[1, 7, 30].map((n) => (
                      <td key={n} className={cn(cell, 'py-1.5')}>
                        {totalOf(days.slice(0, n), e, k)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            ))}
          </table>
          <table className="w-full text-[14.5px] text-ink-100" data-testid="usage-days">
            <thead className="text-[13px] text-ink-300">
              <tr>
                <th className="py-2 text-left font-medium">Day</th>
                {EVENTS.map((e) => (
                  <th key={e} className={cn(cell, 'font-medium')}>
                    {EVENT_TEXT[e]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {days.map((d) => (
                <tr key={d.day} className="border-t border-ink-700">
                  <th className="py-1.5 text-left font-normal">{new Date(`${d.day}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })}</th>
                  {EVENTS.map((e) => (
                    <td key={e} className={cn(cell, 'py-1.5')}>
                      {totalOf([d], e)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </section>
  );
}

/* ---------------- email alerts ---------------- */

function Alerts({ api, run, initial }: { api: AdminApi; run: Runner; initial: AlertStatus | null }) {
  const [status, setStatus] = useState<AlertStatus | null>(initial);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    void api.alerts().then(setStatus, () => {});
  }, [api]);
  const test = async () => {
    setBusy(true);
    setResult(null);
    try {
      const r = await api.testAlert();
      setResult({ ok: true, text: `Sent to ${r.to}. Check that inbox (and its spam folder).` });
    } catch (e) {
      setResult({ ok: false, text: e instanceof Error ? e.message : 'Sending failed.' });
      if (e instanceof AdminError && e.status === 401) void run(() => Promise.reject(e)).catch(() => {});
    } finally {
      setBusy(false);
    }
  };
  return (
    <section aria-labelledby="alerts-h" className="panel flex flex-col gap-4 p-4 sm:p-5">
      <h2 id="alerts-h" className="text-[18px] font-semibold text-ink-50">
        Email alerts
      </h2>
      <p className="text-[14.5px] leading-relaxed text-ink-300">You get one email for each new report or copyright notice, with a link back to this page.</p>
      {!status ? (
        <Busy />
      ) : (
        <dl className="flex flex-col gap-3" data-testid="alert-status">
          <Row label="Set up">{status.configured ? 'Yes' : `No. Set ${status.missing.join(', ')} in Netlify (Functions scope), then redeploy.`}</Row>
          <Row label="SMTP server">{`${status.host}:${status.port} (${status.secure ? 'TLS' : 'STARTTLS'})`}</Row>
          <Row label="Sent to">{status.to || 'Not set'}</Row>
          <Row label="Today">{`${status.sentToday} of ${status.dailyLimit} alert emails`}</Row>
        </dl>
      )}
      <Button className={cn(big, 'self-start')} variant="primary" icon={busy ? <Loader2 size={16} className="animate-spin" /> : <Mail size={16} />} disabled={busy || !status?.configured} onClick={() => void test()}>
        Send test email
      </Button>
      {result && (
        <p className={cn('text-[14.5px]', result.ok ? 'text-ok' : 'text-bad')} role={result.ok ? 'status' : 'alert'}>
          {result.text}
        </p>
      )}
    </section>
  );
}

/* ---------------- the page ---------------- */

type Tab = 'reports' | 'lookup' | 'blocked' | 'usage' | 'alerts';

export default function AdminPage() {
  const [token, setToken] = useState<string>(() => savedToken());
  const [signInError, setSignInError] = useState('');
  const [tab, setTab] = useState<Tab>('reports');
  const [lookupId, setLookupId] = useState('');
  const [confirm, setConfirmState] = useState<{ spec: ConfirmSpec; key: number } | null>(null);
  const asked = useRef(0);
  const setConfirm = useCallback((spec: ConfirmSpec | null) => setConfirmState(spec ? { spec, key: ++asked.current } : null), []);
  const [alerts, setAlerts] = useState<AlertStatus | null>(null);
  const focusRef = useMemo(() => (typeof location !== 'undefined' ? refFromHash(location.hash) : null), []);
  const signOut = useCallback((message = '') => {
    saveToken(null);
    setToken('');
    setAlerts(null);
    setConfirm(null);
    setSignInError(message);
  }, []);
  const onBadToken = useCallback(() => signOut('That token didn’t work.'), [signOut]);
  const run = useRunner(onBadToken);
  const api = useMemo(() => adminApi(token), [token]);
  const tabs: { value: Tab; label: string }[] = [
    { value: 'reports', label: 'Reports' },
    { value: 'lookup', label: 'Look up a link' },
    { value: 'blocked', label: 'Blocked' },
    { value: 'usage', label: 'Usage' },
    { value: 'alerts', label: 'Email alerts' },
  ];
  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto flex max-w-2xl flex-col gap-5 px-4 py-6 pb-16 sm:px-6 md:py-10">
        <header className="flex items-center justify-between gap-3">
          <h1 className="text-[26px] font-semibold tracking-tight text-ink-50 md:text-[30px]">Share link admin</h1>
          {token && (
            <Button className={big} variant="subtle" icon={<LogOut size={16} />} onClick={() => signOut()}>
              Sign out
            </Button>
          )}
        </header>
        {!token ? (
          <SignIn
            error={signInError}
            onSignedIn={(t, remember, a) => {
              saveToken(remember ? t : null);
              setAlerts(a);
              setSignInError('');
              setToken(t);
            }}
          />
        ) : (
          <>
            <nav aria-label="Admin sections" className="grid grid-cols-2 gap-1 rounded-xl border border-ink-700 bg-ink-900 p-1 sm:grid-cols-5" role="tablist">
              {tabs.map((t) => (
                <button
                  key={t.value}
                  type="button"
                  role="tab"
                  aria-selected={tab === t.value}
                  onClick={() => setTab(t.value)}
                  className={cn('focus-ring h-11 rounded-lg px-2 text-[14.5px] font-medium', tab === t.value ? 'bg-ink-850 text-ink-50 shadow-sm ring-1 ring-ink-600' : 'text-ink-300 hover:text-ink-100')}
                >
                  {t.label}
                </button>
              ))}
            </nav>
            {tab === 'reports' && (
              <Reports
                api={api}
                run={run}
                ask={setConfirm}
                focusRef={focusRef}
                onLookUp={(id) => {
                  setLookupId(id);
                  setTab('lookup');
                }}
              />
            )}
            {tab === 'lookup' && <Lookup api={api} run={run} ask={setConfirm} initial={lookupId} />}
            {tab === 'blocked' && <Blocked api={api} run={run} ask={setConfirm} />}
            {tab === 'usage' && <Usage api={api} />}
            {tab === 'alerts' && <Alerts api={api} run={run} initial={alerts} />}
          </>
        )}
      </div>
      {confirm && <ConfirmDialog key={confirm.key} spec={confirm.spec} onClose={() => setConfirm(null)} />}
    </div>
  );
}
