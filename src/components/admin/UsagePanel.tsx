/**
 * /admin → Usage: the anonymous counts of finished imports and saved exports (netlify/share/counts.ts): totals
 * against the days before, day by day, by country, type, part of the site, device and time of day. Every chart's
 * numbers are also in a table. The colors (index.css .usage) pass the color-blindness and contrast checks.
 */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { Loader2 } from 'lucide-react';
import { cn } from '../ui';
import { totalOf, type AdminApi, type DayUse } from '../../lib/share/admin';
import { byLocalHour, countryName, detailSince, niceTop, rankedBy, sumBy, type Ranked } from '../../lib/share/usage';
import { USE_KINDS, type FailReason, type UseEvent } from '../../lib/useKinds';
import { MUSIC_TEXT } from '../import/MusicQuestion';

const KIND_TEXT: Record<string, string> = { audio: 'Audio or video file', recording: 'Recording', midi: 'MIDI', sheet: 'Sheet music', video: 'Video', pdf: 'PDF', musicxml: 'MusicXML', wav: 'WAV', tab: 'Guitar tab', project: 'Project file' };
const PART_TEXT: Record<string, string> = { piano: 'Piano', cover: 'Piano cover of a full song', guitar: 'Guitar tab' };
const DEVICE_TEXT: Record<string, string> = { phone: 'Phone', tablet: 'Tablet', computer: 'Computer' };
const FAIL_TEXT: Record<FailReason, string> = { memory: 'Out of memory', file: 'File couldn’t be read or isn’t supported', 'too-long': 'Too long', download: 'A download failed or no internet', 'no-notes': 'No notes or sound in it', storage: 'Browser storage full', closed: 'Page closed or crashed', other: 'Something else' };
const EVENT_TEXT: Record<UseEvent, string> = { import: 'Imports', export: 'Exports' };
const EVENTS: UseEvent[] = ['import', 'export'];
const RANGES = [
  { days: 1, label: 'Today' },
  { days: 7, label: '7 days' },
  { days: 30, label: '30 days' },
  { days: 90, label: '90 days' },
];
const COLOR: Record<UseEvent, string> = { import: 'var(--use-import)', export: 'var(--use-export)' };
const TOP_COUNTRIES = 10;

const dayText = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const hourText = (h: number) => `${h % 12 || 12} ${h < 12 ? 'AM' : 'PM'}`;
const num = (n: number) => n.toLocaleString('en-US');
const count = (n: number, e: UseEvent) => `${num(n)} ${e}${n === 1 ? '' : 's'}`;

function Block({ title, note, action, children }: { title: string; note?: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3 border-t border-ink-700 pt-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-[16px] font-semibold text-ink-50">{title}</h3>
        {action}
      </div>
      {note && <p className="text-[13.5px] text-ink-300">{note}</p>}
      {children}
    </section>
  );
}

function Legend() {
  return (
    <span className="flex gap-4 text-[13.5px] text-ink-200">
      {EVENTS.map((e) => (
        <span key={e} className="flex items-center gap-1.5">
          <span aria-hidden className="size-2.5 rounded-[3px]" style={{ background: COLOR[e] }} />
          {EVENT_TEXT[e]}
        </span>
      ))}
    </span>
  );
}

/** Imports and exports side by side for each day or hour, with the numbers of the one pointed at. */
function Columns({ items, label, testId }: { items: { name: string; tick?: string; import: number; export: number }[]; label: string; testId: string }) {
  const [at, setAt] = useState<number | null>(null);
  const plot = useRef<HTMLDivElement>(null);
  const top = niceTop(Math.max(0, ...items.flatMap((d) => [d.import, d.export])));
  const point = (e: PointerEvent) => {
    const r = plot.current!.getBoundingClientRect();
    setAt(Math.max(0, Math.min(items.length - 1, Math.floor(((e.clientX - r.left) / r.width) * items.length))));
  };
  const key = (e: KeyboardEvent) => {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    setAt((i) => Math.max(0, Math.min(items.length - 1, (i ?? (step > 0 ? -1 : items.length)) + step)));
  };
  const shown = at === null ? null : items[at];
  return (
    <div data-testid={testId}>
      {/* the readout keeps its line, so nothing moves when it appears */}
      <p className="h-6 text-[13.5px] text-ink-300 tabular-nums" aria-live="polite">
        {shown && (
          <>
            <b className="font-semibold text-ink-50">{count(shown.import, 'import')}</b>, <b className="font-semibold text-ink-50">{count(shown.export, 'export')}</b> {shown.name}
          </>
        )}
      </p>
      <div className="flex gap-2">
        <div aria-hidden className="relative w-8 shrink-0 text-right text-[12px] text-ink-300 tabular-nums">
          {[top, top / 2, 0].map((v, i) => (
            <span key={v} className="absolute right-0 -translate-y-1/2" style={{ top: `${i * 50}%` }}>
              {num(v)}
            </span>
          ))}
        </div>
        <div
          ref={plot}
          role="img"
          tabIndex={0}
          aria-label={`${label}. Use the left and right arrow keys to read each one; all numbers are in the tables.`}
          className="focus-ring relative h-36 min-w-0 flex-1 touch-pan-y rounded-sm"
          onPointerMove={point}
          onPointerDown={point}
          onPointerLeave={() => setAt(null)}
          onKeyDown={key}
          onBlur={() => setAt(null)}
        >
          {[0, 50, 100].map((y) => (
            <span key={y} aria-hidden className="absolute inset-x-0 border-t border-ink-700" style={{ top: `${y}%` }} />
          ))}
          <div aria-hidden className="absolute inset-0 flex">
            {items.map((d, i) => (
              <div key={i} className={cn('flex min-w-0 flex-1 items-end justify-center px-px', at === i && 'bg-ink-800')} style={{ gap: items.length > 40 ? 0 : 2 }}>
                {EVENTS.map((e) => (
                  <span key={e} className="min-w-0 flex-1 rounded-t-[3px]" style={{ background: COLOR[e], height: `${(d[e] / top) * 100}%`, maxWidth: 18 }} />
                ))}
              </div>
            ))}
          </div>
        </div>
      </div>
      <div aria-hidden className="mt-1.5 ml-10 flex h-4 text-[12px] text-ink-300">
        {items.map((d, i) => (
          <span key={i} className="relative min-w-0 flex-1">
            {d.tick && <span className={cn('absolute whitespace-nowrap', i === 0 ? 'left-0' : i > items.length * 0.9 ? 'right-0' : 'left-1/2 -translate-x-1/2')}>{d.tick}</span>}
          </span>
        ))}
      </div>
    </div>
  );
}

/** Ranked bars of one event; the number at the end. */
function Bars({ rows, event, testId }: { rows: { name: string; n: number }[]; event: UseEvent; testId: string }) {
  const most = Math.max(1, ...rows.map((r) => r.n));
  const all = rows.reduce((s, r) => s + r.n, 0);
  return (
    <ul className="flex flex-col gap-2" data-testid={testId}>
      {rows.map((r) => (
        <li key={r.name} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 text-[14.5px]" title={all ? `${Math.round((100 * r.n) / all)}% of ${event}s` : undefined}>
          <span className="text-ink-100">{r.name}</span>
          <span className="text-ink-50 tabular-nums">{num(r.n)}</span>
          <span aria-hidden className="col-span-2 h-1.5">
            <span className="block h-full rounded-r-[3px]" style={{ width: `${(100 * r.n) / most}%`, background: COLOR[event] }} />
          </span>
        </li>
      ))}
    </ul>
  );
}

function Countries({ rows }: { rows: Ranked[] }) {
  const [by, setBy] = useState<UseEvent>('import');
  const [all, setAll] = useState(false);
  const sorted = rankedBy(rows, by);
  const most = Math.max(1, ...sorted.map((r) => r[by]));
  return (
    <>
      <table className="w-full text-[14.5px] text-ink-100" data-testid="usage-countries">
        <thead className="text-[13px] text-ink-300">
          <tr>
            <th className="py-1 text-left font-medium">Country</th>
            {EVENTS.map((e) => (
              <th key={e} aria-sort={by === e ? 'descending' : 'none'} className="w-24 py-1 text-right font-medium">
                <button type="button" onClick={() => setBy(e)} className={cn('focus-ring h-9 rounded-md px-1', by === e ? 'font-semibold text-ink-50 underline underline-offset-4' : 'hover:text-ink-100')}>
                  {EVENT_TEXT[e]}
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {(all ? sorted : sorted.slice(0, TOP_COUNTRIES)).map((r) => (
            <tr key={r.key} className="border-t border-ink-700">
              <th className="py-2 pr-3 text-left font-normal">
                {countryName(r.key)}
                <span aria-hidden className="mt-1 block h-1.5">
                  <span className="block h-full rounded-r-[3px]" style={{ width: `${(100 * r[by]) / most}%`, background: COLOR[by] }} />
                </span>
              </th>
              {EVENTS.map((e) => (
                <td key={e} className={cn('py-2 pr-1 text-right align-top tabular-nums', by === e && 'font-semibold text-ink-50')}>
                  {num(r[e])}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {sorted.length > TOP_COUNTRIES && (
        <button type="button" onClick={() => setAll((x) => !x)} className="focus-ring h-10 self-start rounded-lg px-2 text-[14.5px] font-medium text-accent-400">
          {all ? 'Show fewer' : 'Show all countries'}
        </button>
      )}
    </>
  );
}

function Tables({ days }: { days: DayUse[] }) {
  const cell = 'py-2 text-right tabular-nums';
  const month = days.slice(0, 30);
  return (
    <>
      <Block title="By type">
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
                    {num(totalOf(days.slice(0, n), e))}
                  </td>
                ))}
              </tr>
              {USE_KINDS[e].map((k) => (
                <tr key={k} className="text-ink-200">
                  <th className="py-1.5 pl-3 text-left font-normal">{KIND_TEXT[k]}</th>
                  {[1, 7, 30].map((n) => (
                    <td key={n} className={cn(cell, 'py-1.5')}>
                      {num(totalOf(days.slice(0, n), e, k))}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </Block>
      <details className="border-t border-ink-700 pt-4">
        <summary className="focus-ring cursor-pointer rounded-md text-[14.5px] font-medium text-ink-100">Every day as a table</summary>
        <table className="mt-3 w-full text-[14.5px] text-ink-100" data-testid="usage-days">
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
            {month.map((d) => (
              <tr key={d.day} className="border-t border-ink-700">
                <th className="py-1.5 text-left font-normal">{dayText(d.day)}</th>
                {EVENTS.map((e) => (
                  <td key={e} className={cn(cell, 'py-1.5')}>
                    {num(totalOf([d], e))}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </>
  );
}

const ranked = (days: DayUse[], event: 'fail' | 'music', text: Record<string, string>) =>
  Object.keys(text)
    .map((k) => ({ name: text[k], n: totalOf(days, event, k) }))
    .filter((r) => r.n > 0)
    .sort((a, b) => b.n - a.n);
const sumFails = (days: DayUse[], by: string, text: Record<string, string>) =>
  Object.keys(text)
    .map((k) => ({ name: text[k], n: days.reduce((s, d) => s + (d.counts[`by/fail/${by}/${k}`] ?? 0), 0) }))
    .filter((r) => r.n > 0)
    .sort((a, b) => b.n - a.n);
/** the first day (days are newest first) with such a count */
const firstWith = (days: DayUse[], what: RegExp): string | null => [...days].reverse().find((d) => Object.keys(d.counts).some((k) => what.test(k)))?.day ?? null;

function Empty({ since }: { since: string | null }) {
  return <p className="text-[14.5px] leading-relaxed text-ink-300">{since ? 'None in this time.' : 'Nothing yet. This was added on December 29, 2026.'}</p>;
}

export function UsagePanel({ api }: { api: AdminApi }) {
  const [days, setDays] = useState<DayUse[] | null>(null);
  const [error, setError] = useState('');
  const [range, setRange] = useState(7);
  useEffect(() => {
    void api.counts(90).then(
      (r) => setDays(r.days),
      (e) => setError(e instanceof Error ? e.message : 'Couldn’t load the counts.'),
    );
  }, [api]);
  const v = useMemo(() => {
    if (!days) return null;
    const now = days.slice(0, range);
    // (imports from before failures were counted would make the share look too small)
    const failStart = firstWith(days, /^(fail|music)\//);
    // (nothing to compare with for 90 days, all there is, or before the counts began)
    const before = days.slice(range, range * 2);
    const list = (by: 'part' | 'device', text: Record<string, string>) => Object.keys(text).map((k) => ({ name: text[k], ...(sumBy(now, by).find((r) => r.key === k) ?? { import: 0, export: 0 }) }));
    return {
      now,
      before: before.length === range && totalOf(before, 'import') + totalOf(before, 'export') > 0 ? before : null,
      countries: sumBy(now, 'country'),
      parts: list('part', PART_TEXT).map((r) => ({ name: r.name, n: r.import })).sort((a, b) => b.n - a.n),
      devices: list('device', DEVICE_TEXT),
      hours: byLocalHour(now, new Date().getTimezoneOffset()),
      since: detailSince(days),
      fails: totalOf(now, 'fail'),
      failRows: ranked(now, 'fail', FAIL_TEXT),
      music: ranked(now, 'music', MUSIC_TEXT),
      failDevices: sumFails(now, 'device', DEVICE_TEXT),
      failTypes: sumFails(now, 'type', KIND_TEXT),
      failDays: now.filter((d) => failStart !== null && d.day >= failStart),
      newSince: firstWith(days, /^(fail|music)\//),
    };
  }, [days, range]);
  const known = v ? v.countries.filter((c) => c.key !== 'XX').length : 0;
  return (
    <section aria-labelledby="usage-h" className="usage panel flex flex-col gap-5 p-4 sm:p-5">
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
      {!days && !error && (
        <div className="flex justify-center py-10 text-ink-300">
          <Loader2 className="animate-spin" size={22} aria-label="Loading" />
        </div>
      )}
      {days && v && (
        <>
          <div role="radiogroup" aria-label="Time range" className="flex gap-1 rounded-xl border border-ink-700 bg-ink-900 p-1">
            {RANGES.map((r) => (
              <button
                key={r.days}
                type="button"
                role="radio"
                aria-checked={range === r.days}
                onClick={() => setRange(r.days)}
                className={cn('focus-ring h-10 flex-1 rounded-lg px-1 text-[14px] font-medium', range === r.days ? 'bg-ink-850 text-ink-50 shadow-sm ring-1 ring-ink-600' : 'text-ink-300 hover:text-ink-100')}
              >
                {r.label}
              </button>
            ))}
          </div>
          <dl className="grid grid-cols-3 gap-3" data-testid="usage-tiles">
            {EVENTS.map((e) => (
              <div key={e} className="flex flex-col gap-0.5">
                <dt className="text-[13.5px] text-ink-300">{EVENT_TEXT[e]}</dt>
                <dd className="text-[30px] leading-tight font-semibold text-ink-50">{num(totalOf(v.now, e))}</dd>
                {v.before && (
                  <dd className="text-[13px] text-ink-300">
                    {num(totalOf(v.before, e))} {range === 1 ? 'yesterday' : `the ${range} days before`}
                  </dd>
                )}
              </div>
            ))}
            <div className="flex flex-col gap-0.5">
              <dt className="text-[13.5px] text-ink-300">Countries</dt>
              <dd className="text-[30px] leading-tight font-semibold text-ink-50">{num(known)}</dd>
            </div>
          </dl>
          {range > 1 && (
            <Block title="Day by day" action={<Legend />}>
              <Columns
                testId="usage-trend"
                label={`Imports and exports on each of the last ${range} days`}
                items={[...v.now].reverse().map((d, i, a) => ({
                  name: `on ${dayText(d.day)}`,
                  tick: i === 0 || i === a.length - 1 || (a.length <= 7 ? i % 2 === 0 : i === Math.floor(a.length / 2)) ? dayText(d.day) : undefined,
                  import: totalOf([d], 'import'),
                  export: totalOf([d], 'export'),
                }))}
              />
            </Block>
          )}
          {!v.since ? (
            <p className="border-t border-ink-700 pt-5 text-[14.5px] leading-relaxed text-ink-300">Countries, devices, piano or guitar, and the time of day show up here with the next import or export. Earlier ones were counted without them.</p>
          ) : (
            <>
              <Block title="Countries" note={`Counted since ${dayText(v.since)}. Choose Imports or Exports to sort by it.`}>
                {v.countries.length ? <Countries rows={v.countries} /> : <p className="text-[14.5px] text-ink-300">None in this time.</p>}
              </Block>
              <Block title="Music people import" note="From the optional question on the import card, so not every import is in here.">
                {v.music.length ? <Bars rows={v.music} event="import" testId="usage-music" /> : <Empty since={v.newSince} />}
              </Block>
              <Block
                title="Imports that failed"
                note={v.fails ? `${num(v.fails)} failed next to ${num(totalOf(v.failDays, 'import'))} that worked: ${Math.round((100 * v.fails) / (v.fails + totalOf(v.failDays, 'import')))}%. Closing the page on purpose counts too.` : undefined}
              >
                {v.fails ? (
                  <>
                    <Bars rows={v.failRows} event="export" testId="usage-fails" />
                    <div className="mt-2 grid gap-6 sm:grid-cols-2">
                      <div className="flex flex-col gap-2">
                        <h4 className="text-[13.5px] font-medium text-ink-300">By device</h4>
                        <Bars rows={v.failDevices} event="export" testId="usage-fail-devices" />
                      </div>
                      <div className="flex flex-col gap-2">
                        <h4 className="text-[13.5px] font-medium text-ink-300">By type of import</h4>
                        <Bars rows={v.failTypes} event="export" testId="usage-fail-types" />
                      </div>
                    </div>
                  </>
                ) : (
                  <Empty since={v.newSince} />
                )}
              </Block>
              <Block title="What imports become">
                <Bars rows={v.parts} event="import" testId="usage-parts" />
              </Block>
              <Block title="Devices">
                <div className="grid gap-6 sm:grid-cols-2">
                  {EVENTS.map((e) => (
                    <div key={e} className="flex flex-col gap-2">
                      <h4 className="text-[13.5px] font-medium text-ink-300">{EVENT_TEXT[e]}</h4>
                      <Bars rows={v.devices.map((d) => ({ name: d.name, n: d[e] }))} event={e} testId={`usage-devices-${e}`} />
                    </div>
                  ))}
                </div>
              </Block>
              <Block title="Time of day" note="In your own time zone." action={<Legend />}>
                <Columns
                  testId="usage-hours"
                  label="Imports and exports in each hour of the day"
                  items={v.hours.map((h, i) => ({ name: `from ${hourText(i)} to ${hourText((i + 1) % 24)}`, tick: i % 6 === 0 ? hourText(i) : undefined, import: h.import, export: h.export }))}
                />
              </Block>
            </>
          )}
          <Tables days={days} />
        </>
      )}
    </section>
  );
}
