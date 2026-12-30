/**
 * Share links (/s/:id) on the server: create, read, delete, report, copyright notices and the
 * owner's admin actions. The Netlify functions (netlify/functions/share*.ts) are thin wrappers that
 * pass the Blobs store; tests pass an in-memory one (store.ts memoryKV).
 *
 * What is stored, and nothing else (the Privacy page says the same, src/pages/Legal.tsx):
 *  - per link: the share data (notes, sheet, title, artist), its creation time, its size, a hash of
 *    the sharer's IP address and a hash of its delete token;
 *  - per hashed IP: how many links / reports it sent today (for the daily limits), removed links
 *    (strikes) and whether the owner blocked it (repeat infringers);
 *  - reports and copyright notices, as sent, for the owner to review;
 *  - anonymous import and export counts, not tied to any link or address (counts.ts);
 *  - reviews and manga recommendations typed in for the owner, not tied to any link or address (messages.ts).
 * IP addresses are never stored: only sha256(SHARE_IP_SALT | ip), which can't be turned back into
 * the address but lets the same sharer be recognized.
 *
 * Environment:
 *   SHARE_IP_SALT        secret mixed into the IP hash (set it once and keep it: changing it makes
 *                        old hashes, and so blocks, stop matching)
 *   ADMIN_TOKEN          the owner's secret for /api/share-admin (16+ characters; unset = admin off)
 *   SHARE_DAILY_LIMIT    links one IP may create per day (default 20)
 *   REPORT_DAILY_LIMIT   reports and notices one IP may send per day (default 10)
 *   ALERT_*              email alerts to the owner for each report (netlify/share/notify.ts)
 *   URL, DEPLOY_PRIME_URL, DEPLOY_URL, EXTRA_ALLOWED_ORIGINS   allowed origins (as backend-token.ts)
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { getJSON, setJSON, type KV } from './store';
import { readCounts } from './counts';
import { deleteMessage, readMessages } from './messages';
import { alertConfig, alertStatus, sendErrorText, sendTestAlert, type TransportFactory } from './notify';
import { isMessageKind } from '../../src/lib/messageKinds';
import { SHARE_MAX_GZIP_BYTES, SHARE_MAX_JSON_BYTES, isShareId, validateSharePayload } from '../../src/lib/share/format';

export interface Deps {
  kv: KV;
  /** the client's IP address (Netlify's context.ip) */
  ip?: string;
  now?: () => number;
  /** drops a link's cached answers from Netlify's CDN (after a delete or removal) */
  purge?: (ids: string[]) => Promise<void>;
  /** emails the owner about a new report or notice (netlify/share/notify.ts reportNotifier); may throw */
  notify?: (r: ShareReport) => Promise<void>;
  /** keeps the function running after the answer is sent (Netlify's context.waitUntil) */
  waitUntil?: (p: Promise<unknown>) => void;
  /** how the admin page's test email is sent (tests pass a fake; default SMTP) */
  alertTransport?: TransportFactory;
}

export interface ShareMeta {
  id: string;
  created: number;
  ipHash: string;
  /** bytes of the stored share data */
  size: number;
  title: string;
  artist?: string;
  deleteHash: string;
  /** removed by the owner: kept (hidden) so it can be put back after a valid counter-notice */
  removed?: { at: number; reason: 'copyright' | 'other'; note?: string };
}

export type ReportReason = 'copyright' | 'offensive' | 'spam' | 'other';

export interface ShareReport {
  ref: string;
  kind: 'report' | 'takedown';
  at: number;
  ipHash: string;
  status: 'open' | 'done' | 'rejected';
  ids: string[];
  /** report */
  reason?: ReportReason;
  details?: string;
  contact?: string;
  /** takedown (copyright notice) */
  name?: string;
  email?: string;
  onBehalfOf?: string;
  address?: string;
  phone?: string;
  work?: string;
  links?: string[];
  goodFaith?: true;
  accurate?: true;
  signature?: string;
  /** the owner's note when resolving */
  note?: string;
}

const env = (k: string): string => (process.env[k] ?? '').trim();
const intEnv = (k: string, def: number): number => {
  const v = Number(env(k));
  return Number.isInteger(v) && v > 0 ? v : def;
};

/* ---------------- helpers ---------------- */

const NO_STORE = { 'Cache-Control': 'no-store' };

export function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...NO_STORE, ...headers } });
}

/**
 * Whether a POST comes from the app: its Origin is the site the function was called on (`reqUrl`;
 * Netlify doesn't always give functions URL / DEPLOY_PRIME_URL at run time, e.g. on deploy
 * previews) or one of the configured origins.
 */
export function allowedOrigin(origin: string | null, reqUrl?: string): boolean {
  if (!origin) return false;
  if (reqUrl) {
    try {
      if (new URL(reqUrl).origin === origin) return true;
    } catch {
      /* not a URL: check the list */
    }
  }
  const allowed = [env('URL'), env('DEPLOY_PRIME_URL'), env('DEPLOY_URL'), ...env('EXTRA_ALLOWED_ORIGINS').split(',')].map((s) => s.trim()).filter(Boolean);
  return allowed.includes(origin);
}

const sha256 = (s: string): string => createHash('sha256').update(s).digest('hex');

/**
 * The address a sharer is counted and blocked by: an IPv4 address as is, an IPv6 address by its /64
 * (one home or server gets a whole /64, so a new address per request must not mean a new sharer).
 */
export function sharerIp(ip: string): string {
  let s = ip.trim().toLowerCase();
  if (s.startsWith('::ffff:') && s.includes('.')) return s.slice(7);
  if (!s.includes(':')) return s;
  s = s.split('%')[0];
  const parts = s.split('::');
  const a = parts[0] ? parts[0].split(':') : [];
  const b = parts.length > 1 && parts[1] ? parts[1].split(':') : [];
  const fill = parts.length > 1 ? new Array<string>(Math.max(0, 8 - a.length - b.length)).fill('0') : [];
  const groups = [...a, ...fill, ...b];
  return `${groups.slice(0, 4).map((x) => (parseInt(x, 16) || 0).toString(16)).join(':')}::/64`;
}

/** sha256 of the salted IP (its /64 for IPv6: sharerIp), 32 hex characters. */
export function ipHashOf(ip: string): string {
  const salt = env('SHARE_IP_SALT') || `piano2vision-share|${env('SITE_ID')}`;
  return sha256(`${salt}|${sharerIp(ip)}`).slice(0, 32);
}

function clientIp(req: Request, deps: Deps): string {
  return deps.ip || req.headers.get('x-nf-client-connection-ip') || req.headers.get('x-forwarded-for')?.split(',')[0].trim() || 'unknown';
}

const BASE62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
/** 8 random base62 characters (about 47 bits). */
export function newShareId(): string {
  let out = '';
  while (out.length < 8) {
    for (const b of randomBytes(16)) {
      if (b < 248 && out.length < 8) out += BASE62[b % 62]; // 248 = 4 * 62: no bias
    }
  }
  return out;
}

const newToken = (): string => randomBytes(24).toString('base64url');

function sameHash(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

const day = (t: number): string => new Date(t).toISOString().slice(0, 10);

/** How long an email may hold up an answer (Netlify ends synchronous functions after 10 s). */
export const ALERT_WAIT_MS = 8000;

/** `p`, or a rejection after `ms` (the timer doesn't keep the process alive). */
function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error('timed out'), { code: 'ETIMEDOUT' })), ms);
    (timer as { unref?: () => void }).unref?.();
  });
  return Promise.race([p, late]).finally(() => clearTimeout(timer));
}

/**
 * Counts this attempt (before any work, valid or not) and says whether the hashed IP is still within
 * its daily limit. One key per attempt (rate/<kind>/<ipHash>/<day>/<random>): parallel requests can't
 * all read the same count and slip through (Blobs has no compare-and-set).
 */
async function takeSlot(kv: KV, kind: string, ipHash: string, limit: number, now: number): Promise<boolean> {
  const prefix = `rate/${kind}/${ipHash}/${day(now)}/`;
  await kv.set(prefix + randomBytes(6).toString('hex'), '1');
  return (await kv.list(prefix, limit + 1)).length <= limit;
}

/** Deletes keys a few at a time in parallel (the daily cleanup has a time limit). */
async function deleteAll(kv: KV, keys: string[]): Promise<void> {
  for (let i = 0; i < keys.length; i += 25) await Promise.all(keys.slice(i, i + 25).map((k) => kv.delete(k)));
}

/**
 * Deletes the daily counts of earlier days (run once a day by netlify/functions/share-cleanup.ts), so
 * a hashed IP's count is kept for a day at most. Returns how many were deleted.
 */
export async function sweepRates(kv: KV, now: number): Promise<number> {
  const today = day(now);
  // rate/<kind>/<ipHash>/<day>/<random> (and the older rate/<kind>/<ipHash>/<day>)
  const old = (await kv.list('rate/', 1_000_000)).filter((k) => k.split('/')[3] !== today);
  await deleteAll(kv, old);
  return old.length;
}

/** How long removed links, repeat-infringer records, blocks, reports and notices are kept (the Privacy page: "up to 3 years"). */
export const KEEP_MS = 3 * 365 * 24 * 3600 * 1000;

/**
 * Deletes what the Privacy page promises to keep at most 3 years (run once a day with sweepRates):
 * links removed more than KEEP_MS ago (their data and record), repeat-infringer records and blocks,
 * and reports and copyright notices. Links that are still up are not touched. Returns how many
 * records were deleted.
 */
export async function sweepOld(kv: KV, now: number): Promise<number> {
  const old = (at: number | undefined) => typeof at === 'number' && now - at > KEEP_MS;
  let n = 0;
  // removed links are listed under removed/<id> (set by the admin's remove, cleared by restore), so
  // the live links are never read here
  for (const k of await kv.list('removed/', 1_000_000)) {
    const id = k.slice('removed/'.length);
    const meta = await getJSON<ShareMeta>(kv, `meta/${id}`);
    if (!meta?.removed) {
      await kv.delete(k); // restored or deleted since
      continue;
    }
    if (!old(meta.removed.at)) continue;
    await deleteAll(kv, [`data/${id}`, `meta/${id}`, k]);
    n++;
  }
  for (const prefix of ['strike/', 'block/', 'report/']) {
    const keys = await kv.list(prefix, 1_000_000);
    for (let i = 0; i < keys.length; i += 25) {
      const batch = keys.slice(i, i + 25);
      const recs = await Promise.all(batch.map((k) => getJSON<{ at?: number }>(kv, k)));
      const gone = batch.filter((_, j) => recs[j] && old(recs[j]!.at));
      await deleteAll(kv, gone);
      n += gone.length;
    }
  }
  return n;
}

async function purge(deps: Deps, ids: string[]): Promise<void> {
  try {
    await deps.purge?.(ids);
  } catch (e) {
    console.error('cache purge failed', e);
  }
}

/** The answers about one link are tagged, so a delete or removal can drop them from the CDN. */
export const cacheTag = (id: string): string => `share-${id}`;

/* ---------------- /api/share and /api/share/:id ---------------- */

export async function handleShare(req: Request, deps: Deps, id?: string): Promise<Response> {
  if (!id) {
    if (req.method === 'POST') return createShare(req, deps);
    return json(405, { error: 'Method not allowed' }, { Allow: 'POST' });
  }
  if (req.method === 'GET' || req.method === 'HEAD') return getShare(id, deps);
  if (req.method === 'DELETE') return deleteShare(req, id, deps);
  return json(405, { error: 'Method not allowed' }, { Allow: 'GET, DELETE' });
}

export async function readBody(req: Request, max: number): Promise<Uint8Array | null> {
  const len = Number(req.headers.get('content-length') ?? '0');
  if (len > max) return null;
  if (!req.body) return new Uint8Array();
  const reader = req.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      void reader.cancel();
      return null;
    }
    parts.push(value);
  }
  return Buffer.concat(parts);
}

async function createShare(req: Request, deps: Deps): Promise<Response> {
  const origin = req.headers.get('origin');
  if (!allowedOrigin(origin, req.url)) return json(403, { error: 'Forbidden origin' });
  const { kv } = deps;
  const now = (deps.now ?? Date.now)();
  const ipHash = ipHashOf(clientIp(req, deps));
  if (await kv.get(`block/${ipHash}`)) return json(403, { error: 'blocked', message: 'Share links can’t be made from this connection. If you think this is a mistake, contact us.' });
  if (!(await takeSlot(kv, 'share', ipHash, intEnv('SHARE_DAILY_LIMIT', 20), now)))
    return json(429, { error: 'limit', message: 'You’ve made a lot of share links today. Please try again tomorrow.' });

  const body = await readBody(req, SHARE_MAX_GZIP_BYTES);
  if (!body) return json(413, { error: 'too_large', message: 'This song is too big to share.' });
  let text: string;
  try {
    const gz = (req.headers.get('content-type') ?? '').includes('gzip');
    text = gz ? gunzipSync(body, { maxOutputLength: SHARE_MAX_JSON_BYTES }).toString('utf8') : Buffer.from(body).toString('utf8');
  } catch {
    return json(413, { error: 'too_large', message: 'This song is too big to share.' });
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return json(400, { error: 'invalid', message: 'Invalid share data' });
  }
  const check = validateSharePayload(raw);
  if (!check.ok) return json(400, { error: 'invalid', message: check.error });

  let id = '';
  for (let i = 0; i < 5 && !id; i++) {
    const c = newShareId();
    if (!(await kv.get(`meta/${c}`))) id = c;
  }
  if (!id) return json(503, { error: 'busy', message: 'Please try again.' });
  const data = JSON.stringify(check.payload);
  const deleteToken = newToken();
  const meta: ShareMeta = {
    id,
    created: now,
    ipHash,
    size: Buffer.byteLength(data),
    title: check.payload.title,
    ...(check.payload.artist ? { artist: check.payload.artist } : {}),
    deleteHash: sha256(deleteToken),
  };
  await kv.set(`data/${id}`, data);
  await setJSON(kv, `meta/${id}`, meta);
  return json(201, { id, url: `${origin}/s/${id}`, deleteToken });
}

async function getShare(id: string, deps: Deps): Promise<Response> {
  if (!isShareId(id)) return json(404, { error: 'not_found' });
  const meta = await getJSON<ShareMeta>(deps.kv, `meta/${id}`);
  if (meta?.removed)
    return json(404, { error: 'removed', reason: meta.removed.reason }, { 'Cache-Control': 'public, max-age=60', 'Netlify-Cache-Tag': cacheTag(id), 'X-Robots-Tag': 'noindex' });
  const data = meta ? await deps.kv.get(`data/${id}`) : null;
  if (!meta || data === null) return json(404, { error: 'not_found' });
  // the data never changes: browsers keep it 5 minutes, Netlify's CDN an hour (dropped at once on a delete or removal)
  return new Response(`{"id":${JSON.stringify(id)},"created":${meta.created},"payload":${data}}`, {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'public, max-age=300',
      'Netlify-CDN-Cache-Control': 'public, s-maxage=3600',
      'Netlify-Cache-Tag': cacheTag(id),
      'X-Robots-Tag': 'noindex',
    },
  });
}

async function deleteShare(req: Request, id: string, deps: Deps): Promise<Response> {
  const token = req.headers.get('x-delete-token') ?? '';
  if (!isShareId(id) || !token) return json(404, { error: 'not_found' });
  const meta = await getJSON<ShareMeta>(deps.kv, `meta/${id}`);
  if (!meta) return json(404, { error: 'not_found' });
  if (!sameHash(sha256(token), meta.deleteHash)) return json(403, { error: 'wrong_token' });
  await deps.kv.delete(`data/${id}`);
  // a link removed after a copyright notice keeps its small record (title, hashed IP) for repeat-infringer checks
  if (meta.removed) await setJSON(deps.kv, `meta/${id}`, { ...meta, size: 0 });
  else await deps.kv.delete(`meta/${id}`);
  await purge(deps, [id]);
  return json(200, { ok: true });
}

/* ---------------- /api/share-report ---------------- */

const REPORT_REASONS: ReportReason[] = ['copyright', 'offensive', 'spam', 'other'];
const EMAIL_RE = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[^\s@<>()[\]\\,;:"]{2,}$/;

/** Text without control characters (line breaks kept when `lines`), trimmed and capped. */
export function text(x: unknown, max: number, lines = false): string {
  if (typeof x !== 'string') return '';
  const s = lines ? x.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000B-\u001F\u007F-\u009F]/g, '') : x.replace(/[\u0000-\u001F\u007F-\u009F]/g, ' ');
  return s.trim().slice(0, max);
}

/** The share id in a link (…/s/AbCd1234) or on its own. */
export function shareIdIn(s: string): string | null {
  const m = /(?:^|\/s\/)([0-9A-Za-z]{8})(?=$|[/?#\s])/.exec(s.trim());
  return m ? m[1] : null;
}

export async function handleReport(req: Request, deps: Deps): Promise<Response> {
  if (req.method !== 'POST') return json(405, { error: 'Method not allowed' }, { Allow: 'POST' });
  if (!allowedOrigin(req.headers.get('origin'), req.url)) return json(403, { error: 'Forbidden origin' });
  const { kv } = deps;
  const now = (deps.now ?? Date.now)();
  const ipHash = ipHashOf(clientIp(req, deps));
  if (!(await takeSlot(kv, 'report', ipHash, intEnv('REPORT_DAILY_LIMIT', 10), now)))
    return json(429, { error: 'limit', message: 'Too many reports from this connection today. Please email us instead.' });
  const body = await readBody(req, 16 * 1024);
  if (!body) return json(413, { error: 'too_large' });
  let r: Record<string, unknown>;
  try {
    r = JSON.parse(Buffer.from(body).toString('utf8'));
    if (!r || typeof r !== 'object' || Array.isArray(r)) throw new Error();
  } catch {
    return json(400, { error: 'invalid', message: 'Invalid request' });
  }
  const bad = (message: string) => json(400, { error: 'invalid', message });
  const ref = `${now.toString(36).padStart(9, '0')}-${randomBytes(4).toString('hex')}`;
  let report: ShareReport;
  if (r.type === 'report') {
    const id = shareIdIn(text(r.id, 300));
    if (!id) return bad('Which link is this about?');
    if (!(await kv.get(`meta/${id}`))) return json(404, { error: 'not_found', message: 'That link doesn’t exist.' });
    if (!REPORT_REASONS.includes(r.reason as ReportReason)) return bad('Pick a reason.');
    const details = text(r.details, 2000, true);
    const contact = text(r.contact, 200);
    report = { ref, kind: 'report', at: now, ipHash, status: 'open', ids: [id], reason: r.reason as ReportReason, ...(details ? { details } : {}), ...(contact ? { contact } : {}) };
  } else if (r.type === 'takedown') {
    const name = text(r.name, 120);
    const email = text(r.email, 200);
    const work = text(r.work, 2000, true);
    const signature = text(r.signature, 120);
    const links = Array.isArray(r.links) ? r.links.slice(0, 20).map((l) => text(l, 300)).filter(Boolean) : [];
    const ids = [...new Set(links.map(shareIdIn).filter((x): x is string => !!x))];
    if (name.length < 2) return bad('Enter your full name.');
    if (!EMAIL_RE.test(email)) return bad('Enter a valid email address.');
    if (work.length < 3) return bad('Describe the work you own.');
    if (!ids.length) return bad('Add the share link(s), like https://piano2vision.com/s/AbCd1234.');
    if (r.goodFaith !== true || r.accurate !== true) return bad('Both statements must be checked.');
    if (signature.length < 2) return bad('Type your full name as your signature.');
    const onBehalfOf = text(r.onBehalfOf, 200);
    const address = text(r.address, 300, true);
    const phone = text(r.phone, 50);
    report = {
      ref,
      kind: 'takedown',
      at: now,
      ipHash,
      status: 'open',
      ids,
      links,
      name,
      email,
      ...(onBehalfOf ? { onBehalfOf } : {}),
      ...(address ? { address } : {}),
      ...(phone ? { phone } : {}),
      work,
      goodFaith: true,
      accurate: true,
      signature,
    };
  } else return bad('Unknown request');
  await setJSON(kv, `report/${ref}`, report);
  await alertOwner(deps, deps.notify && (() => deps.notify!(report)), `report alert not sent (ref ${report.ref})`);
  return json(201, { ok: true, ref });
}

/**
 * Emails the owner about something just stored (`send`: netlify/share/notify.ts). With waitUntil the email goes out
 * after the answer; without it the answer waits for it, at most ALERT_WAIT_MS. A failed email never changes the
 * answer: it is logged in one short line.
 */
export async function alertOwner(deps: Pick<Deps, 'waitUntil'>, send: (() => Promise<void>) | undefined, about: string): Promise<void> {
  if (!send) return;
  let sending: Promise<void>;
  try {
    sending = send();
  } catch (e) {
    sending = Promise.reject(e);
  }
  const logged = withTimeout(sending, ALERT_WAIT_MS * (deps.waitUntil ? 3 : 1)).catch((e) => console.error(`${about}: ${sendErrorText(e, alertConfig())}`));
  if (deps.waitUntil) {
    try {
      deps.waitUntil(logged);
      return;
    } catch {
      /* no background work here: wait for it */
    }
  }
  await logged;
}

/* ---------------- /api/share-admin ---------------- */

function adminOk(req: Request): boolean | null {
  const secret = env('ADMIN_TOKEN');
  if (secret.length < 16) return null;
  const m = /^Bearer\s+(.+)$/i.exec(req.headers.get('authorization') ?? '');
  return !!m && sameHash(sha256(m[1].trim()), sha256(secret));
}

const publicMeta = ({ deleteHash: _d, ...m }: ShareMeta) => (void _d, m);

export async function handleAdmin(req: Request, deps: Deps): Promise<Response> {
  const ok = adminOk(req);
  if (ok === null) return json(404, { error: 'Admin is not set up (ADMIN_TOKEN)' });
  if (!ok) return json(401, { error: 'Unauthorized' }, { 'WWW-Authenticate': 'Bearer' });
  const { kv } = deps;
  const now = (deps.now ?? Date.now)();
  if (req.method === 'GET') {
    const url = new URL(req.url);
    const view = url.searchParams.get('view') ?? 'reports';
    if (view === 'reports') {
      const status = url.searchParams.get('status');
      // every key (the list comes oldest first), then the newest
      const keys = (await kv.list('report/', 1_000_000)).sort().reverse().slice(0, 500);
      const out: ShareReport[] = [];
      for (const k of keys) {
        const r = await getJSON<ShareReport>(kv, k);
        if (r && (!status || r.status === status)) out.push(r);
        if (out.length >= 200) break;
      }
      // the state of each reported link, for the admin page: its title, removed or not, or gone
      const links: Record<string, { title: string; artist?: string; removed?: ShareMeta['removed'] } | { gone: true }> = {};
      for (const id of new Set(out.flatMap((r) => r.ids))) {
        const meta = isShareId(id) ? await getJSON<ShareMeta>(kv, `meta/${id}`) : null;
        links[id] = meta ? { title: meta.title, ...(meta.artist ? { artist: meta.artist } : {}), ...(meta.removed ? { removed: meta.removed } : {}) } : { gone: true };
      }
      return json(200, { reports: out, links });
    }
    if (view === 'alerts') {
      // whether email alerts are set up: no password or username, the inbox masked
      return json(200, await alertStatus(kv, now));
    }
    if (view === 'counts') {
      // anonymous import and export counts per day (counts.ts)
      const days = Math.min(90, Math.max(1, Math.floor(Number(url.searchParams.get('days')) || 30)));
      return json(200, { days: await readCounts(kv, now, days) });
    }
    if (view === 'messages') {
      const kind = url.searchParams.get('kind');
      return isMessageKind(kind) ? json(200, { messages: await readMessages(kv, kind) }) : json(400, { error: 'kind' });
    }
    if (view === 'share') {
      const id = url.searchParams.get('id') ?? '';
      const meta = isShareId(id) ? await getJSON<ShareMeta>(kv, `meta/${id}`) : null;
      if (!meta) return json(404, { error: 'not_found' });
      const strikes = (await kv.list(`strike/${meta.ipHash}/`)).length;
      const blocked = !!(await kv.get(`block/${meta.ipHash}`));
      return json(200, { share: publicMeta(meta), strikes, blocked });
    }
    if (view === 'sharer') {
      // every link of one hashed IP (the list of links can be long: capped)
      const ipHash = url.searchParams.get('ipHash') ?? '';
      if (!/^[0-9a-f]{32}$/.test(ipHash)) return json(400, { error: 'ipHash' });
      const shares: Omit<ShareMeta, 'deleteHash'>[] = [];
      for (const k of await kv.list('meta/', 20000)) {
        const m = await getJSON<ShareMeta>(kv, k);
        if (m?.ipHash === ipHash) shares.push(publicMeta(m));
      }
      const strikes = (await kv.list(`strike/${ipHash}/`)).map((k) => k.split('/').pop());
      return json(200, { ipHash, shares, strikes, blocked: !!(await kv.get(`block/${ipHash}`)) });
    }
    if (view === 'blocked') {
      const out: { ipHash: string; at: number; note?: string }[] = [];
      for (const k of await kv.list('block/')) {
        const b = await getJSON<{ at: number; note?: string }>(kv, k);
        if (b) out.push({ ipHash: k.slice('block/'.length), ...b });
      }
      return json(200, { blocked: out });
    }
    return json(400, { error: 'Unknown view' });
  }
  if (req.method !== 'POST') return json(405, { error: 'Method not allowed' }, { Allow: 'GET, POST' });
  const body = await readBody(req, 16 * 1024);
  let a: Record<string, unknown>;
  try {
    a = JSON.parse(Buffer.from(body ?? new Uint8Array()).toString('utf8'));
    if (!a || typeof a !== 'object') throw new Error();
  } catch {
    return json(400, { error: 'Invalid JSON' });
  }
  const note = text(a.note, 500);
  const id = typeof a.id === 'string' ? (shareIdIn(a.id) ?? '') : '';
  const metaOf = async () => (isShareId(id) ? getJSON<ShareMeta>(kv, `meta/${id}`) : null);
  switch (a.action) {
    case 'remove': {
      const meta = await metaOf();
      if (!meta) return json(404, { error: 'not_found' });
      const reason = a.reason === 'other' ? 'other' : 'copyright';
      await setJSON(kv, `meta/${id}`, { ...meta, removed: { at: now, reason, ...(note ? { note } : {}) } });
      await setJSON(kv, `removed/${id}`, { at: now });
      if (reason === 'copyright') await setJSON(kv, `strike/${meta.ipHash}/${id}`, { at: now });
      await purge(deps, [id]);
      const strikes = (await kv.list(`strike/${meta.ipHash}/`)).length;
      return json(200, { ok: true, id, ipHash: meta.ipHash, strikes, blocked: !!(await kv.get(`block/${meta.ipHash}`)) });
    }
    case 'restore': {
      const meta = await metaOf();
      if (!meta) return json(404, { error: 'not_found' });
      if (!(await kv.get(`data/${id}`))) return json(409, { error: 'The sharer deleted this link: there is nothing to put back.' });
      const { removed: _r, ...rest } = meta;
      void _r;
      await setJSON(kv, `meta/${id}`, rest);
      await kv.delete(`removed/${id}`);
      await kv.delete(`strike/${meta.ipHash}/${id}`);
      await purge(deps, [id]);
      return json(200, { ok: true, id });
    }
    case 'delete': {
      const meta = await metaOf();
      if (!meta) return json(404, { error: 'not_found' });
      await kv.delete(`data/${id}`);
      await kv.delete(`meta/${id}`);
      await purge(deps, [id]);
      return json(200, { ok: true, id });
    }
    case 'block':
    case 'unblock': {
      let ipHash = typeof a.ipHash === 'string' ? a.ipHash : '';
      if (!ipHash && id) ipHash = (await metaOf())?.ipHash ?? '';
      if (!/^[0-9a-f]{32}$/.test(ipHash)) return json(400, { error: 'ipHash (or the id of one of their links) needed' });
      if (a.action === 'block') await setJSON(kv, `block/${ipHash}`, { at: now, ...(note ? { note } : {}) });
      else await kv.delete(`block/${ipHash}`);
      return json(200, { ok: true, ipHash, blocked: a.action === 'block' });
    }
    case 'resolve': {
      const ref = typeof a.ref === 'string' && /^[0-9a-z]+-[0-9a-f]{8}$/.test(a.ref) ? a.ref : '';
      const r = ref ? await getJSON<ShareReport>(kv, `report/${ref}`) : null;
      if (!r) return json(404, { error: 'not_found' });
      const status = a.status === 'open' || a.status === 'rejected' ? a.status : 'done';
      await setJSON(kv, `report/${ref}`, { ...r, status, ...(note ? { note } : {}) });
      return json(200, { ok: true, ref, status });
    }
    case 'test-alert': {
      if (!alertConfig()) return json(409, { ok: false, error: 'Email alerts are off. Set ALERT_SMTP_USER, ALERT_SMTP_PASS and ALERT_EMAIL_TO in Netlify, then redeploy.' });
      try {
        await withTimeout(sendTestAlert(process.env, { site: new URL(req.url).origin, transport: deps.alertTransport }), ALERT_WAIT_MS);
      } catch (e) {
        const error = sendErrorText(e, alertConfig());
        console.error(`test alert not sent: ${error}`);
        return json(502, { ok: false, error });
      }
      return json(200, { ok: true, to: (await alertStatus(kv, now)).to });
    }
    case 'delete-message':
      return (await deleteMessage(kv, a.kind, a.ref)) ? json(200, { ok: true }) : json(404, { error: 'not_found' });
    case 'delete-report': {
      const ref = typeof a.ref === 'string' && /^[0-9a-z]+-[0-9a-f]{8}$/.test(a.ref) ? a.ref : '';
      if (!ref || !(await kv.get(`report/${ref}`))) return json(404, { error: 'not_found' });
      await kv.delete(`report/${ref}`);
      return json(200, { ok: true, ref });
    }
  }
  return json(400, { error: 'Unknown action' });
}

/* ---------------- /s/:id (the page, with link-preview tags) ---------------- */

const escHtml = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The title and description a link preview shows for a share (also used by the page itself). */
export function shareHead(meta: Pick<ShareMeta, 'title' | 'artist'> | null): { title: string; description: string } {
  if (!meta) return { title: 'Shared sheet music | Piano2Vision', description: 'This share link was removed or doesn’t exist. Turn any song into piano sheet music with Piano2Vision.' };
  const by = meta.artist ? ` by ${meta.artist}` : '';
  return {
    title: `${meta.title}${by} – Piano sheet music | Piano2Vision`,
    description: `Piano sheet music for “${meta.title}”${by}: play it, watch the falling notes, and download the PDF, MIDI or MusicXML. Made with Piano2Vision.`,
  };
}

/** The app page (app.html) with this share's title and link-preview tags. */
export function injectShareHead(shell: string, head: { title: string; description: string }, url: string): string {
  const t = escHtml(head.title);
  const d = escHtml(head.description);
  const u = escHtml(url);
  // function replacers: a title with $' or $& must not be read as a replacement pattern
  const set = (html: string, re: RegExp, tag: string) => (re.test(html) ? html.replace(re, () => tag) : html.replace('</head>', () => `${tag}</head>`));
  let out = shell;
  out = set(out, /<title>[^<]*<\/title>/, `<title>${t}</title>`);
  out = set(out, /<meta name="description"[^>]*>/, `<meta name="description" content="${d}" />`);
  out = set(out, /<meta property="og:title"[^>]*>/, `<meta property="og:title" content="${t}" />`);
  out = set(out, /<meta property="og:description"[^>]*>/, `<meta property="og:description" content="${d}" />`);
  out = set(out, /<meta property="og:url"[^>]*>/, `<meta property="og:url" content="${u}" />`);
  return out;
}

/** Headers of the app page worth keeping on the function's answer (Netlify's [[headers]] rules don't apply to functions). */
export const KEEP_HEADERS = ['content-security-policy', 'x-frame-options', 'x-content-type-options', 'referrer-policy', 'permissions-policy'];

export async function handleSharePage(req: Request, deps: Deps, id: string, shell: { html: string; headers: Headers }): Promise<Response> {
  const meta = isShareId(id) ? await getJSON<ShareMeta>(deps.kv, `meta/${id}`) : null;
  const live = meta && !meta.removed ? meta : null;
  const origin = new URL(req.url).origin;
  const html = injectShareHead(shell.html, shareHead(live), isShareId(id) ? `${origin}/s/${id}` : `${origin}/`);
  const headers: Record<string, string> = { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=0, must-revalidate', 'X-Robots-Tag': 'noindex' };
  if (live) {
    headers['Netlify-CDN-Cache-Control'] = 'public, s-maxage=3600';
    headers['Netlify-Cache-Tag'] = cacheTag(id);
  }
  for (const h of KEEP_HEADERS) {
    const v = shell.headers.get(h);
    if (v) headers[h] = v;
  }
  return new Response(html, { status: live ? 200 : 404, headers });
}
