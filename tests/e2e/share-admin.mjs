/**
 * The share-link admin page (/admin, src/pages/Admin.tsx) in Playwright Chromium, on a production build
 * served with the exact netlify.toml headers and redirects (tests/e2e/isolation.server.py: CSP, X-Robots-Tag),
 * with /api/share-admin mocked in the browser (a small in-memory copy of netlify/share/core.ts handleAdmin).
 *
 *   npx vite build --outDir /tmp/p2v-admin-dist
 *   node tests/e2e/share-admin.mjs --dist /tmp/p2v-admin-dist [--port 5398] [--shots DIR]
 *
 * Desktop: the page is noindex; a wrong token says so; signing in (remembered on the tab: sessionStorage,
 * never localStorage or the address); #ref=… highlights that report; removing a link from a copyright
 * notice (confirm dialog, strike, note); Mark done; Look up a link and its sharer; Email alerts and a test
 * email; Sign out forgets the token. Phone (390×844): one column without sideways scrolling, big tap
 * targets, removing a spam link (reason "other"), the empty state. No console errors, no CSP violations.
 * Prints one PASS/FAIL line per check; exits 1 on a failure.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i < 0 ? def : args[i + 1];
};
const dist = opt('dist');
const port = Number(opt('port', '5398'));
const shots = opt('shots') ?? fs.mkdtempSync(path.join(os.tmpdir(), 'p2v-admin-'));
if (!dist || !fs.existsSync(path.join(dist, 'app.html'))) {
  console.error('usage: node tests/e2e/share-admin.mjs --dist BUILD_DIR [--port N] [--shots DIR]');
  process.exit(2);
}
fs.mkdirSync(shots, { recursive: true });
let chromium;
try {
  ({ chromium } = await import('playwright'));
} catch {
  console.error('Playwright is not installed. Run: npm i -D playwright && npx playwright install chromium');
  process.exit(2);
}

let failed = false;
const check = (ok, what, info) => {
  failed ||= !ok;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${what}${info !== undefined && !ok ? ' ' + JSON.stringify(info) : ''}`);
};

const TOKEN = 'test-admin-token-not-real-0123';
const HASH_A = 'a'.repeat(32);
const T = Date.parse('2026-12-07T12:00:00Z');

/** A fresh copy of the server's data: two open reports (a notice and a spam report), one done. */
function model() {
  const shares = {
    AbCd1234: { id: 'AbCd1234', created: T - 86400e3, ipHash: HASH_A, size: 4096, title: 'Paper Lanterns', artist: 'The Imaginary Band' },
    Spam0001: { id: 'Spam0001', created: T - 3600e3, ipHash: 'b'.repeat(32), size: 2048, title: 'Click here' },
    Other123: { id: 'Other123', created: T - 2 * 86400e3, ipHash: HASH_A, size: 1024, title: 'Morning Waltz' },
  };
  const reports = [
    {
      ref: '0mi4abcde-0a1b2c3d',
      kind: 'takedown',
      at: T,
      status: 'open',
      ids: ['AbCd1234'],
      links: ['https://piano2vision.com/s/AbCd1234'],
      name: 'Alex Example',
      email: 'alex@example.com',
      onBehalfOf: 'Example Music LLC',
      work: 'The song "Paper Lanterns", which I wrote.',
      goodFaith: true,
      accurate: true,
      signature: 'Alex Example',
    },
    { ref: '0mi4abcdd-11112222', kind: 'report', at: T - 60e3, status: 'open', ids: ['Spam0001'], reason: 'spam', details: 'Links to a scam site.', contact: 'pat@example.com' },
    { ref: '0mi4abccc-33334444', kind: 'report', at: T - 120e3, status: 'done', ids: ['Other123'], reason: 'offensive', note: 'fine' },
  ];
  return { shares, reports, strikes: {}, blocked: {}, calls: [] };
}

/** /api/share-admin, as netlify/share/core.ts answers it. */
function adminRoute(m) {
  return async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const json = (status, body) => route.fulfill({ status, contentType: 'application/json', headers: { 'cache-control': 'no-store' }, body: JSON.stringify(body) });
    if (req.headers()['authorization'] !== `Bearer ${TOKEN}`) return json(401, { error: 'Unauthorized' });
    if (req.method() === 'GET') {
      const view = url.searchParams.get('view');
      m.calls.push({ view, status: url.searchParams.get('status') });
      if (view === 'reports') {
        const st = url.searchParams.get('status');
        const reports = m.reports.filter((r) => !st || r.status === st).sort((a, b) => b.at - a.at);
        const links = {};
        for (const id of reports.flatMap((r) => r.ids)) {
          const s = m.shares[id];
          links[id] = s ? { title: s.title, ...(s.artist ? { artist: s.artist } : {}), ...(s.removed ? { removed: s.removed } : {}) } : { gone: true };
        }
        return json(200, { reports, links });
      }
      if (view === 'share') {
        const s = m.shares[url.searchParams.get('id')];
        if (!s) return json(404, { error: 'not_found' });
        return json(200, { share: s, strikes: (m.strikes[s.ipHash] ?? []).length, blocked: !!m.blocked[s.ipHash] });
      }
      if (view === 'sharer') {
        const h = url.searchParams.get('ipHash');
        return json(200, { ipHash: h, shares: Object.values(m.shares).filter((s) => s.ipHash === h), strikes: m.strikes[h] ?? [], blocked: !!m.blocked[h] });
      }
      if (view === 'blocked') return json(200, { blocked: Object.entries(m.blocked).map(([ipHash, b]) => ({ ipHash, ...b })) });
      if (view === 'counts')
        return json(200, { days: Array.from({ length: 90 }, (_, i) => ({ day: new Date(T - i * 86400e3).toISOString().slice(0, 10), counts: i === 0 ? { 'import/audio': 3, 'import/midi': 1, 'export/pdf': 2, 'by/import/country/KR': 3, 'by/import/country/US': 1, 'by/export/country/US': 2, 'by/import/device/phone': 3, 'by/import/device/computer': 1, 'by/export/device/computer': 2, 'by/import/part/guitar': 3, 'by/import/part/piano': 1, 'by/import/hour/03': 4, 'by/export/hour/15': 2, 'fail/memory': 2, 'fail/closed': 1, 'by/fail/device/phone': 3, 'by/fail/type/audio': 3, 'music/anime': 2, 'music/pop': 5 } : i === 5 ? { 'import/audio': 10 } : i === 20 ? { 'export/video': 7 } : {} })) });
      if (view === 'alerts') return json(200, { configured: true, missing: [], host: 'smtp.improvmx.com', port: 587, secure: false, to: 'o****@example.org', dailyLimit: 30, sentToday: 2 });
      return json(400, { error: 'Unknown view' });
    }
    const a = req.postDataJSON();
    m.calls.push(a);
    const s = m.shares[a.id];
    switch (a.action) {
      case 'remove':
        if (!s) return json(404, { error: 'not_found' });
        s.removed = { at: Date.now(), reason: a.reason === 'other' ? 'other' : 'copyright', ...(a.note ? { note: a.note } : {}) };
        if (s.removed.reason === 'copyright') (m.strikes[s.ipHash] ??= []).push(s.id);
        return json(200, { ok: true, id: s.id, ipHash: s.ipHash, strikes: (m.strikes[s.ipHash] ?? []).length, blocked: !!m.blocked[s.ipHash] });
      case 'restore':
        delete s.removed;
        m.strikes[s.ipHash] = (m.strikes[s.ipHash] ?? []).filter((x) => x !== s.id);
        return json(200, { ok: true, id: s.id });
      case 'resolve': {
        const r = m.reports.find((x) => x.ref === a.ref);
        if (!r) return json(404, { error: 'not_found' });
        r.status = a.status;
        if (a.note) r.note = a.note;
        return json(200, { ok: true, ref: r.ref, status: r.status });
      }
      case 'test-alert':
        return json(200, { ok: true, to: 'o****@example.org' });
      case 'block':
        m.blocked[a.ipHash] = { at: Date.now(), ...(a.note ? { note: a.note } : {}) };
        return json(200, { ok: true });
      case 'unblock':
        delete m.blocked[a.ipHash];
        return json(200, { ok: true });
    }
    return json(400, { error: 'Unknown action' });
  };
}

const server = spawn('python3', [path.join(root, 'tests/e2e/isolation.server.py'), dist, path.join(root, 'netlify.toml'), String(port)], { stdio: ['ignore', 'ignore', 'pipe'] });
let serverLog = '';
server.stderr.on('data', (d) => (serverLog += d));
const base = `http://127.0.0.1:${port}`;
await new Promise((r) => setTimeout(r, 800));
if (server.exitCode !== null) {
  console.error(`the test server did not start on port ${port}:\n${serverLog}`);
  process.exit(2);
}

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const problems = [];

async function newPage(contextOpts, m) {
  const ctx = await browser.newContext(contextOpts);
  await ctx.addInitScript(() => {
    window.__csp = [];
    document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
  });
  await ctx.route((u) => u.pathname === '/api/share-admin', adminRoute(m));
  const page = await ctx.newPage();
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('console', (msg) => {
    // the wrong-token sign-in is answered 401 on purpose: the browser logs that request
    if (msg.type() === 'error' && !/status of 401/.test(msg.text())) problems.push(`console: ${msg.text()}`);
  });
  return { ctx, page };
}

async function signIn(page, token, remember) {
  await page.getByLabel('Admin token').fill(token);
  if (remember) await page.getByLabel('Remember on this tab').check();
  await page.getByRole('button', { name: 'Sign in' }).click();
}

try {
  // ---------------- desktop ----------------
  {
    const m = model();
    const { ctx, page } = await newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 }, m);
    const res = await page.goto(`${base}/admin#ref=0mi4abcde-0a1b2c3d`);
    check(res.status() === 200, `/admin is served with status 200 (${res.status()})`);
    check(/noindex/.test(res.headers()['x-robots-tag'] ?? ''), 'X-Robots-Tag: noindex', res.headers()['x-robots-tag']);
    check(!res.headers()['cross-origin-embedder-policy'], 'no isolation headers on /admin');
    await page.getByTestId('admin-signin').waitFor({ timeout: 30000 });
    check((await page.title()) === 'Share link admin | Piano2Vision', 'page title', await page.title());
    check((await page.locator('meta[name="robots"]').getAttribute('content')) === 'noindex', 'robots meta noindex');
    const robots = await (await fetch(`${base}/robots.txt`)).text();
    check(/Disallow: \/admin/.test(robots), 'robots.txt disallows /admin');

    await signIn(page, 'wrong-token-0000000000', false);
    await page.getByText('That token didn’t work.').waitFor({ timeout: 10000 });
    check(true, 'a wrong token says "That token didn’t work."');

    await page.getByLabel('Admin token').fill('');
    await signIn(page, TOKEN, true);
    await page.getByTestId('report-card').first().waitFor({ timeout: 10000 });
    check((await page.getByTestId('report-card').count()) === 2, 'two open reports');
    check(!page.url().includes(TOKEN), 'the token is not in the address');
    const stored = await page.evaluate(() => ({ s: sessionStorage.getItem('piano2vision-admin-token'), l: JSON.stringify(localStorage) }));
    check(stored.s === TOKEN && !stored.l.includes(TOKEN), '"Remember on this tab" keeps it in sessionStorage only');
    const card = page.locator('#report-0mi4abcde-0a1b2c3d');
    check((await card.getAttribute('class')).includes('ring-2'), '#ref= highlights that report');
    check(await card.getByText('Copyright notice').isVisible(), 'the card says Copyright notice');
    check(await card.getByText('Example Music LLC').isVisible(), 'claimant details are shown');
    check(await card.getByRole('link', { name: 'Open link' }).isVisible(), 'Open link button');
    await page.screenshot({ path: path.join(shots, 'admin-desktop-reports.png') });

    await card.getByTestId('remove-AbCd1234').click();
    const dialog = page.getByRole('dialog', { name: 'Remove this link?' });
    await dialog.waitFor();
    check(await dialog.getByLabel(/Copyright notice/).isChecked(), 'a copyright notice removes as copyright (strike)');
    check((await dialog.getByTestId('confirm-note').inputValue()) === 'ref 0mi4abcde-0a1b2c3d', 'the note starts with the ref');
    await page.waitForTimeout(400); // the dialog's fade-in
    await page.screenshot({ path: path.join(shots, 'admin-desktop-remove-dialog.png') });
    await dialog.getByTestId('confirm-ok').click();
    await card.getByText('Removed (copyright)').waitFor({ timeout: 10000 });
    const removeCall = m.calls.find((c) => c.action === 'remove');
    check(removeCall?.id === 'AbCd1234' && removeCall.reason === 'copyright' && removeCall.note === 'ref 0mi4abcde-0a1b2c3d', 'remove is sent with reason and note', removeCall);
    await page.getByText(/Link removed\. The sharer has 1 strike\./).waitFor({ timeout: 5000 });
    check(true, 'removing says how many strikes');

    await card.getByRole('button', { name: 'Mark done' }).click();
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="report-card"]').length === 1, null, { timeout: 10000 });
    check(m.calls.some((c) => c.action === 'resolve' && c.ref === '0mi4abcde-0a1b2c3d' && c.status === 'done'), 'Mark done resolves the report');

    // filters
    await page.getByRole('radio', { name: 'All' }).click();
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="report-card"]').length === 3, null, { timeout: 10000 });
    check(true, 'the All filter shows every report');

    // look up a link and its sharer
    await page.getByRole('tab', { name: 'Look up a link' }).click();
    await page.getByLabel('Link id or share link').fill(`${base}/s/AbCd1234?utm=x`);
    await page.getByRole('button', { name: 'Look up', exact: true }).click();
    const result = page.getByTestId('lookup-result');
    await result.getByText('Morning Waltz').waitFor({ timeout: 10000 });
    check(await result.getByText('1 strike').isVisible(), 'look-up shows strikes, and the sharer’s other links');
    check(await result.getByRole('button', { name: 'Restore' }).isVisible(), 'a removed link can be restored');
    await result.getByRole('button', { name: 'Block sharer' }).click();
    await page.getByRole('dialog', { name: 'Block this sharer?' }).getByTestId('confirm-ok').click();
    await result.getByText('Sharer blocked').waitFor({ timeout: 10000 });
    check(m.calls.some((c) => c.action === 'block' && c.ipHash === HASH_A), 'Block sharer');
    await page.getByRole('tab', { name: 'Blocked' }).click();
    await page.getByText(HASH_A).waitFor({ timeout: 10000 });
    await page.getByRole('button', { name: 'Unblock' }).click();
    await page.getByRole('dialog', { name: 'Unblock this sharer?' }).getByTestId('confirm-ok').click();
    await page.getByText('Nobody is blocked.').waitFor({ timeout: 10000 });
    check(true, 'Blocked list and Unblock');

    // email alerts
    await page.getByRole('tab', { name: 'Usage' }).click();
    const totals = page.getByTestId('usage-totals');
    await totals.waitFor();
    const rowText = async (name) => (await totals.getByRole('row', { name }).first().innerText()).replace(/\s+/g, ' ');
    const importsRow = await rowText(/^Imports/);
    const exportsRow = await rowText(/^Exports/);
    check(importsRow === 'Imports 4 14 14' && exportsRow === 'Exports 2 2 9', 'Usage: imports and exports today, 7 and 30 days', { importsRow, exportsRow });
    check((await page.getByTestId('usage-days').locator('tbody tr').count()) === 30, 'Usage: one row per day');
    const country = async (n) => (await page.getByTestId('usage-countries').locator('tbody tr').nth(n).innerText()).replace(/\s+/g, ' ').trim();
    const byImports = [await country(0), await country(1)];
    await page.getByTestId('usage-countries').getByRole('button', { name: 'Exports' }).click();
    const byExports = [await country(0), await country(1)];
    check(byImports.join('|') === 'South Korea 3 0|United States 1 2' && byExports.join('|') === 'United States 1 2|South Korea 3 0', 'Usage: countries, by imports or by exports', { byImports, byExports });
    const tiles = async () => (await page.getByTestId('usage-tiles').innerText()).replace(/\s+/g, ' ');
    const week = await tiles();
    await page.getByRole('radio', { name: '30 days' }).click();
    const month = await tiles();
    check(week === 'Imports 14 Exports 2 Countries 2' && month === 'Imports 14 Exports 9 Countries 2', 'Usage: the time range changes the totals', { week, month });
    await page.getByTestId('usage-trend').getByRole('img').focus();
    await page.keyboard.press('ArrowLeft');
    check((await page.getByTestId('usage-trend').innerText()).startsWith('4 imports, 2 exports on '), 'Usage: a day’s numbers with the arrow keys');
    const bars = async (id) => (await page.getByTestId(id).innerText()).replace(/\s+/g, ' ');
    check((await bars('usage-music')) === 'Pop 5 Anime 2' && (await bars('usage-fails')) === 'Out of memory 2 Page closed or crashed 1' && (await bars('usage-fail-devices')) === 'Phone 3', 'Usage: the music people import, and failed imports with why', [await bars('usage-music'), await bars('usage-fails')]);
    // (3 failed, 4 worked on the days since failures are counted)
    check((await page.getByText(/3 failed next to 4 that worked: 43%/).count()) === 1, 'Usage: the share that failed');
    check((await page.getByTestId('usage-parts').locator('li').first().innerText()).replace(/\s+/g, ' ') === 'Guitar tab 3', 'Usage: what imports become');
    await page.screenshot({ path: path.join(shots, 'admin-desktop-usage.png') });

    await page.getByRole('tab', { name: 'Email alerts' }).click();
    await page.getByTestId('alert-status').getByText('o****@example.org').waitFor({ timeout: 10000 });
    await page.getByRole('button', { name: 'Send test email' }).click();
    await page.getByText('Sent to o****@example.org.').waitFor({ timeout: 10000 });
    check(m.calls.some((c) => c.action === 'test-alert'), 'Send test email');
    await page.screenshot({ path: path.join(shots, 'admin-desktop-alerts.png') });

    // sign out
    await page.getByRole('button', { name: 'Sign out' }).click();
    await page.getByTestId('admin-signin').waitFor();
    check((await page.evaluate(() => sessionStorage.getItem('piano2vision-admin-token'))) === null, 'Sign out forgets the token');
    await page.reload();
    await page.getByTestId('admin-signin').waitFor({ timeout: 30000 });
    check(true, 'after signing out a reload asks for the token again');
    const csp = await page.evaluate(() => window.__csp);
    check(csp.length === 0, 'desktop: no CSP violations', csp);
    await ctx.close();
  }

  // ---------------- phone ----------------
  {
    const m = model();
    const { ctx, page } = await newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true }, m);
    await page.goto(`${base}/admin`);
    await page.getByTestId('admin-signin').waitFor({ timeout: 30000 });
    const fontSize = await page.getByLabel('Admin token').evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    check(fontSize >= 16, `the token field is 16px or more, so iOS doesn't zoom (${fontSize}px)`);
    await signIn(page, TOKEN, false);
    await page.getByTestId('report-card').first().waitFor({ timeout: 10000 });
    check((await page.evaluate(() => sessionStorage.getItem('piano2vision-admin-token'))) === null, 'without "Remember" nothing is stored');
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    check(overflow <= 0, `no sideways scrolling on a phone (${overflow}px)`);
    const small = await page.evaluate(() =>
      [...document.querySelectorAll('[data-testid="report-card"] button, [data-testid="report-card"] a[href^="/s/"], [role="tab"]')]
        .map((b) => ({ t: b.textContent.trim(), h: b.getBoundingClientRect().height }))
        .filter((b) => b.h < 40),
    );
    check(small.length === 0, 'buttons are at least 40px tall', small);
    await page.screenshot({ path: path.join(shots, 'admin-phone-reports.png') });

    const spam = page.locator('#report-0mi4abcdd-11112222');
    await spam.getByTestId('remove-Spam0001').click();
    const dialog = page.getByRole('dialog', { name: 'Remove this link?' });
    await dialog.waitFor();
    check(await dialog.getByLabel(/Other \(spam, offensive\)/).isChecked(), 'a spam report removes with reason "other"');
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(shots, 'admin-phone-remove-dialog.png') });
    await dialog.getByTestId('confirm-ok').click();
    await spam.getByText('Removed (other)').waitFor({ timeout: 10000 });
    check(m.calls.some((c) => c.action === 'remove' && c.id === 'Spam0001' && c.reason === 'other'), 'remove is sent with reason "other" (no strike)');

    await spam.getByRole('button', { name: 'Mark done' }).click();
    await page.locator('#report-0mi4abcde-0a1b2c3d').getByRole('button', { name: 'Reject' }).click();
    await page.getByRole('dialog', { name: 'Reject this report?' }).getByTestId('confirm-note').fill('not the owner');
    await page.getByRole('dialog', { name: 'Reject this report?' }).getByTestId('confirm-ok').click();
    await page.getByTestId('reports-empty').waitFor({ timeout: 10000 });
    check((await page.getByTestId('reports-empty').textContent()) === 'No open reports. Nice.', 'empty state: "No open reports. Nice."');
    check(m.calls.some((c) => c.action === 'resolve' && c.status === 'rejected' && c.note === 'not the owner'), 'Reject with a note');
    await page.screenshot({ path: path.join(shots, 'admin-phone-empty.png') });
    const csp = await page.evaluate(() => window.__csp);
    check(csp.length === 0, 'phone: no CSP violations', csp);
    await ctx.close();
  }
  check(problems.length === 0, 'no console errors or page errors', problems);
  check(!serverLog.includes('DUPLICATE'), 'no duplicate headers from netlify.toml', serverLog);
} catch (e) {
  console.error(e);
  failed = true;
} finally {
  await browser.close();
  server.kill();
}
console.log(`screenshots: ${shots}`);
process.exit(failed ? 1 : 0);
