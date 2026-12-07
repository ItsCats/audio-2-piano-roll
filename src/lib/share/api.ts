/**
 * The app's side of share links: upload, read, delete, report (netlify/functions/share*.ts), and the
 * list of links made on this device with their delete tokens (localStorage 'pianovision-shares', a
 * new key; the app's other keys are unchanged).
 */
import { gzipSync, strToU8 } from 'fflate';
import { SHARE_MAX_GZIP_BYTES, isShareId, validateSharePayload, type SharePayload } from './format';

export const SHARES_KEY = 'pianovision-shares';

export interface MyShare {
  id: string;
  url: string;
  deleteToken: string;
  title: string;
  /** the library song it was made from */
  songId?: string;
  level?: string;
  created: number;
}

function storage(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function myShares(): MyShare[] {
  try {
    const raw = JSON.parse(storage()?.getItem(SHARES_KEY) ?? '[]');
    if (!Array.isArray(raw)) return [];
    return raw.filter((s): s is MyShare => !!s && isShareId(s.id) && typeof s.deleteToken === 'string' && typeof s.url === 'string').map((s) => ({ ...s, title: String(s.title ?? '') }));
  } catch {
    return [];
  }
}

function saveMyShares(list: MyShare[]): void {
  try {
    storage()?.setItem(SHARES_KEY, JSON.stringify(list));
  } catch {
    /* storage full or off: the link still works, it just can't be deleted from this device later */
  }
  for (const l of listeners) l();
}

export function rememberShare(s: MyShare): void {
  saveMyShares([s, ...myShares().filter((x) => x.id !== s.id)]);
}

export function forgetShare(id: string): void {
  saveMyShares(myShares().filter((x) => x.id !== id));
}

const listeners = new Set<() => void>();
/** Called when the list changes (in this tab). */
export function onMySharesChange(l: () => void): () => void {
  listeners.add(l);
  return () => void listeners.delete(l);
}

export class ShareError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function errorOf(res: Response, fallback: string): Promise<ShareError> {
  let message = fallback;
  try {
    const j = await res.json();
    if (typeof j?.message === 'string') message = j.message;
  } catch {
    /* not JSON (no function here: the dev server, or Netlify Functions off) */
  }
  return new ShareError(message, res.status);
}

/** The gzipped upload, or an error when it is too big. */
export function packShare(payload: SharePayload): Uint8Array {
  const gz = gzipSync(strToU8(JSON.stringify(payload)), { level: 9 });
  if (gz.byteLength > SHARE_MAX_GZIP_BYTES) throw new ShareError('This song is too long to share (too many notes).', 413);
  return gz;
}

export async function createShare(payload: SharePayload): Promise<{ id: string; url: string; deleteToken: string }> {
  const body = packShare(payload);
  let res: Response;
  try {
    res = await fetch('/api/share', { method: 'POST', headers: { 'Content-Type': 'application/gzip' }, body: body as BodyInit });
  } catch {
    throw new ShareError('Couldn’t reach the site. Check your connection and try again.', 0);
  }
  if (res.status === 404 || res.status === 405) throw new ShareError('Sharing isn’t available on this copy of the site.', res.status);
  if (!res.ok) throw await errorOf(res, 'Couldn’t make the link. Please try again.');
  const j = await res.json();
  if (!isShareId(j?.id) || typeof j.deleteToken !== 'string') throw new ShareError('Couldn’t make the link. Please try again.', 500);
  return { id: j.id, url: typeof j.url === 'string' ? j.url : `${location.origin}/s/${j.id}`, deleteToken: j.deleteToken };
}

export type ShareFetch =
  | { state: 'ok'; payload: SharePayload; created: number }
  | { state: 'removed'; reason: 'copyright' | 'other' }
  | { state: 'missing' }
  | { state: 'error'; message: string };

export async function fetchShare(id: string): Promise<ShareFetch> {
  if (!isShareId(id)) return { state: 'missing' };
  let res: Response;
  try {
    res = await fetch(`/api/share/${id}`, { headers: { Accept: 'application/json' } });
  } catch {
    return { state: 'error', message: 'Couldn’t load this link. Check your connection and try again.' };
  }
  let j: { error?: string; reason?: string; payload?: unknown; created?: number } | null = null;
  try {
    j = await res.json();
  } catch {
    /* not JSON */
  }
  if (res.status === 404) {
    if (j?.error === 'removed') return { state: 'removed', reason: j.reason === 'other' ? 'other' : 'copyright' };
    return { state: 'missing' };
  }
  if (!res.ok || !j) return { state: 'error', message: 'Couldn’t load this link. Please try again later.' };
  const check = validateSharePayload(j.payload);
  if (!check.ok) return { state: 'error', message: 'This link’s music couldn’t be read.' };
  return { state: 'ok', payload: check.payload, created: typeof j.created === 'number' ? j.created : 0 };
}

/** Deletes a link made on this device (and forgets it). A link that is already gone counts as deleted. */
export async function deleteShare(s: Pick<MyShare, 'id' | 'deleteToken'>): Promise<void> {
  let res: Response;
  try {
    res = await fetch(`/api/share/${s.id}`, { method: 'DELETE', headers: { 'X-Delete-Token': s.deleteToken } });
  } catch {
    throw new ShareError('Couldn’t reach the site. Check your connection and try again.', 0);
  }
  if (!res.ok && res.status !== 404) throw await errorOf(res, 'Couldn’t delete the link.');
  forgetShare(s.id);
}

export type ReportBody =
  | { type: 'report'; id: string; reason: 'copyright' | 'offensive' | 'spam' | 'other'; details?: string; contact?: string }
  | {
      type: 'takedown';
      name: string;
      email: string;
      onBehalfOf?: string;
      address?: string;
      phone?: string;
      work: string;
      links: string[];
      goodFaith: boolean;
      accurate: boolean;
      signature: string;
    };

/** Sends a report or a copyright notice; resolves to its reference. */
export async function sendReport(body: ReportBody): Promise<string> {
  let res: Response;
  try {
    res = await fetch('/api/share-report', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  } catch {
    throw new ShareError('Couldn’t reach the site. Check your connection and try again.', 0);
  }
  if (!res.ok) throw await errorOf(res, res.status === 404 || res.status === 405 ? 'Reports can’t be sent from this copy of the site. Please email us instead.' : 'Couldn’t send it. Please try again, or email us.');
  const j = await res.json().catch(() => null);
  return typeof j?.ref === 'string' ? j.ref : '';
}
