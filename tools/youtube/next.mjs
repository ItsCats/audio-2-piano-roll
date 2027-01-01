/**
 * Which pieces are next, from pieces.json and the git tags (.github/workflows/youtube.yml):
 *
 *   next.mjs make [ID …]   ids=["…"]      the given pieces, or the next 5 that are neither posted nor waiting
 *   next.mjs post          id=… run=…     the first approved piece that is not posted, and the run that made it
 *            --once-a-day  nothing when a piece was already posted that day (postedOn): the schedule tries several times a day
 *   next.mjs known ID …    ID ID          the ids, checked against pieces.json
 */
import { execFileSync } from 'node:child_process';
import { pieces } from './lib.mjs';

/** @param {string} what @param {string[]} ids @param {{id: string}[]} list @param {string[]} tags */
export function next(what, ids, list, tags) {
  const known = new Set(list.map((p) => p.id));
  for (const id of ids) if (!known.has(id)) throw new Error(`No piece "${id}" in pieces.json`);
  const posted = new Set(tags.filter((t) => t.startsWith('yt/posted/')).map((t) => t.slice(10)));
  /** piece → the latest run that was approved */
  const ok = new Map();
  for (const t of tags) {
    const m = t.match(/^yt\/ok\/([a-z0-9-]+)\/(\d+)$/);
    if (m && +m[2] > +(ok.get(m[1]) ?? 0)) ok.set(m[1], m[2]);
  }
  if (what === 'known') {
    if (!ids.length) throw new Error('Which pieces?');
    return ids.join(' ');
  }
  if (what === 'make') return `ids=${JSON.stringify(ids.length ? ids : list.filter((p) => !posted.has(p.id) && !ok.has(p.id)).slice(0, 5).map((p) => p.id))}`;
  if (what === 'post') {
    const p = list.find((x) => ok.has(x.id) && !posted.has(x.id));
    return `id=${p?.id ?? ''}\nrun=${p ? ok.get(p.id) : ''}`;
  }
  throw new Error(`Unknown: ${what}`);
}

/**
 * Whether something was posted on the posting day of `now` (ms). That day runs from noon to noon UTC: GitHub can start the
 * evening's tries 5 hours late, after midnight, and such a post belongs to the day before. @param {string[]} dated "tag unix-seconds" @param {number} now
 */
export function postedOn(dated, now) {
  const day = (/** @type {number} */ ms) => new Date(ms - 12 * 3600_000).toISOString().slice(0, 10);
  return dated.some((t) => t.startsWith('yt/posted/') && day(+t.split(' ')[1] * 1000) === day(now));
}

if (process.argv[1]?.endsWith('next.mjs')) {
  const [what, ...args] = process.argv.slice(2);
  const once = args.includes('--once-a-day');
  const dated = execFileSync('git', ['for-each-ref', 'refs/tags/yt', '--format=%(refname:lstrip=2) %(creatordate:unix)']).toString().split('\n').filter(Boolean);
  if (once && postedOn(dated, Date.now())) console.log('id=\nrun=');
  else console.log(next(what, args.filter((a) => a !== '--once-a-day'), pieces(), dated.map((t) => t.split(' ')[0])));
}
