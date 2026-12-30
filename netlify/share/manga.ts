/**
 * Manga recommendations typed in on the site (src/components/layout/MangaAsk.tsx), for the owner to read on the admin
 * page. What is stored, and nothing else: the text, the language of the page and the time. The IP address is not read,
 * hashed or stored here (Netlify's own rate limit, netlify/functions/manga.ts, stops floods). The Privacy page says so.
 *
 * Key, in the same store as the share links (store.ts): manga/<time>-<rand>
 */
import { randomBytes } from 'node:crypto';
import { allowedOrigin, json, readBody, text, type Deps } from './core';
import { getJSON, setJSON, type KV } from './store';
import { isLang } from '../../src/i18n/langs';
import { MANGA_MAX_CHARS } from '../../src/lib/mangaLimits';

export interface MangaTip {
  ref: string;
  at: number;
  lang: string;
  text: string;
}

/** a full box takes nothing more until the owner deletes some: a flood can't fill the store */
export const MANGA_MAX = 1000;
const KEEP_MS = 365 * 24 * 3600 * 1000;
const REF = /^[0-9a-z]+-[0-9a-f]{8}$/;

export async function handleManga(req: Request, deps: Pick<Deps, 'kv' | 'now'>): Promise<Response> {
  if (req.method !== 'POST') return json(405, { error: 'Method not allowed' }, { Allow: 'POST' });
  if (!allowedOrigin(req.headers.get('origin'), req.url)) return json(403, { error: 'Forbidden origin' });
  const body = await readBody(req, 4096);
  if (!body) return json(413, { error: 'too_large' });
  let r: { text?: unknown; lang?: unknown } | null = null;
  try {
    r = JSON.parse(Buffer.from(body).toString('utf8'));
  } catch {
    /* answered below */
  }
  const words = text(r?.text, MANGA_MAX_CHARS, true);
  if (!words || !isLang(r?.lang)) return json(400, { error: 'invalid' });
  if ((await deps.kv.list('manga/', MANGA_MAX)).length >= MANGA_MAX) return json(503, { error: 'full' });
  const now = (deps.now ?? Date.now)();
  const ref = `${now.toString(36).padStart(9, '0')}-${randomBytes(4).toString('hex')}`;
  await setJSON(deps.kv, `manga/${ref}`, { ref, at: now, lang: r!.lang, text: words } satisfies MangaTip);
  return json(201, { ok: true });
}

/** All of them, newest first. */
export async function readManga(kv: KV): Promise<MangaTip[]> {
  const keys = (await kv.list('manga/', MANGA_MAX)).sort().reverse();
  const out: MangaTip[] = [];
  for (let i = 0; i < keys.length; i += 25) out.push(...(await Promise.all(keys.slice(i, i + 25).map((k) => getJSON<MangaTip>(kv, k)))).filter((t): t is MangaTip => !!t));
  return out;
}

export async function deleteManga(kv: KV, ref: unknown): Promise<boolean> {
  if (typeof ref !== 'string' || !REF.test(ref) || !(await kv.get(`manga/${ref}`))) return false;
  await kv.delete(`manga/${ref}`);
  return true;
}

/** Deletes the ones older than a year (daily, netlify/functions/share-cleanup.ts), as the Privacy page promises. */
export async function sweepManga(kv: KV, now: number): Promise<number> {
  // (the time is in the key)
  const old = (await kv.list('manga/', 1_000_000)).filter((k) => now - parseInt(k.slice('manga/'.length).split('-')[0], 36) > KEEP_MS);
  await Promise.all(old.map((k) => kv.delete(k)));
  return old.length;
}
