/**
 * Note names by language in Playwright Chromium, dev server:
 *
 *   node tests/e2e/note-names.mjs [--port 5389] [--shots DIR]
 *
 * A Japanese visitor gets ドレミ on the notes and keys (new, and with settings saved before the change), an English one
 * letters; letters picked in the Labels panel stay letters in Japanese, also after a reload.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServer } from 'vite';

const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i < 0 ? def : args[i + 1];
};
const port = Number(opt('port', '5389'));
const shots = opt('shots', fs.mkdtempSync(path.join(os.tmpdir(), 'p2v-notenames-')));
fs.mkdirSync(shots, { recursive: true });
const { chromium, devices } = await import('playwright');
let failed = 0;
const ok = (cond, msg, detail) => {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${msg}${detail !== undefined ? ` ${JSON.stringify(detail)}` : ''}`);
  if (!cond) failed++;
};
const server = await createServer({ server: { port, strictPort: true, hmr: false }, logLevel: 'error' });
await server.listen();
const base = `http://localhost:${port}`;
const browser = await chromium.launch();
const errors = [];
const { defaultBrowserType: _d, ...phone } = devices['iPhone 14 Pro'];

/** opens the demo; `seen()`: the texts drawn on the canvases since the last call */
async function open(ctx, lang, saved) {
  const c = await browser.newContext(ctx);
  await c.addInitScript((s) => {
    if (s && !localStorage.getItem('pianovision-settings')) localStorage.setItem('pianovision-settings', s);
    window.__drawn = new Set();
    const p = CanvasRenderingContext2D.prototype;
    const fill = p.fillText;
    p.fillText = function (t, ...a) {
      window.__drawn.add(String(t));
      return fill.call(this, t, ...a);
    };
  }, saved ?? null);
  const page = await c.newPage();
  page.setDefaultTimeout(15000);
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/api/**', (r) => r.fulfill({ status: 204 }));
  await page.goto(`${base}${lang === 'en' ? '' : `/${lang}`}/studio`);
  await page.getByRole('button', { name: /Demo|デモ/ }).first().click();
  await page.waitForURL(/\/studio\/[^/]+$/);
  await page.waitForFunction(() => window.__studio?.getState().song && window.__pv);
  const seen = async () => {
    await page.evaluate(() => window.__drawn.clear());
    await page.evaluate(() => window.__pv.getPlayer().seek(20 + Math.random()));
    await page.waitForTimeout(500);
    return page.evaluate(() => [...window.__drawn]);
  };
  return { c, page, seen };
}
const KANA = ['ド', 'レ', 'ミ', 'ファ', 'ソ', 'ラ', 'シ', '♯', '♭', 'フ', 'ァ'];
const isKana = (t) => KANA.some((k) => t.startsWith(k));
const isLetter = (t) => /^[A-G][♯♭]?$/.test(t);
const isKey = (t) => /^C\d$/.test(t);
const wide = { viewport: { width: 1400, height: 800 }, deviceScaleFactor: 2 };

try {
  {
    const { c, page, seen } = await open(wide, 'ja');
    let t = await seen();
    ok(t.some(isKana) && !t.some(isLetter), 'Japanese: ドレミ on the notes', t.slice(0, 12));
    ok(!t.some(isKey), 'Japanese: ド on the C keys, not C4');
    await page.screenshot({ path: path.join(shots, 'ja.png') });
    // letters picked by hand stay
    await page.evaluate(() => JSON.parse(localStorage.getItem('pianovision-settings')));
    await page.getByRole('tab').nth(1).click();
    const style = page.locator('select').filter({ has: page.locator('option[value="solfege"]') }).first();
    ok((await style.inputValue()) === 'solfege', 'the Labels panel shows ドレミ as the style');
    await page.screenshot({ path: path.join(shots, 'ja-labels.png') });
    await style.selectOption('letter');
    t = await seen();
    ok(t.some(isLetter) && !t.some(isKana), 'Japanese: letters picked by hand show at once');
    await page.reload();
    await page.waitForFunction(() => window.__studio?.getState().song && window.__pv);
    t = await seen();
    ok(t.some(isLetter) && !t.some(isKana), 'and stay after a reload');
    await c.close();
  }
  for (const [style, kana] of [['letter', true], ['letter-octave', false], ['none', false]]) {
    const saved = JSON.stringify({ state: { defaultDifficulty: 'hard', visual: { labels: { style } } }, version: 7 });
    const { c, seen } = await open(wide, 'ja', saved);
    const t = await seen();
    ok(t.some((x) => isKana(x) && x !== '♯') === kana, `Japanese, settings saved before the change with "${style}": ${kana ? 'ドレミ now' : 'kept as picked'}`);
    await c.close();
  }
  {
    const { c, page, seen } = await open({ ...phone }, 'ja');
    ok((await seen()).every((t) => !isLetter(t)), 'Japanese on a phone: no letters');
    await page.screenshot({ path: path.join(shots, 'ja-phone.png') });
    await c.close();
  }
  {
    const { c, page, seen } = await open(wide, 'en');
    const t = await seen();
    ok(t.some(isLetter) && t.some(isKey) && !t.some(isKana), 'English: letters and C4, as before');
    await page.screenshot({ path: path.join(shots, 'en.png') });
    await c.close();
  }
  ok(errors.length === 0, 'no page errors', errors);
} catch (e) {
  ok(false, `stopped: ${e.message.slice(0, 400)}`);
} finally {
  await browser.close();
  await server.close();
}
console.log(`${failed ? `${failed} failed` : 'all passed'}; screenshots in ${shots}`);
process.exit(failed ? 1 : 0);
