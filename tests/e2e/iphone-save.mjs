/**
 * Saving exports on an iPhone: every Export menu file goes to the Share sheet ("Save to Files"), not
 * a Safari download (those can hang at "885 KB of 885 KB"). Runs on a production build served with
 * the netlify.toml headers, in Chromium dressed as an iPhone, with navigator.share stubbed the way
 * Safari behaves: it refuses (NotAllowedError) when the page has no fresh tap.
 *
 *   npx vite build --outDir /tmp/p2v-dist
 *   node tests/e2e/iphone-save.mjs --dist /tmp/p2v-dist [--port 5394]
 *
 * Checks: the song imported from "%5BLive%5D%20Song.mid" is titled "[Live] Song"; MIDI, MusicXML
 * and project file open the Share sheet straight from the tap, with clean names and the file's bytes;
 * the WAV (rendered first, so the tap has expired) offers a Save button that opens it. Exits 1 on a failure.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const args = process.argv.slice(2);
const opt = (n, d) => (args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1] : d);
const dist = opt('dist');
const port = Number(opt('port', '5394'));
if (!dist) {
  console.error('usage: node tests/e2e/iphone-save.mjs --dist DIR [--port 5394]');
  process.exit(2);
}
let failures = 0;
const check = (name, ok, info = '') => {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${info ? '  ' + info : ''}`);
};

// a short MIDI file: a C major arpeggio
const TPB = 480;
const trk = [0, 0xff, 0x51, 3, 0x07, 0xa1, 0x20];
for (let i = 0; i < 16; i++) trk.push(...(i ? [0x83, 0x60] : [0]), 0x90, 60 + [0, 4, 7, 12][i % 4], 90, 0x83, 0x60, 0x80, 60 + [0, 4, 7, 12][i % 4], 0);
trk.push(0, 0xff, 0x2f, 0);
const th = Buffer.from([0x4d, 0x54, 0x72, 0x6b, 0, 0, 0, 0]);
th.writeUInt32BE(trk.length, 4);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'p2v-iphone-save-'));
const midi = path.join(tmp, '%5BLive%5D%20Song.mid');
fs.writeFileSync(midi, Buffer.concat([Buffer.from([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, TPB >> 8, TPB & 0xff]), th, Buffer.from(trk)]));

const server = spawn('python3', [path.join(root, 'tests/e2e/isolation.server.py'), dist, path.join(root, 'netlify.toml'), String(port)], { stdio: ['ignore', 'ignore', 'pipe'] });
const base = `http://127.0.0.1:${port}`;
for (let i = 0; i < 60; i++) {
  try {
    await fetch(base);
    break;
  } catch {
    await new Promise((r) => setTimeout(r, 150));
  }
}
const { chromium, devices } = await import('playwright');
const browser = await chromium.launch();
const context = await browser.newContext({ ...devices['iPhone 13'] });
await context.addInitScript(() => {
  window.__shares = [];
  window.__downloads = 0;
  navigator.canShare = (d) => !!d?.files?.length;
  navigator.share = (d) => {
    // a long render (a whole song's WAV) outlasts Safari's tap: the first share after it is refused
    if (window.__tapExpires) {
      window.__tapExpires = false;
      return Promise.reject(new DOMException('needs a tap', 'NotAllowedError'));
    }
    if (!navigator.userActivation.isActive) return Promise.reject(new DOMException('needs a tap', 'NotAllowedError'));
    const f = d.files[0];
    return f.arrayBuffer().then((b) => {
      window.__shares.push({ name: f.name, type: f.type, size: b.byteLength, head: new TextDecoder().decode(b.slice(0, 40)) });
    });
  };
  const click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    if (this.download) window.__downloads++;
    else click.call(this);
  };
});
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const shares = () => page.evaluate(() => window.__shares);
const exportItem = async (label) => {
  await page.getByRole('button', { name: 'Export' }).click();
  await page.getByRole('menuitem', { name: label }).click();
};
try {
  await page.goto(base + '/import?tab=audio');
  await page.locator('input[type=file]:not([data-testid])').first().setInputFiles(midi);
  await page.waitForURL(/\/studio\/[^/]+$/, { timeout: 120000 });
  await page.locator('canvas').first().waitFor();
  await page.waitForTimeout(800);
  const studioUrl = page.url();
  await page.goto(base + '/library');
  await page.waitForTimeout(1500);
  const title = await page.evaluate(() => document.body.innerText);
  check('title decoded from the file name (Library)', title.includes('[Live] Song') && !title.includes('%5B'));
  await page.goto(studioUrl);
  await page.locator('canvas').first().waitFor();
  await page.waitForTimeout(800);
  for (const close of ['Got it', 'OK']) await page.getByRole('button', { name: close }).first().click({ timeout: 500 }).catch(() => {});

  await exportItem(/^MIDI file/);
  await page.waitForFunction(() => window.__shares.length >= 1, null, { timeout: 10000 }).catch(() => {});
  let s = await shares();
  check('MIDI opens the Share sheet from the tap', s[0]?.name === '[Live] Song (hard).mid' && s[0].head.startsWith('MThd') && s[0].type === 'audio/midi', JSON.stringify(s[0]));
  for (const close of ['Got it', 'OK']) await page.getByRole('button', { name: close }).first().click({ timeout: 500 }).catch(() => {});

  await exportItem(/^MusicXML/);
  await page.waitForFunction(() => window.__shares.length >= 2, null, { timeout: 10000 }).catch(() => {});
  s = await shares();
  check('MusicXML opens the Share sheet', s[1]?.name === '[Live] Song (hard).musicxml' && s[1].head.startsWith('<?xml'), JSON.stringify(s[1]));

  await exportItem(/^Project file/);
  await page.waitForFunction(() => window.__shares.length >= 3, null, { timeout: 10000 }).catch(() => {});
  s = await shares();
  check('project file opens the Share sheet', s[2]?.name === '[Live] Song.piano2vision.json' && s[2].head.includes('pianovision-project'), JSON.stringify(s[2]));

  // the WAV renders first: the tap has expired by then, so a toast offers Save
  await page.evaluate(() => (window.__tapExpires = true));
  await exportItem(/^Audio WAV/);
  const save = page.getByRole('button', { name: 'Save', exact: true });
  await save.waitFor({ timeout: 120000 }).catch(() => {});
  check('WAV: a Save button when the tap has expired', (await save.count()) === 1);
  if (await save.count()) await save.click();
  await page.waitForFunction(() => window.__shares.length >= 4, null, { timeout: 10000 }).catch(() => {});
  s = await shares();
  check('WAV: Save opens the Share sheet', s[3]?.name === '[Live] Song (hard).wav' && s[3].head.startsWith('RIFF') && s[3].size > 100000, JSON.stringify(s[3]));
  check('no Safari downloads used', (await page.evaluate(() => window.__downloads)) === 0);
  check('no page errors', errors.length === 0, errors.join(' | '));
} catch (e) {
  check('run', false, String(e));
} finally {
  await browser.close();
  server.kill();
  fs.rmSync(tmp, { recursive: true, force: true });
}
process.exit(failures ? 1 : 0);
