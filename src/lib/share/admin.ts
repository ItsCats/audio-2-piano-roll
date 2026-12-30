/**
 * The admin page's side of /api/share-admin (netlify/share/core.ts handleAdmin): every call carries
 * the owner's ADMIN_TOKEN as a Bearer token. The token is kept in memory, and in sessionStorage only
 * when "Remember on this tab" is on (a new key; never localStorage, never the URL).
 */

import { isMessageKind, type MessageKind } from '../messageKinds';
import type { CountEvent } from '../useKinds';

export const ADMIN_TOKEN_KEY = 'piano2vision-admin-token';

export type ReportReason = 'copyright' | 'offensive' | 'spam' | 'other';
export type ReportStatus = 'open' | 'done' | 'rejected';

export interface AdminReport {
  ref: string;
  kind: 'report' | 'takedown';
  at: number;
  status: ReportStatus;
  ids: string[];
  reason?: ReportReason;
  details?: string;
  contact?: string;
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
  note?: string;
}

export interface Removed {
  at: number;
  reason: 'copyright' | 'other';
  note?: string;
}

export type LinkState = { title: string; artist?: string; removed?: Removed } | { gone: true };

export interface AdminShare {
  id: string;
  created: number;
  ipHash: string;
  size: number;
  title: string;
  artist?: string;
  removed?: Removed;
}

export interface AlertStatus {
  configured: boolean;
  missing: string[];
  host: string;
  port: number;
  secure: boolean;
  to: string;
  dailyLimit: number;
  sentToday: number;
}

/** One day (UTC) of the anonymous counts: { "import/midi": 3, "by/import/country/KR": 2, … } (netlify/share/counts.ts). */
export interface DayUse {
  day: string;
  counts: Record<string, number>;
}

/** A review or a manga recommendation (netlify/share/messages.ts). */
export interface Message {
  ref: string;
  at: number;
  lang: string;
  text: string;
}

/** All imports (or exports), or one type of them, over some days. */
export const totalOf = (days: DayUse[], event: CountEvent, kind?: string): number =>
  days.reduce((sum, d) => sum + Object.entries(d.counts).reduce((s, [k, n]) => (kind ? k === `${event}/${kind}` : k.startsWith(`${event}/`)) ? s + n : s, 0), 0);

export class AdminError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export function savedToken(): string {
  try {
    return sessionStorage.getItem(ADMIN_TOKEN_KEY) ?? '';
  } catch {
    return '';
  }
}

export function saveToken(token: string | null): void {
  try {
    if (token) sessionStorage.setItem(ADMIN_TOKEN_KEY, token);
    else sessionStorage.removeItem(ADMIN_TOKEN_KEY);
  } catch {
    /* storage off: the token stays in memory only */
  }
}

async function call<T>(token: string, init: { query?: string; body?: Record<string, unknown> }): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/share-admin${init.query ?? ''}`, {
      method: init.body ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
      ...(init.body ? { body: JSON.stringify(init.body) } : {}),
      cache: 'no-store',
      credentials: 'omit',
    });
  } catch {
    throw new AdminError('Couldn’t reach the site. Check your connection.', 0);
  }
  let j: Record<string, unknown> | null = null;
  try {
    j = (await res.json()) as Record<string, unknown>;
  } catch {
    /* not JSON: no function here */
  }
  if (res.status === 401) throw new AdminError('That token didn’t work.', 401);
  if (res.status === 404 && typeof j?.error === 'string' && j.error.includes('ADMIN_TOKEN')) throw new AdminError('Admin isn’t set up on this site (ADMIN_TOKEN).', 404);
  if (!res.ok || !j) {
    const msg = typeof j?.error === 'string' ? j.error : '';
    throw new AdminError(msg === 'not_found' ? 'Not found. It may have been deleted.' : msg || `Something went wrong (${res.status}).`, res.status);
  }
  return j as T;
}

export const adminApi = (token: string) => ({
  reports: (status: ReportStatus | 'all') =>
    call<{ reports: AdminReport[]; links?: Record<string, LinkState> }>(token, { query: `?view=reports${status === 'all' ? '' : `&status=${status}`}` }),
  share: (id: string) => call<{ share: AdminShare; strikes: number; blocked: boolean }>(token, { query: `?view=share&id=${encodeURIComponent(id)}` }),
  sharer: (ipHash: string) => call<{ ipHash: string; shares: AdminShare[]; strikes: string[]; blocked: boolean }>(token, { query: `?view=sharer&ipHash=${encodeURIComponent(ipHash)}` }),
  blocked: () => call<{ blocked: { ipHash: string; at: number; note?: string }[] }>(token, { query: '?view=blocked' }),
  counts: (days: number) => call<{ days: DayUse[] }>(token, { query: `?view=counts&days=${days}` }),
  messages: (kind: MessageKind) => call<{ messages: Message[] }>(token, { query: `?view=messages&kind=${kind}` }),
  alerts: () => call<AlertStatus>(token, { query: '?view=alerts' }),
  remove: (id: string, reason: 'copyright' | 'other', note?: string) => call<{ ok: true; strikes: number; blocked: boolean }>(token, { body: { action: 'remove', id, reason, note } }),
  restore: (id: string) => call<{ ok: true }>(token, { body: { action: 'restore', id } }),
  deleteShare: (id: string) => call<{ ok: true }>(token, { body: { action: 'delete', id } }),
  block: (ipHash: string, note?: string) => call<{ ok: true }>(token, { body: { action: 'block', ipHash, note } }),
  unblock: (ipHash: string) => call<{ ok: true }>(token, { body: { action: 'unblock', ipHash } }),
  resolve: (ref: string, status: ReportStatus, note?: string) => call<{ ok: true; status: ReportStatus }>(token, { body: { action: 'resolve', ref, status, note } }),
  deleteReport: (ref: string) => call<{ ok: true }>(token, { body: { action: 'delete-report', ref } }),
  deleteMessage: (kind: MessageKind, ref: string) => call<{ ok: true }>(token, { body: { action: 'delete-message', kind, ref } }),
  testAlert: () => call<{ ok: true; to: string }>(token, { body: { action: 'test-alert' } }),
});

export type AdminApi = ReturnType<typeof adminApi>;

/** English names, for the owner (admin page, alert emails). */
export const LANGUAGE_NAMES: Record<string, string> = { en: 'English', ja: 'Japanese', es: 'Spanish', de: 'German', fr: 'French', pt: 'Portuguese', ko: 'Korean' };

/** The owner reads English: a message opened in Google Translate. */
export const translateUrl = (m: { lang: string; text: string }): string => `https://translate.google.com/?sl=${encodeURIComponent(m.lang)}&tl=en&op=translate&text=${encodeURIComponent(m.text)}`;

/** The share id in a pasted link (…/s/AbCd1234) or on its own. */
export function shareIdFrom(s: string): string | null {
  const m = /(?:^|\/s\/)([0-9A-Za-z]{8})(?=$|[/?#\s])/.exec(s.trim());
  return m ? m[1] : null;
}

/** The tab an alert email about a review or a manga recommendation links to (#tab=…). */
export function tabFromHash(hash: string): MessageKind | null {
  const m = /(?:^#|&)tab=(\w+)(?:&|$)/.exec(hash);
  return m && isMessageKind(m[1]) ? m[1] : null;
}

/** The report ref in the page's hash (#ref=…). */
export function refFromHash(hash: string): string | null {
  const m = /(?:^#|&)ref=([0-9a-z]+-[0-9a-f]{8})(?:&|$)/.exec(hash);
  return m ? m[1] : null;
}
