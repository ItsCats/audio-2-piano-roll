/**
 * Reviews of the site and manga recommendations typed in on it (src/components/layout/TellBox.tsx), for the owner to
 * read on the admin page. What is stored, and nothing else: which of the two it is, the text, the language of the page
 * and the time. A copy goes to the owner by email when alerts are set up (notify.ts). The IP address is not read, hashed or stored here (Netlify's own rate limit,
 * netlify/functions/message.ts, stops floods). The Privacy page says so.
 *
 * Key, in the same store as the share links (store.ts): msg/<kind>/<time>-<rand>
 */
import { randomBytes } from 'node:crypto';
import { alertOwner, allowedOrigin, json, readBody, text, type Deps } from './core';
import { getJSON, setJSON, type KV } from './store';
import { isLang } from '../../src/i18n/langs';
import { MESSAGE_MAX_CHARS, isMessageKind, type MessageKind } from '../../src/lib/messageKinds';

export interface Message {
  ref: string;
  at: number;
  lang: string;
  text: string;
}

/** a full box (one per kind) takes nothing more until the owner deletes some: a flood can't fill the store */
export const MESSAGES_MAX = 1000;
const KEEP_MS = 365 * 24 * 3600 * 1000;
const REF = /^[0-9a-z]+-[0-9a-f]{8}$/;

export interface MessageDeps extends Pick<Deps, 'kv' | 'now' | 'waitUntil'> {
  /** emails the owner about it (notify.ts messageNotifier); may throw */
  notify?: (kind: MessageKind, m: Message) => Promise<void>;
}

export async function handleMessage(req: Request, deps: MessageDeps): Promise<Response> {
  if (req.method !== 'POST') return json(405, { error: 'Method not allowed' }, { Allow: 'POST' });
  if (!allowedOrigin(req.headers.get('origin'), req.url)) return json(403, { error: 'Forbidden origin' });
  const body = await readBody(req, 8192);
  if (!body) return json(413, { error: 'too_large' });
  let r: { kind?: unknown; text?: unknown; lang?: unknown } | null = null;
  try {
    r = JSON.parse(Buffer.from(body).toString('utf8'));
  } catch {
    /* answered below */
  }
  if (!r || !isMessageKind(r.kind) || !isLang(r.lang)) return json(400, { error: 'invalid' });
  const words = text(r.text, MESSAGE_MAX_CHARS[r.kind], true);
  if (!words) return json(400, { error: 'invalid' });
  const box = `msg/${r.kind}/`;
  if ((await deps.kv.list(box, MESSAGES_MAX)).length >= MESSAGES_MAX) return json(503, { error: 'full' });
  const now = (deps.now ?? Date.now)();
  const ref = `${now.toString(36).padStart(9, '0')}-${randomBytes(4).toString('hex')}`;
  const kind = r.kind;
  const message: Message = { ref, at: now, lang: r.lang, text: words };
  await setJSON(deps.kv, `${box}${ref}`, message);
  await alertOwner(deps, deps.notify && (() => deps.notify!(kind, message)), `${kind} alert not sent (ref ${ref})`);
  return json(201, { ok: true });
}

/** All of one kind, newest first. */
export async function readMessages(kv: KV, kind: MessageKind): Promise<Message[]> {
  const keys = (await kv.list(`msg/${kind}/`, 1_000_000)).sort().reverse();
  const out: Message[] = [];
  for (let i = 0; i < keys.length; i += 25) out.push(...(await Promise.all(keys.slice(i, i + 25).map((k) => getJSON<Message>(kv, k)))).filter((m): m is Message => !!m));
  return out;
}

export async function deleteMessage(kv: KV, kind: unknown, ref: unknown): Promise<boolean> {
  if (!isMessageKind(kind) || typeof ref !== 'string' || !REF.test(ref)) return false;
  const key = `msg/${kind}/${ref}`;
  if (!(await kv.get(key))) return false;
  await kv.delete(key);
  return true;
}

/** Deletes the ones older than a year (daily, netlify/functions/share-cleanup.ts), as the Privacy page promises. */
export async function sweepMessages(kv: KV, now: number): Promise<number> {
  // (the time is in the key)
  const old = (await kv.list('msg/', 1_000_000)).filter((k) => now - parseInt(k.split('/')[2].split('-')[0], 36) > KEEP_MS);
  await Promise.all(old.map((k) => kv.delete(k)));
  return old.length;
}
