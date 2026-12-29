/**
 * Anonymous counts of finished imports and saved exports (the app's side: src/lib/countUse.ts; the Privacy
 * page: "Import and export counts"). What is stored, and nothing else: the day, whether it was an import or
 * an export, and its type. The IP address is not read, hashed or stored here (Netlify's own rate limit,
 * netlify/functions/count.ts, keeps one connection from sending hundreds).
 *
 * Keys, in the same store as the share links (store.ts), so deploy previews have their own:
 *   use/ev/<day>/<event>/<kind>/<rand>   one import or export that day (UTC). One key each: Blobs has no
 *                                        counter, and two at once must not overwrite each other
 *   use/day/<day>                        the day's totals, { "import/midi": 3, … }, made by the daily cleanup
 */
import { randomBytes } from 'node:crypto';
import { allowedOrigin, json, readBody, type Deps } from './core';
import { getJSON, setJSON, type KV } from './store';
import { isUseEvent, isUseKind } from '../../src/lib/useKinds';

export type DayCounts = Record<string, number>;

const DAY_MS = 24 * 3600 * 1000;
const day = (t: number): string => new Date(t).toISOString().slice(0, 10);

export async function handleCount(req: Request, deps: Pick<Deps, 'kv' | 'now'>): Promise<Response> {
  if (req.method !== 'POST') return json(405, { error: 'Method not allowed' }, { Allow: 'POST' });
  if (!allowedOrigin(req.headers.get('origin'), req.url)) return json(403, { error: 'Forbidden origin' });
  const body = await readBody(req, 200);
  let r: { e?: unknown; k?: unknown } | null = null;
  try {
    r = JSON.parse(Buffer.from(body ?? new Uint8Array()).toString('utf8'));
  } catch {
    /* answered below */
  }
  if (!r || !isUseEvent(r.e) || !isUseKind(r.e, r.k)) return json(400, { error: 'invalid' });
  await deps.kv.set(`use/ev/${day((deps.now ?? Date.now)())}/${r.e}/${String(r.k)}/${randomBytes(8).toString('hex')}`, '1');
  return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
}

/** Totals per day of the single counts still stored. */
async function liveCounts(kv: KV): Promise<{ days: Map<string, DayCounts>; keys: Map<string, string[]> }> {
  const days = new Map<string, DayCounts>();
  const keys = new Map<string, string[]>();
  for (const key of await kv.list('use/ev/', 1_000_000)) {
    const [, , d, event, kind] = key.split('/');
    const c = days.get(d) ?? {};
    c[`${event}/${kind}`] = (c[`${event}/${kind}`] ?? 0) + 1;
    days.set(d, c);
    const list = keys.get(d);
    if (list) list.push(key);
    else keys.set(d, [key]);
  }
  return { days, keys };
}

/**
 * Turns the single counts of finished days into one total per day and deletes them (once a day, by
 * netlify/functions/share-cleanup.ts). Yesterday waits one more day, so a count sent just before midnight
 * can't arrive after its day was added up. Totals already written are kept as they are: single counts found
 * next to them are leftovers of a run that stopped while deleting. Returns how many days were added up.
 */
export async function rollUpCounts(kv: KV, now: number): Promise<number> {
  const yesterday = day(now - DAY_MS);
  const { days, keys } = await liveCounts(kv);
  let n = 0;
  for (const [d, counts] of days) {
    if (d >= yesterday) continue;
    if (!(await kv.get(`use/day/${d}`))) {
      await setJSON(kv, `use/day/${d}`, counts);
      n++;
    }
    const old = keys.get(d)!;
    for (let i = 0; i < old.length; i += 25) await Promise.all(old.slice(i, i + 25).map((k) => kv.delete(k)));
  }
  return n;
}

/** The last `count` days (UTC), newest first, for the admin page. Days with nothing are there with {}. */
export async function readCounts(kv: KV, now: number, count: number): Promise<{ day: string; counts: DayCounts }[]> {
  const { days } = await liveCounts(kv);
  return Promise.all(
    Array.from({ length: count }, (_, i) => day(now - i * DAY_MS)).map(async (d) => ({ day: d, counts: (await getJSON<DayCounts>(kv, `use/day/${d}`)) ?? days.get(d) ?? {} })),
  );
}
