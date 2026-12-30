/**
 * Email alerts: one plain-text email to the site owner for each report or copyright notice
 * (netlify/share/core.ts handleReport), and for each review or manga recommendation (messages.ts), sent over SMTP with nodemailer (ImprovMX by default).
 *
 * Environment (Functions scope; the feature is off unless USER, PASS and TO are all set):
 *   ALERT_SMTP_HOST    SMTP server (default smtp.improvmx.com)
 *   ALERT_SMTP_PORT    587 (default, STARTTLS) or 465 (TLS from the start)
 *   ALERT_SMTP_USER    SMTP username: the full alias address, e.g. alerts@example.com
 *   ALERT_SMTP_PASS    SMTP password (made in the ImprovMX dashboard)
 *   ALERT_EMAIL_TO     where alerts go (the owner's inbox)
 *   ALERT_EMAIL_FROM   sender address (default ALERT_SMTP_USER)
 *   ALERT_DAILY_LIMIT  alert emails per UTC day for the whole site (default 30); past it, one last
 *                      "more reports today" email, then none until the next day. Reviews and manga
 *                      recommendations have their own count (MESSAGE_ALERTS_A_DAY): a flood of them
 *                      must not use up the alerts for copyright notices
 *
 * Headers carry only fixed text and server-made values (the report's ref, its validated reason), never
 * what a reporter typed. The body has the report as sent, but never the hashed IP or any secret.
 */
import type { KV } from './store';
import type { ShareReport } from './core';
import type { Message } from './messages';
import type { MessageKind } from '../../src/lib/messageKinds';
import { LANGUAGE_NAMES, translateUrl } from '../../src/lib/share/admin';

type Env = Record<string, string | undefined>;

export interface AlertConfig {
  host: string;
  port: number;
  /** TLS from the start (port 465); otherwise STARTTLS is required */
  secure: boolean;
  user: string;
  pass: string;
  to: string;
  from: string;
}

export interface AlertMail {
  from: string;
  to: string;
  subject: string;
  text: string;
}

/** Sends one email (nodemailer over SMTP; tests pass a fake). */
export type AlertTransport = (mail: AlertMail) => Promise<void>;
export type TransportFactory = (cfg: AlertConfig) => AlertTransport;

const EMAIL_RE = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[^\s@<>()[\]\\,;:"]{2,}$/;
const v = (env: Env, k: string): string => (env[k] ?? '').trim();

/** The SMTP settings, or null when alerts are off (USER, PASS or TO missing or not an address). */
export function alertConfig(env: Env = process.env): AlertConfig | null {
  const user = v(env, 'ALERT_SMTP_USER');
  const pass = v(env, 'ALERT_SMTP_PASS');
  const to = v(env, 'ALERT_EMAIL_TO');
  if (!user || !pass || !EMAIL_RE.test(to)) return null;
  const port = Number(v(env, 'ALERT_SMTP_PORT'));
  const p = Number.isInteger(port) && port > 0 && port < 65536 ? port : 587;
  const from = EMAIL_RE.test(v(env, 'ALERT_EMAIL_FROM')) ? v(env, 'ALERT_EMAIL_FROM') : user;
  if (!EMAIL_RE.test(from)) return null;
  return { host: v(env, 'ALERT_SMTP_HOST') || 'smtp.improvmx.com', port: p, secure: p === 465, user, pass, to, from };
}

export function alertDailyLimit(env: Env = process.env): number {
  const n = Number(v(env, 'ALERT_DAILY_LIMIT'));
  return Number.isInteger(n) && n > 0 ? n : 30;
}

/** s****@example.com */
export function maskEmail(s: string): string {
  const at = s.lastIndexOf('@');
  if (at < 1) return s ? '****' : '';
  return `${s[0]}****${s.slice(at)}`;
}

/** What the admin page shows about alerts: no password, no username, the inbox masked. */
export interface AlertStatus {
  configured: boolean;
  /** names of the variables still to set (never their values) */
  missing: string[];
  host: string;
  port: number;
  secure: boolean;
  to: string;
  dailyLimit: number;
  sentToday: number;
}

export async function alertStatus(kv: KV, now: number, env: Env = process.env): Promise<AlertStatus> {
  const cfg = alertConfig(env);
  const missing = ['ALERT_SMTP_USER', 'ALERT_SMTP_PASS', 'ALERT_EMAIL_TO'].filter((k) => !v(env, k));
  if (!cfg && !missing.length) missing.push(EMAIL_RE.test(v(env, 'ALERT_EMAIL_TO')) ? 'ALERT_EMAIL_FROM' : 'ALERT_EMAIL_TO');
  const port = cfg?.port ?? (Number(v(env, 'ALERT_SMTP_PORT')) || 587);
  return {
    configured: !!cfg,
    missing,
    host: cfg?.host ?? (v(env, 'ALERT_SMTP_HOST') || 'smtp.improvmx.com'),
    port,
    secure: port === 465,
    to: maskEmail(v(env, 'ALERT_EMAIL_TO')),
    dailyLimit: alertDailyLimit(env),
    sentToday: Math.min(Number((await kv.get(alertKey(now))) ?? 0), alertDailyLimit(env) + 1),
  };
}

/* ---------------- the email ---------------- */

const REASONS: Record<string, string> = { copyright: 'copyright', offensive: 'offensive', spam: 'spam', other: 'other' };
const REASON_TEXT: Record<string, string> = {
  copyright: 'Copyright',
  offensive: 'Offensive or harmful',
  spam: 'Spam or a misleading link',
  other: 'Something else',
};

/** Fixed text plus the server-made ref (and a validated reason): nothing a reporter typed. */
export function alertSubject(r: Pick<ShareReport, 'kind' | 'ref' | 'reason'>): string {
  const ref = /^[0-9a-z]+-[0-9a-f]{8}$/.test(r.ref) ? r.ref : 'unknown';
  if (r.kind === 'takedown') return `Piano2Vision: new copyright notice (ref ${ref})`;
  return `Piano2Vision: new report — ${REASONS[r.reason ?? ''] ?? 'other'} (ref ${ref})`;
}

const utc = (t: number): string => `${new Date(t).toISOString().slice(0, 16).replace('T', ' ')} UTC`;

/** One field as sent: control characters out, long text cut, extra lines indented. */
function field(s: string | undefined, max = 1500): string {
  const t = (s ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000B-\u001F\u007F-\u009F]/g, '').trim();
  const cut = t.length > max ? `${t.slice(0, max)}… (cut, ${t.length} characters in all)` : t;
  return cut.replace(/\n/g, '\n    ');
}

export function alertBody(r: ShareReport, site: string): string {
  const base = site.replace(/\/+$/, '');
  const out: string[] = [];
  const line = (label: string, value: string | undefined, max?: number) => {
    if (value) out.push(`${label}: ${field(value, max)}`);
  };
  if (r.kind === 'takedown') out.push('A new copyright notice (takedown request) was sent about a share link.', '');
  else out.push('A new report was sent about a share link.', '');
  out.push(`Kind: ${r.kind === 'takedown' ? 'Copyright notice' : 'Report'}`);
  if (r.kind === 'report') out.push(`Reason: ${REASON_TEXT[r.reason ?? ''] ?? 'Something else'}`);
  out.push(`Ref: ${r.ref}`, `Time: ${utc(r.at)}`, '');
  out.push(r.ids.length > 1 ? 'Links:' : 'Link:');
  for (const id of r.ids.slice(0, 20)) out.push(`  ${id}  ${base}/s/${id}`);
  out.push('');
  if (r.kind === 'report') {
    line('Details', r.details);
    line('Contact', r.contact, 200);
  } else {
    if (r.links?.length) {
      out.push('Links as sent:');
      for (const l of r.links.slice(0, 20)) out.push(`  ${field(l, 300)}`);
    }
    line('Name', r.name, 200);
    line('Email', r.email, 200);
    line('On behalf of', r.onBehalfOf, 200);
    line('Address', r.address, 400);
    line('Phone', r.phone, 60);
    line('Work', r.work);
    line('Signature', r.signature, 200);
    out.push(`Good-faith statement: ${r.goodFaith ? 'yes' : 'no'}`, `Accurate, under penalty of perjury: ${r.accurate ? 'yes' : 'no'}`);
    out.push('', 'Check it and act quickly; the Copyright page promises a prompt response.');
  }
  out.push('', `Review it: ${base}/admin#ref=${r.ref}`, '', '-- ', 'Sent by the Piano2Vision site. Reports and notices are kept for review in the admin page.');
  return out.join('\n');
}

const MESSAGE_NAME: Record<MessageKind, string> = { review: 'review', manga: 'manga recommendation' };

/** A review or a manga recommendation. The subject has only fixed words: the kind and the language are checked. */
function messageMail(cfg: AlertConfig, site: string, kind: MessageKind, m: Message): AlertMail {
  const language = LANGUAGE_NAMES[m.lang] ?? 'another language';
  return {
    from: cfg.from,
    to: cfg.to,
    subject: `Piano2Vision: new ${MESSAGE_NAME[kind]} (${language})`,
    text: [
      `Someone sent a ${MESSAGE_NAME[kind]} on the site (${language}, ${utc(m.at)}):`,
      '',
      `    ${field(m.text)}`,
      '',
      ...(m.lang === 'en' ? [] : [`Translate it: ${translateUrl(m)}`, '']),
      `See all of them: ${site.replace(/\/+$/, '')}/admin#tab=${kind}`,
      '',
      '-- ',
      'Sent by the Piano2Vision site. It is anonymous, so there is nobody to answer.',
    ].join('\n'),
  };
}

function moreMessagesMail(cfg: AlertConfig, site: string): AlertMail {
  return {
    from: cfg.from,
    to: cfg.to,
    subject: 'Piano2Vision: more reviews and recommendations today',
    text: [
      `More than ${MESSAGE_ALERTS_A_DAY} reviews and manga recommendations came in today (UTC).`,
      'No more emails about them will be sent until tomorrow. Reports and copyright notices still get theirs.',
      '',
      `Read them on the admin page: ${site.replace(/\/+$/, '')}/admin#tab=review`,
    ].join('\n'),
  };
}

function overLimitMail(cfg: AlertConfig, site: string, limit: number): AlertMail {
  return {
    from: cfg.from,
    to: cfg.to,
    subject: 'Piano2Vision: more reports today',
    text: [
      `More than ${limit} reports and copyright notices came in today (UTC).`,
      'No more alert emails will be sent until tomorrow, to keep your inbox usable.',
      '',
      `Check the admin page: ${site.replace(/\/+$/, '')}/admin`,
    ].join('\n'),
  };
}

/* ---------------- sending ---------------- */

/** nodemailer over SMTP (loaded on first use), with short timeouts: a function must not hang. */
export const smtpTransport: TransportFactory = (cfg) => async (mail) => {
  const { createTransport } = await import('nodemailer');
  const t = createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    requireTLS: !cfg.secure,
    auth: { user: cfg.user, pass: cfg.pass },
    connectionTimeout: 5000,
    greetingTimeout: 5000,
    socketTimeout: 7000,
    logger: false,
    debug: false,
  });
  try {
    await t.sendMail({ ...mail, from: { name: 'Piano2Vision alerts', address: mail.from } });
  } finally {
    t.close();
  }
};

export interface SendOptions {
  /** the site's address, for the links in the email */
  site: string;
  transport?: TransportFactory;
}

/** Emails one report or notice. Returns false (and sends nothing) when alerts are off. */
export async function sendAlert(report: ShareReport, env: Env = process.env, opts: SendOptions): Promise<boolean> {
  const cfg = alertConfig(env);
  if (!cfg) return false;
  await (opts.transport ?? smtpTransport)(cfg)({ from: cfg.from, to: cfg.to, subject: alertSubject(report), text: alertBody(report, opts.site) });
  return true;
}

/** The admin page's "Send test email". */
export async function sendTestAlert(env: Env = process.env, opts: SendOptions): Promise<boolean> {
  const cfg = alertConfig(env);
  if (!cfg) return false;
  await (opts.transport ?? smtpTransport)(cfg)({
    from: cfg.from,
    to: cfg.to,
    subject: 'Piano2Vision: test email',
    text: [
      'This is a test email from the Piano2Vision admin page.',
      'Email alerts work: you will get one like it for each new report, copyright notice, review and manga recommendation.',
      '',
      `Admin page: ${opts.site.replace(/\/+$/, '')}/admin`,
    ].join('\n'),
  });
  return true;
}

/** A short reason a send failed, with no server text, address or password in it. */
export function sendErrorText(e: unknown, cfg?: Pick<AlertConfig, 'host' | 'port'> | null): string {
  const code = typeof e === 'object' && e && 'code' in e ? String((e as { code: unknown }).code) : '';
  const where = cfg ? `${cfg.host}:${cfg.port}` : 'the SMTP server';
  switch (code) {
    case 'EAUTH':
      return 'The SMTP server refused the username or password.';
    case 'ETLS':
      return `Couldn’t start a secure connection with ${where}. Try port 587 or 465.`;
    case 'ECONNECTION':
    case 'ETIMEDOUT':
    case 'ESOCKET':
    case 'EDNS':
    case 'ECONNREFUSED':
      return `Couldn’t connect to ${where}.`;
    case 'EENVELOPE':
    case 'EMESSAGE':
      return 'The SMTP server refused the sender or recipient address.';
    default:
      return code ? `Sending failed (${code.replace(/[^A-Z0-9_]/gi, '').slice(0, 20)}).` : 'Sending failed.';
  }
}

/* ---------------- the daily limit (whole site) ---------------- */

/**
 * Today's alert count. Under rate/ like the per-IP counts, so share-cleanup's sweepRates deletes
 * earlier days' keys (and the first alert of a day deletes them too).
 */
export const alertKey = (now: number, what: 'site' | 'messages' = 'site'): string => `rate/alert/${what}/${new Date(now).toISOString().slice(0, 10)}`;

/** emails about reviews and manga recommendations per UTC day, next to (not out of) the ones for reports */
export const MESSAGE_ALERTS_A_DAY = 20;

/** Counts one alert for today: 'send' under the limit, 'last' for the first one over it, then 'skip'. */
export async function alertGate(kv: KV, now: number, limit: number, what: 'site' | 'messages' = 'site'): Promise<'send' | 'last' | 'skip'> {
  const key = alertKey(now, what);
  const n = Number((await kv.get(key)) ?? 0);
  if (n > limit) return 'skip';
  await kv.set(key, String(n + 1));
  if (n === 0) for (const k of await kv.list(`rate/alert/${what}/`)) if (k !== key) await kv.delete(k);
  return n < limit ? 'send' : 'last';
}

export interface NotifierOptions extends SendOptions {
  kv: KV;
  env?: Env;
  now?: () => number;
}

/**
 * The `notify` dependency of handleReport: does nothing when alerts are off; otherwise counts the
 * alert against the daily limit and emails the report (or, once, the "more reports today" email).
 * It throws when sending fails; handleReport catches and logs it.
 */
export function reportNotifier(o: NotifierOptions): (r: ShareReport) => Promise<void> {
  return async (r) => {
    const env = o.env ?? process.env;
    const cfg = alertConfig(env);
    if (!cfg) return;
    const limit = alertDailyLimit(env);
    const gate = await alertGate(o.kv, (o.now ?? Date.now)(), limit);
    if (gate === 'skip') return;
    if (gate === 'last') await (o.transport ?? smtpTransport)(cfg)(overLimitMail(cfg, o.site, limit));
    else await sendAlert(r, env, o);
  };
}

/** The same for the `notify` of handleMessage (messages.ts): one email for each review or manga recommendation. */
export function messageNotifier(o: NotifierOptions): (kind: MessageKind, m: Message) => Promise<void> {
  return async (kind, m) => {
    const cfg = alertConfig(o.env ?? process.env);
    if (!cfg) return;
    const gate = await alertGate(o.kv, (o.now ?? Date.now)(), MESSAGE_ALERTS_A_DAY, 'messages');
    if (gate !== 'skip') await (o.transport ?? smtpTransport)(cfg)(gate === 'last' ? moreMessagesMail(cfg, o.site) : messageMail(cfg, o.site, kind, m));
  };
}
