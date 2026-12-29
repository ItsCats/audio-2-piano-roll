/** The Usage tab's sums (src/components/admin/UsagePanel.tsx) over the days of anonymous counts. Pure. */
import type { UseBy, UseEvent } from '../useKinds';
import type { DayUse } from './admin';

export interface Ranked {
  key: string;
  import: number;
  export: number;
}

/** Imports and exports for each country, device, part or hour (UTC) over some days, in no order. */
export function sumBy(days: readonly DayUse[], by: UseBy): Ranked[] {
  const out = new Map<string, Ranked>();
  for (const d of days)
    for (const [name, n] of Object.entries(d.counts)) {
      const [group, event, what, key] = name.split('/');
      if (group !== 'by' || what !== by || (event !== 'import' && event !== 'export')) continue;
      const r = out.get(key) ?? { key, import: 0, export: 0 };
      r[event] += n;
      out.set(key, r);
    }
  return [...out.values()];
}

/** The most first; the other event, then the name, settle ties. "XX" (country not known) goes last. */
export const rankedBy = (rows: readonly Ranked[], event: UseEvent): Ranked[] => {
  const other = event === 'import' ? 'export' : 'import';
  return [...rows].sort((a, b) => Number(a.key === 'XX') - Number(b.key === 'XX') || b[event] - a[event] || b[other] - a[other] || a.key.localeCompare(b.key));
};

/** Imports and exports in each hour of the reader's own day. `offsetMinutes`: Date.getTimezoneOffset(). */
export function byLocalHour(days: readonly DayUse[], offsetMinutes: number): Ranked[] {
  const out: Ranked[] = Array.from({ length: 24 }, (_, h) => ({ key: String(h), import: 0, export: 0 }));
  for (const r of sumBy(days, 'hour')) {
    const h = (((Number(r.key) - Math.round(offsetMinutes / 60)) % 24) + 24) % 24;
    if (!out[h]) continue;
    out[h].import += r.import;
    out[h].export += r.export;
  }
  return out;
}

/** The first of these days (newest first) that has countries, devices and hours; null: none yet. */
export const detailSince = (days: readonly DayUse[]): string | null => [...days].reverse().find((d) => Object.keys(d.counts).some((k) => k.startsWith('by/')))?.day ?? null;

const names = typeof Intl !== 'undefined' && 'DisplayNames' in Intl ? new Intl.DisplayNames(['en'], { type: 'region' }) : null;
export function countryName(code: string): string {
  if (code === 'XX') return 'Not known';
  try {
    return names?.of(code) ?? code;
  } catch {
    return code;
  }
}

/** A round top for an axis from 0 (and its half is a whole number). */
export function niceTop(max: number): number {
  if (max <= 2) return 2;
  const p = 10 ** Math.floor(Math.log10(max));
  return [1, 2, 4, 6, 8, 10, 20].map((m) => m * p).find((t) => t >= max && t % 2 === 0) ?? 20 * p;
}
