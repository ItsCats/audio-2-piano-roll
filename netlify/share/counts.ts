/**
 * Anonymous counts of finished imports and saved exports (the app's side: src/lib/countUse.ts; the Privacy
 * page: "Import and export counts"). What is stored, and nothing else: the day, whether it was an import or
 * an export, and its type; and, each counted on its own, the country, the kind of device, the hour (UTC) and what
 * an import became; for an import that failed, why, and what kind of import and device it was; and the type of
 * music, if someone answered that question. They are separate counts on purpose: nothing says which country goes with which device, hour or
 * type, so no single import can be described by them. The IP address is not read, hashed or stored here (Netlify's own rate limit,
 * netlify/functions/count.ts, keeps one connection from sending hundreds).
 *
 * Keys, in the same store as the share links (store.ts), so deploy previews have their own:
 *   use/ev/<day>/<event>/<kind>/<rand>   one import or export that day (UTC). One key each: Blobs has no
 *                                        counter, and two at once must not overwrite each other
 *   use/by/<day>/<event>/<by>/<value>/<rand>   the same for the country ("KR"; "XX": not known), device, part, hour
 *   use/day/<day>                        the day's totals, { "import/midi": 3, "by/import/country/KR": 2, … }, made
 *                                        by the daily cleanup
 */
import { randomBytes } from 'node:crypto';
import { allowedOrigin, json, readBody, type Deps } from './core';
import { getJSON, setJSON, type KV } from './store';
import { USE_DEVICES, USE_PARTS, isUseEvent, isUseKind, type UseBy } from '../../src/lib/useKinds';

export type DayCounts = Record<string, number>;

const DAY_MS = 24 * 3600 * 1000;
const day = (t: number): string => new Date(t).toISOString().slice(0, 10);

export async function handleCount(req: Request, deps: Pick<Deps, 'kv' | 'now'> & { country?: string }): Promise<Response> {
  if (req.method !== 'POST') return json(405, { error: 'Method not allowed' }, { Allow: 'POST' });
  if (!allowedOrigin(req.headers.get('origin'), req.url)) return json(403, { error: 'Forbidden origin' });
  const body = await readBody(req, 200);
  let r: { e?: unknown; k?: unknown; d?: unknown; p?: unknown; t?: unknown } | null = null;
  try {
    r = JSON.parse(Buffer.from(body ?? new Uint8Array()).toString('utf8'));
  } catch {
    /* answered below */
  }
  if (!r || !isUseEvent(r.e) || !isUseKind(r.e, r.k)) return json(400, { error: 'invalid' });
  const now = (deps.now ?? Date.now)();
  const rand = () => randomBytes(8).toString('hex');
  // (the type of music is an answer someone gave: it is counted alone, with nothing next to it)
  const by: [UseBy, string][] =
    r.e === 'import' || r.e === 'export'
      ? [
          ['country', /^[A-Z]{2}$/.test(deps.country ?? '') ? deps.country! : 'XX'],
          ['hour', String(new Date(now).getUTCHours()).padStart(2, '0')],
        ]
      : [];
  // (a page opened before these existed doesn't send them)
  if (r.e !== 'music' && (USE_DEVICES as readonly unknown[]).includes(r.d)) by.push(['device', String(r.d)]);
  if (r.e === 'import' && (USE_PARTS as readonly unknown[]).includes(r.p)) by.push(['part', String(r.p)]);
  if (r.e === 'fail' && isUseKind('import', r.t)) by.push(['type', String(r.t)]);
  const event = r.e;
  await Promise.all([
    deps.kv.set(`use/ev/${day(now)}/${event}/${String(r.k)}/${rand()}`, '1'),
    ...by.map(([what, value]) => deps.kv.set(`use/by/${day(now)}/${event}/${what}/${value}/${rand()}`, '1')),
  ]);
  return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
}

/** Totals per day of the single counts still stored. */
async function liveCounts(kv: KV): Promise<{ days: Map<string, DayCounts>; keys: Map<string, string[]> }> {
  const days = new Map<string, DayCounts>();
  const keys = new Map<string, string[]>();
  const [events, by] = await Promise.all([kv.list('use/ev/', 1_000_000), kv.list('use/by/', 1_000_000)]);
  for (const key of [...events, ...by]) {
    const [, group, d, ...rest] = key.split('/');
    const name = [...(group === 'by' ? ['by'] : []), ...rest.slice(0, -1)].join('/');
    const c = days.get(d) ?? {};
    c[name] = (c[name] ?? 0) + 1;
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
