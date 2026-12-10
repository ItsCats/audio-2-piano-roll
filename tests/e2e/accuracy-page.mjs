/**
 * The Accuracy page (/accuracy) on a PRODUCTION build served with the exact netlify.toml headers
 * (tests/e2e/isolation.server.py), desktop 1280×800 and iPhone 14:
 *  - the band model, bars and guitar sections are there, with their tables;
 *  - the round-2 song sections say they were measured with the older Full song method;
 *  - the footer lists when each part was measured (oldest 2026-11-11), not one "Last updated" date;
 *  - no console errors, no CSP violations, no sideways scroll. Screenshots in --shots.
 *
 *   npx vite build --outDir /tmp/p2v-dist
 *   node tests/e2e/accuracy-page.mjs --dist /tmp/p2v-dist [--port 6052] [--shots DIR]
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
const port = Number(opt('port', '6052'));
const shots = opt('shots', fs.mkdtempSync(path.join(os.tmpdir(), 'p2v-accuracy-')));
if (!dist || !fs.existsSync(path.join(dist, 'index.html'))) {
  console.error('usage: node tests/e2e/accuracy-page.mjs --dist BUILD_DIR [--port N] [--shots DIR]');
  process.exit(2);
}
fs.mkdirSync(shots, { recursive: true });
const { chromium, devices } = await import('playwright');
const server = spawn('python3', [path.join(root, 'tests/e2e/isolation.server.py'), dist, path.join(root, 'netlify.toml'), String(port)], { stdio: ['ignore', 'ignore', 'pipe'] });
const base = `http://127.0.0.1:${port}`;
for (let i = 0; i < 100; i++) {
  try {
    await fetch(base + '/');
    break;
  } catch {
    await new Promise((r) => setTimeout(r, 100));
  }
}
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
let failed = false;
const check = (label, ok, detail = '') => {
  failed ||= !ok;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${detail ? ` ${detail}` : ''}`);
};

try {
  for (const [name, contextOpts] of [
    ['desktop', { viewport: { width: 1280, height: 800 } }],
    ['iPhone', { ...devices['iPhone 14'] }],
  ]) {
    const ctx = await browser.newContext(contextOpts);
    await ctx.addInitScript(() => {
      window.__csp = [];
      document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
    });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    await page.goto(`${base}/accuracy`);
    await page.getByRole('heading', { name: 'Full song with the band model (the default)' }).waitFor({ timeout: 20000 });
    for (const [id, heading, rows] of [
      ['band-model-section', 'Full song with the band model (the default)', 5],
      ['bars-section', 'Bars and time signatures', 5],
      ['guitar-section', 'Guitar tabs', 5],
    ]) {
      const s = page.getByTestId(id);
      const ok = (await s.getByRole('heading', { name: heading }).count()) === 1 && (await s.locator('tbody tr').count()) === rows;
      check(`${name}: "${heading}" with its table`, ok);
    }
    const band = await page.getByTestId('band-model-section').innerText();
    check(`${name}: band model tune 68% → 75%, singer 44% → 58%`, /68%\s+75%/.test(band) && /44%\s+58%/.test(band));
    const older = await page.getByText('Measured on 2026-11-11 with the older Full song method, before the band model.').count();
    check(`${name}: older-method sections say so`, older >= 3, `${older} notes`);
    const dates = page.getByTestId('test-dates');
    await dates.scrollIntoViewIfNeeded();
    const dt = await dates.innerText();
    check(`${name}: footer lists the test dates`, dt.includes('2026-11-11') && dt.includes('Band model: 2026-12-05') && dt.includes('Band cover model: 2026-12-10') && (await dates.locator('li').count()) === 9);
    check(`${name}: no single "Last updated" date`, (await page.getByText(/^Last updated/).count()) === 0);
    await page.getByTestId('band-model-section').scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(shots, `accuracy-band-${name.toLowerCase()}.png`) });
    await dates.scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(shots, `accuracy-dates-${name.toLowerCase()}.png`) });
    const side = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    check(`${name}: no sideways scroll`, side <= 0, side > 0 ? `${side}px` : '');
    const csp = await page.evaluate(() => window.__csp);
    check(`${name}: no CSP violations`, csp.length === 0, csp.join(' | '));
    check(`${name}: no console errors`, errors.length === 0, errors.slice(0, 3).join(' | '));
    await ctx.close();
  }
} catch (e) {
  failed = true;
  console.error('ERROR', e);
} finally {
  await browser.close();
  server.kill();
}
console.log(failed ? 'FAILED' : 'ALL PASSED', `screenshots: ${shots}`);
process.exit(failed ? 1 : 0);
