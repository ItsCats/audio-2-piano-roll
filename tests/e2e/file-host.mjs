/**
 * The big files from a second host (src/lib/bigFiles.ts), in Chromium with netlify.toml's real headers
 * (isolation.server.py): import a short recording and play it, with the file host working, turned off,
 * cutting every file off half-way, and sending damaged files. The song must come out every time.
 *
 *   node scripts/files-site.mjs
 *   VITE_FILES_URL=http://localhost:5297 npx vite build --outDir /tmp/p2v-files-dist
 *   node tests/e2e/file-host.mjs --dist /tmp/p2v-files-dist
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const i = process.argv.indexOf('--dist');
const dist = i > 0 ? process.argv[i + 1] : '';
const files = path.join(root, 'files-dist');
if (!dist || !fs.existsSync(path.join(files, 'samples'))) {
  console.error('usage: see the top of this file');
  process.exit(2);
}
const { chromium } = await import('playwright');
const PORT = 5298;
const COPY = 5297; // as in VITE_FILES_URL above

/** 6 s of plucked tones: enough for the piano model to find notes */
function wav() {
  const sr = 22050;
  const n = sr * 6;
  const b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0);
  b.writeUInt32LE(36 + n * 2, 4);
  b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(sr, 24);
  b.writeUInt32LE(sr * 2, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36);
  b.writeUInt32LE(n * 2, 40);
  const tune = [60, 64, 67, 72, 67, 64, 60, 65, 69, 72, 69, 65];
  for (let s = 0; s < n; s++) {
    const k = Math.floor(s / (sr / 2));
    const t = (s % (sr / 2)) / sr;
    const f = 440 * 2 ** ((tune[k] - 69) / 12);
    let v = 0;
    for (let h = 1; h <= 6; h++) v += Math.sin(2 * Math.PI * f * h * t) / h ** 1.5;
    b.writeInt16LE(Math.round(9000 * v * Math.exp(-4 * t) * Math.min(1, t * 400)), 44 + s * 2);
  }
  return b;
}

let mode = 'works';
let served = 0;
const copy = http.createServer((req, res) => {
  const f = path.join(files, decodeURIComponent(new URL(req.url, 'http://x').pathname));
  if (!f.startsWith(files + path.sep) || !fs.existsSync(f) || !fs.statSync(f).isFile()) return res.writeHead(404, { 'access-control-allow-origin': '*' }).end();
  served++;
  const data = Buffer.from(fs.readFileSync(f));
  if (mode === 'damaged') for (let k = 100; k < data.length; k += 997) data[k] ^= 0x55;
  res.writeHead(200, { 'access-control-allow-origin': '*', 'content-type': 'application/octet-stream', 'content-length': data.length });
  if (mode !== 'cut off') return res.end(data);
  res.write(data.subarray(0, data.length >> 1), () => setTimeout(() => res.destroy(), 30));
});
const site = spawn('python3', [path.join(root, 'tests/e2e/isolation.server.py'), dist, path.join(root, 'netlify.toml'), String(PORT)], { stdio: 'ignore' });
let failed = false;
const check = (ok, what, info) => {
  failed ||= !ok;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${what}${ok || info === undefined ? '' : ` ${JSON.stringify(info)}`}`);
};
await new Promise((r) => copy.listen(COPY, r));
await new Promise((r) => setTimeout(r, 800));
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const recording = { name: 'tones.wav', mimeType: 'audio/wav', buffer: wav() };
try {
  let reference = 0;
  for (mode of ['works', 'cut off', 'damaged', 'turned off']) {
    if (mode === 'turned off') {
      copy.closeAllConnections();
      await new Promise((r) => copy.close(r));
    }
    served = 0;
    const own = new Set();
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    ctx.on('request', (r) => {
      const u = new URL(r.url());
      if (u.port === String(PORT) && /^\/(models|samples)\//.test(u.pathname)) own.add(u.pathname);
    });
    const page = await ctx.newPage();
    const blocked = [];
    page.on('console', (m) => /Content Security Policy|CORS policy|Embedder/i.test(m.text()) && mode === 'works' && blocked.push(m.text()));
    await page.goto(`http://localhost:${PORT}/import`);
    await page.locator('input[type=file]').first().setInputFiles(recording);
    const open = page.getByRole('button', { name: /^Open/ }).or(page.getByRole('link', { name: /^Open/ })).first();
    await Promise.race([page.waitForURL(/\/studio\//, { timeout: 90000 }), open.waitFor({ timeout: 90000 })]);
    if (!/studio/.test(page.url())) await open.click();
    await page.getByRole('button', { name: 'Play (Space)' }).click();
    const pos = page.locator('[aria-label^="Song position"]');
    const at = async () => Number(await pos.getAttribute('aria-valuenow'));
    for (let k = 0; k < 60 && (await at()) < 2; k++) await page.waitForTimeout(250);
    const notes = await page.evaluate(
      () =>
        new Promise((res, rej) => {
          const q = indexedDB.open('pianovision');
          q.onerror = () => rej(q.error);
          q.onsuccess = () => {
            const g = q.result.transaction('songs').objectStore('songs').getAll();
            g.onsuccess = () => res(g.result.at(-1)?.base.length ?? 0);
          };
        }),
    );
    reference ||= notes;
    check((await at()) >= 2 && notes > 5 && notes === reference, `file host ${mode}: the recording is imported and plays (${notes} notes)`, { at: await at(), notes, reference });
    const site = [...own];
    if (mode === 'works') {
      check(served > 10 && !site.some((p) => /piano-|\.mp3$/.test(p)), `all big files came from the file host (${served})`, site);
      check(!blocked.length, 'nothing blocked by the security headers', blocked);
    } else check(site.length > 0, `the rest came from the site itself (${site.length} files; ${served} tried on the file host)`);
    await ctx.close();
  }
} catch (e) {
  check(false, `file host ${mode}`, String(e).slice(0, 400));
} finally {
  await browser.close();
  site.kill();
  copy.close();
}
process.exit(failed ? 1 : 0);
