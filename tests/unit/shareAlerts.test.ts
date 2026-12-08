/** Email alerts for reports and copyright notices (netlify/share/notify.ts) and the admin's alert tools, with fake mail transports. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTransport } from 'nodemailer';
import { handleAdmin, handleReport, ipHashOf, sweepRates, type Deps, type ShareReport } from '../../netlify/share/core';
import { alertBody, alertConfig, alertKey, alertSubject, maskEmail, reportNotifier, sendAlert, sendErrorText, type AlertConfig, type AlertMail, type TransportFactory } from '../../netlify/share/notify';
import { memoryKV } from '../../netlify/share/store';

const SITE = 'https://example-site.netlify.app';
const ADMIN = 'admin-secret-0123456789';
const FAKE_PASS = 'fake-smtp-password-xyz';
const ID = 'AbCd1234';
const T0 = Date.parse('2026-12-07T12:00:00Z');

function fakeMail(fail?: () => Error) {
  const sent: AlertMail[] = [];
  const configs: AlertConfig[] = [];
  const transport: TransportFactory = (cfg) => async (mail) => {
    configs.push(cfg);
    if (fail) throw fail();
    sent.push(mail);
  };
  return { sent, configs, transport };
}

function setup(opts: { fail?: () => Error } = {}) {
  const kv = memoryKV();
  let now = T0;
  kv.data.set(`meta/${ID}`, JSON.stringify({ id: ID, created: T0 - 1000, ipHash: 'a'.repeat(32), size: 10, title: 'Paper Lanterns', deleteHash: 'd' }));
  kv.data.set(`data/${ID}`, '{}');
  const mail = fakeMail(opts.fail);
  const notify = reportNotifier({ kv, site: SITE, now: () => now, transport: mail.transport });
  const deps: Deps = { kv, ip: '203.0.113.7', now: () => now, notify, alertTransport: mail.transport };
  return { kv, deps, mail, setNow: (t: number) => (now = t) };
}

const report = (deps: Deps, body: unknown) =>
  handleReport(new Request(`${SITE}/api/share-report`, { method: 'POST', headers: { origin: SITE, 'content-type': 'application/json' }, body: JSON.stringify(body) }), deps);
const admin = (deps: Deps, init: { query?: string; body?: unknown; token?: string } = {}) =>
  handleAdmin(
    new Request(`${SITE}/api/share-admin${init.query ?? ''}`, {
      method: init.body ? 'POST' : 'GET',
      headers: { authorization: `Bearer ${init.token ?? ADMIN}`, 'content-type': 'application/json' },
      ...(init.body ? { body: JSON.stringify(init.body) } : {}),
    }),
    deps,
  );

const takedown = {
  type: 'takedown',
  name: 'Alex Example',
  email: 'alex@example.com',
  onBehalfOf: 'Example Music LLC',
  phone: '+1 555 0100',
  work: 'The song "Paper Lanterns", which I wrote.\nSecond line.',
  links: [`${SITE}/s/${ID}`],
  goodFaith: true,
  accurate: true,
  signature: 'Alex Example',
};

beforeEach(() => {
  vi.stubEnv('URL', SITE);
  vi.stubEnv('SHARE_IP_SALT', 'test-salt');
  vi.stubEnv('ADMIN_TOKEN', ADMIN);
  vi.stubEnv('REPORT_DAILY_LIMIT', '1000');
  vi.stubEnv('ALERT_SMTP_HOST', '');
  vi.stubEnv('ALERT_SMTP_PORT', '');
  vi.stubEnv('ALERT_SMTP_USER', 'alerts@example.com');
  vi.stubEnv('ALERT_SMTP_PASS', FAKE_PASS);
  vi.stubEnv('ALERT_EMAIL_TO', 'owner@example.org');
  vi.stubEnv('ALERT_EMAIL_FROM', '');
  vi.stubEnv('ALERT_DAILY_LIMIT', '');
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('the settings', () => {
  it('reads ImprovMX defaults; 465 means TLS from the start', () => {
    expect(alertConfig()).toEqual({ host: 'smtp.improvmx.com', port: 587, secure: false, user: 'alerts@example.com', pass: FAKE_PASS, to: 'owner@example.org', from: 'alerts@example.com' });
    vi.stubEnv('ALERT_SMTP_PORT', '465');
    vi.stubEnv('ALERT_EMAIL_FROM', 'noreply@example.com');
    expect(alertConfig()).toMatchObject({ port: 465, secure: true, from: 'noreply@example.com' });
  });

  it('is off when the username, password or inbox is missing', () => {
    for (const k of ['ALERT_SMTP_USER', 'ALERT_SMTP_PASS', 'ALERT_EMAIL_TO']) {
      vi.stubEnv(k, '');
      expect(alertConfig(), k).toBeNull();
      vi.stubEnv(k, k === 'ALERT_SMTP_PASS' ? FAKE_PASS : k === 'ALERT_SMTP_USER' ? 'alerts@example.com' : 'owner@example.org');
    }
  });

  it('masks addresses', () => {
    expect(maskEmail('sam@example.com')).toBe('s****@example.com');
    expect(maskEmail('')).toBe('');
  });
});

describe('an alert for each report', () => {
  it('emails a report with a fixed subject and the report in the body', async () => {
    const { deps, mail } = setup();
    const res = await report(deps, { type: 'report', id: `${SITE}/s/${ID}`, reason: 'spam', details: 'Looks like spam\nto me', contact: 'me@example.com' });
    expect(res.status).toBe(201);
    const { ref } = await res.json();
    expect(mail.sent).toHaveLength(1);
    const m = mail.sent[0];
    expect(m.to).toBe('owner@example.org');
    expect(m.from).toBe('alerts@example.com');
    expect(m.subject).toBe(`Piano2Vision: new report — spam (ref ${ref})`);
    expect(m.text).toContain('Kind: Report');
    expect(m.text).toContain('Reason: Spam or a misleading link');
    expect(m.text).toContain(`${ID}  ${SITE}/s/${ID}`);
    expect(m.text).toContain('Time: 2026-12-07 12:00 UTC');
    expect(m.text).toContain('Details: Looks like spam\n    to me');
    expect(m.text).toContain('Contact: me@example.com');
    expect(m.text).toContain(`${SITE}/admin#ref=${ref}`);
    expect(m.text).not.toContain('Check it and act quickly');
    // never the hashed IP or a secret
    expect(m.text).not.toContain(ipHashOf('203.0.113.7'));
    expect(m.text).not.toContain(ADMIN);
    expect(m.text).not.toContain(FAKE_PASS);
  });

  it('emails a copyright notice with the claimant and the reminder', async () => {
    const { deps, mail } = setup();
    const { ref } = await (await report(deps, takedown)).json();
    const m = mail.sent[0];
    expect(m.subject).toBe(`Piano2Vision: new copyright notice (ref ${ref})`);
    for (const s of ['Kind: Copyright notice', 'Name: Alex Example', 'Email: alex@example.com', 'On behalf of: Example Music LLC', 'Phone: +1 555 0100', 'Signature: Alex Example', 'Good-faith statement: yes', 'Accurate, under penalty of perjury: yes', 'Check it and act quickly; the Copyright page promises a prompt response.', `${SITE}/admin#ref=${ref}`])
      expect(m.text).toContain(s);
    expect(m.text).not.toContain(ipHashOf('203.0.113.7'));
  });

  it('puts nothing the reporter typed in the subject, and long text is cut', () => {
    const r: ShareReport = { ref: '00abc-0123abcd', kind: 'report', at: T0, ipHash: 'x', status: 'open', ids: [ID], reason: 'spam\r\nBcc: victim@example.com' as never, details: 'y'.repeat(5000) };
    expect(alertSubject(r)).toBe('Piano2Vision: new report — other (ref 00abc-0123abcd)');
    expect(alertSubject({ ...r, ref: 'x\r\nBcc: a@b.c' })).toBe('Piano2Vision: new report — other (ref unknown)');
    const body = alertBody(r, SITE);
    expect(body).toContain('… (cut, 5000 characters in all)');
    expect(body.length).toBeLessThan(2500);
  });

  it('the real message has only fixed text in its headers', async () => {
    const { deps } = setup();
    const raw: string[] = [];
    const stream: TransportFactory = () => async (m) => {
      const info = await createTransport({ streamTransport: true, buffer: true }).sendMail(m);
      raw.push(String(info.message));
    };
    deps.notify = reportNotifier({ kv: deps.kv, site: SITE, now: () => T0, transport: stream });
    await report(deps, { ...takedown, name: 'Evil\r\nBcc: victim@example.com', signature: 'Evil' });
    const headers = raw[0].split(/\r?\n\r?\n/)[0];
    expect(headers).not.toMatch(/bcc|victim|Evil/i);
    expect(headers).toMatch(/^To: owner@example\.org$/m);
  });

  it('is off without the settings: nothing is sent, the report is stored', async () => {
    vi.stubEnv('ALERT_SMTP_PASS', '');
    const { kv, deps, mail } = setup();
    const res = await report(deps, { type: 'report', id: ID, reason: 'offensive' });
    expect(res.status).toBe(201);
    expect(mail.sent).toHaveLength(0);
    expect(mail.configs).toHaveLength(0);
    expect([...kv.data.keys()].some((k) => k.startsWith('rate/alert/'))).toBe(false);
    expect(await sendAlert({ ref: 'a-00000000', kind: 'report', at: T0, ipHash: 'x', status: 'open', ids: [ID] }, process.env, { site: SITE, transport: mail.transport })).toBe(false);
  });

  it('a failed email doesn’t change the answer, and logs a short line without secrets', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { kv, deps } = setup({ fail: () => Object.assign(new Error(`Invalid login for alerts@example.com ${FAKE_PASS}`), { code: 'EAUTH' }) });
    const res = await report(deps, { type: 'report', id: ID, reason: 'spam' });
    expect(res.status).toBe(201);
    const { ref } = await res.json();
    expect(kv.data.has(`report/${ref}`)).toBe(true);
    expect(err).toHaveBeenCalledTimes(1);
    const line = String(err.mock.calls[0][0]);
    expect(line).toContain('username or password');
    expect(line).not.toContain(FAKE_PASS);
    // a notifier that throws at once is caught too
    const res2 = await report({ ...deps, notify: () => { throw new Error('boom'); } }, { type: 'report', id: ID, reason: 'spam' });
    expect(res2.status).toBe(201);
  });

  it('with waitUntil the answer doesn’t wait for the email', async () => {
    const { deps } = setup();
    let release!: () => void;
    const pending: Promise<unknown>[] = [];
    const slow = () => new Promise<void>((r) => (release = r));
    const res = await report({ ...deps, notify: slow, waitUntil: (p) => void pending.push(p) }, { type: 'report', id: ID, reason: 'spam' });
    expect(res.status).toBe(201);
    expect(pending).toHaveLength(1);
    release();
    await pending[0];
  });

  it('without waitUntil a hanging email holds the answer 8 s at most', async () => {
    vi.useFakeTimers();
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const { deps } = setup();
      const answer = report({ ...deps, notify: () => new Promise<void>(() => {}) }, { type: 'report', id: ID, reason: 'spam' });
      await vi.advanceTimersByTimeAsync(8100);
      expect((await answer).status).toBe(201);
      expect(String(err.mock.calls[0][0])).toContain('Couldn’t connect');
    } finally {
      vi.useRealTimers();
    }
  });

  it('sends at most ALERT_DAILY_LIMIT a day, then one "more reports" email, then none until tomorrow', async () => {
    vi.stubEnv('ALERT_DAILY_LIMIT', '3');
    const { kv, deps, mail, setNow } = setup();
    for (let i = 0; i < 6; i++) expect((await report(deps, { type: 'report', id: ID, reason: 'spam' })).status).toBe(201);
    expect(mail.sent.map((m) => m.subject.split(' (')[0])).toEqual([
      'Piano2Vision: new report — spam',
      'Piano2Vision: new report — spam',
      'Piano2Vision: new report — spam',
      'Piano2Vision: more reports today',
    ]);
    expect(mail.sent[3].text).toContain(`${SITE}/admin`);
    // all six reports are stored
    expect([...kv.data.keys()].filter((k) => k.startsWith('report/'))).toHaveLength(6);
    // the next day: alerts again, and yesterday's count is gone
    setNow(Date.parse('2026-12-08T00:05:00Z'));
    await report(deps, { type: 'report', id: ID, reason: 'offensive' });
    expect(mail.sent).toHaveLength(5);
    expect([...kv.data.keys()].filter((k) => k.startsWith('rate/alert/'))).toEqual([alertKey(Date.parse('2026-12-08T00:05:00Z'))]);
  });

  it('the daily cleanup sweeps earlier days’ alert counts', async () => {
    const { kv, deps } = setup();
    await report(deps, { type: 'report', id: ID, reason: 'spam' });
    expect(kv.data.has(alertKey(T0))).toBe(true);
    await sweepRates(kv, Date.parse('2026-12-08T03:00:00Z'));
    expect([...kv.data.keys()].some((k) => k.startsWith('rate/'))).toBe(false);
  });

  it('turns SMTP errors into short messages', () => {
    const cfg = { host: 'smtp.improvmx.com', port: 587 };
    expect(sendErrorText(Object.assign(new Error('x'), { code: 'ETIMEDOUT' }), cfg)).toBe('Couldn’t connect to smtp.improvmx.com:587.');
    expect(sendErrorText(new Error(`535 ${FAKE_PASS}`), cfg)).toBe('Sending failed.');
  });
});

describe('admin: email alerts', () => {
  it('the alerts view says whether alerts are set up, with no secrets', async () => {
    const { deps } = setup();
    const res = await admin(deps, { query: '?view=alerts' });
    expect(res.status).toBe(200);
    const j = await res.json();
    expect(j).toMatchObject({ configured: true, missing: [], host: 'smtp.improvmx.com', port: 587, secure: false, to: 'o****@example.org', dailyLimit: 30, sentToday: 0 });
    const text = JSON.stringify(j);
    expect(text).not.toContain(FAKE_PASS);
    expect(text).not.toContain('alerts@example.com');
    expect(text).not.toContain('owner@');
    vi.stubEnv('ALERT_SMTP_PASS', '');
    expect(await (await admin(deps, { query: '?view=alerts' })).json()).toMatchObject({ configured: false, missing: ['ALERT_SMTP_PASS'] });
    expect((await admin(deps, { query: '?view=alerts', token: 'wrong' })).status).toBe(401);
  });

  it('"test-alert" needs the token and sends a test email', async () => {
    const { deps, mail } = setup();
    expect((await admin(deps, { body: { action: 'test-alert' }, token: 'wrong-token-0123456789' })).status).toBe(401);
    expect(mail.sent).toHaveLength(0);
    const res = await admin(deps, { body: { action: 'test-alert' } });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, to: 'o****@example.org' });
    expect(mail.sent[0].subject).toBe('Piano2Vision: test email');
    expect(mail.sent[0].text).toContain(`${SITE}/admin`);
  });

  it('"test-alert" gives a short error without secrets, and says when alerts are off', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { deps } = setup({ fail: () => Object.assign(new Error(`bad ${FAKE_PASS}`), { code: 'EAUTH' }) });
    const res = await admin(deps, { body: { action: 'test-alert' } });
    expect(res.status).toBe(502);
    const j = await res.json();
    expect(j).toEqual({ ok: false, error: 'The SMTP server refused the username or password.' });
    vi.stubEnv('ALERT_EMAIL_TO', '');
    const off = await admin(deps, { body: { action: 'test-alert' } });
    expect(off.status).toBe(409);
    expect((await off.json()).error).toContain('ALERT_EMAIL_TO');
  });

  it('the reports view tells each reported link’s state', async () => {
    const { deps } = setup();
    await report(deps, { type: 'report', id: ID, reason: 'spam' });
    const j = await (await admin(deps, { query: '?view=reports' })).json();
    expect(j.links[ID]).toEqual({ title: 'Paper Lanterns' });
    await admin(deps, { body: { action: 'remove', id: ID, reason: 'other' } });
    const k = await (await admin(deps, { query: '?view=reports' })).json();
    expect(k.links[ID].removed.reason).toBe('other');
    await admin(deps, { body: { action: 'delete', id: ID } });
    expect((await (await admin(deps, { query: '?view=reports' })).json()).links[ID]).toEqual({ gone: true });
  });
});
