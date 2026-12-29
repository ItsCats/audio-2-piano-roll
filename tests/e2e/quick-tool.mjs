/**
 * The converters on the pages written for search (src/components/seo/QuickTool.tsx), in Chromium on a
 * production build with netlify.toml's real headers: on each page, pick a file, wait, and get the file the page
 * is about, without leaving the page. Three pages at a time.
 *
 *   npx vite build --outDir /tmp/p2v-quick-dist
 *   node tests/e2e/quick-tool.mjs --dist /tmp/p2v-quick-dist [--shots DIR]
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const opt = (n) => (process.argv.includes(`--${n}`) ? process.argv[process.argv.indexOf(`--${n}`) + 1] : '');
const dist = opt('dist');
const shots = opt('shots');
if (!dist) {
  console.error('usage: node tests/e2e/quick-tool.mjs --dist BUILD_DIR [--shots DIR]');
  process.exit(2);
}
if (shots) fs.mkdirSync(shots, { recursive: true });
const { chromium } = await import('playwright');
const PORT = 5304;
const base = `http://localhost:${PORT}`;

const TUNE = [60, 64, 67, 72, 67, 64, 60, 65, 69, 72, 69, 65];
/** 6 s of plucked tones, `down` semitones lower */
function wav(down = 0) {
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
  for (let s = 0; s < n; s++) {
    const t = (s % (sr / 2)) / sr;
    const f = 440 * 2 ** ((TUNE[Math.floor(s / (sr / 2))] - down - 69) / 12);
    let v = 0;
    for (let h = 1; h <= 6; h++) v += Math.sin(2 * Math.PI * f * h * t) / h ** 1.5;
    b.writeInt16LE(Math.round(9000 * v * Math.exp(-4 * t) * Math.min(1, t * 400)), 44 + s * 2);
  }
  return b;
}
/** four quarter notes as a type 0 MIDI file */
function midi() {
  const ev = [];
  for (const n of TUNE.slice(0, 4)) ev.push(0, 0x90, n, 90, 0x83, 0x60, 0x80, n, 0);
  ev.push(0, 0xff, 0x2f, 0);
  const h = Buffer.from([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 1, 0xe0, 0x4d, 0x54, 0x72, 0x6b, 0, 0, 0, ev.length]);
  return Buffer.concat([h, Buffer.from(ev)]);
}
const xml = `<?xml version="1.0"?><score-partwise version="3.1"><part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list><part id="P1"><measure number="1"><attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes>${['C', 'E', 'G', 'B'].map((s) => `<note><pitch><step>${s}</step><octave>4</octave></pitch><duration>1</duration><type>quarter</type></note>`).join('')}</measure></part></score-partwise>`;

const audio = { name: 'My tune.wav', mimeType: 'audio/wav', buffer: wav() };
const guitar = { name: 'My riff.wav', mimeType: 'audio/wav', buffer: wav(12) };
const mid = { name: 'My tune.mid', mimeType: 'audio/midi', buffer: midi() };
const score = { name: 'My tune.musicxml', mimeType: 'application/xml', buffer: Buffer.from(xml) };
const isMidi = (b) => b.subarray(0, 4).toString() === 'MThd' && b.length > 60;
const isPdf = (b) => b.subarray(0, 5).toString() === '%PDF-' && b.length > 5000;
const isVideo = (b) => (b.subarray(4, 8).toString() === 'ftyp' || b.readUInt32BE(0) === 0x1a45dfa3) && b.length > 20000;
const isTab = (b) => b.toString().includes('<string>') && b.toString().includes('<fret>');

const CASES = [
  { path: '/mp3-to-midi', file: audio, button: 'Download MIDI', ext: /\.mid$/, ok: isMidi },
  { path: '/compare', file: audio, song: true, button: 'Download MIDI', ext: /\.mid$/, ok: isMidi },
  { path: '/audio-to-sheet-music', file: audio, button: 'Download sheet music (PDF)', ext: /\.pdf$/, ok: isPdf },
  { path: '/audio-to-guitar-tab', file: guitar, button: 'Download tab (MusicXML)', ext: /\.musicxml$/, ok: isTab },
  { path: '/sheet-music-to-midi', file: score, button: 'Download MIDI', ext: /\.mid$/, ok: isMidi },
  { path: '/midi-to-video', file: mid, button: /^Download video/, ext: /\.(mp4|webm)$/, ok: isVideo },
  { path: '/piano-tutorial-video-maker', file: mid, button: /^Download video/, ext: /\.(mp4|webm)$/, ok: isVideo },
  { path: '/audio-to-piano-roll', file: audio, button: 'Open the piano roll' },
  { path: '/learn-piano-by-ear', file: mid, button: 'Open the piano roll' },
];

const server = spawn('python3', [path.join(root, 'tests/e2e/isolation.server.py'), dist, path.join(root, 'netlify.toml'), String(PORT)], { stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 800));
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
let failed = false;
const check = (ok, what, info) => {
  failed ||= !ok;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${what}${ok || info === undefined ? '' : ` ${JSON.stringify(info)}`}`);
};

async function run(c) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, acceptDownloads: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => /Content Security Policy/.test(m.text()) && errors.push(m.text()));
  try {
    await page.goto(base + c.path);
    const tool = page.getByTestId('quick-tool');
    await tool.waitFor({ timeout: 20000 });
    if (shots) await page.screenshot({ path: path.join(shots, `quick${c.path.replace('/', '-')}.png`) });
    if (c.song) await tool.getByRole('radio', { name: /singing or a band/ }).click();
    await tool.locator('input[type=file]').setInputFiles(c.file);
    const button = tool.getByRole('button', { name: c.button, exact: true });
    await button.waitFor({ timeout: 100000 });
    if (shots) await page.screenshot({ path: path.join(shots, `quick${c.path.replace('/', '-')}-done.png`) });
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    const stayed = new URL(page.url()).pathname === c.path;
    if (c.ok) {
      const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 40000 }), button.click()]);
      const data = fs.readFileSync(await dl.path());
      check(stayed && c.ext.test(dl.suggestedFilename()) && c.ok(data) && wide <= 0 && !errors.length, `${c.path}: ${dl.suggestedFilename()} (${data.length} bytes), on the page itself`, { stayed, wide, errors });
      await tool.getByRole('button', { name: 'Convert another' }).click();
      check(await tool.locator('input[type=file]').count().then((n) => n === 1), `${c.path}: ready for another file`);
    } else {
      await button.click();
      await page.waitForURL(/\/studio\//, { timeout: 15000 });
      await page.getByRole('button', { name: 'Play (Space)' }).waitFor({ timeout: 15000 });
      check(stayed && wide <= 0 && !errors.length, `${c.path}: opens the piano roll`, { stayed, wide, errors });
    }
  } catch (e) {
    if (shots) await page.screenshot({ path: path.join(shots, `FAIL${c.path.replace('/', '-')}.png`), fullPage: true }).catch(() => {});
    check(false, c.path, String(e).slice(0, 300));
  }
  await ctx.close();
}
try {
  const todo = [...CASES];
  await Promise.all(Array.from({ length: 3 }, async () => {
    for (let c; (c = todo.shift()); ) await run(c);
  }));
  // a file it can't read says so, and the page is ready again
  const page = await browser.newPage();
  await page.goto(`${base}/mp3-to-midi`);
  const tool = page.getByTestId('quick-tool');
  await tool.locator('input[type=file]').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') });
  await tool.getByRole('alert').waitFor({ timeout: 10000 });
  check(/not a supported/.test(await tool.getByRole('alert').innerText()), 'a wrong file gets a plain message');
  await tool.getByRole('button', { name: 'Dismiss' }).click();
  check((await tool.locator('input[type=file]').count()) === 1, 'and the page is ready for another');
} catch (e) {
  check(false, 'wrong file', String(e).slice(0, 300));
} finally {
  await browser.close();
  server.kill();
}
process.exit(failed ? 1 : 0);
