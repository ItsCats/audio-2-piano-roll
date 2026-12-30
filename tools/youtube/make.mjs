/**
 * Makes one piano tutorial video with the app itself, in headless Chromium:
 *
 *   npm run build && node tools/youtube/make.mjs ID [--out DIR] [--dist dist] [--seconds N]
 *
 * ID is a piece in tools/youtube/pieces.json. Its recording is downloaded, trimmed, turned into notes with the High accuracy
 * piano model, and exported as a 1080p video with a title page and an end card, and a thumbnail, in the Studio Blue look.
 * DIR/ID gets video.mp4, thumbnail.jpg, meta.json (title, description, tags) and sheet.jpg (frames to look over).
 * `--seconds`: only the first N seconds of the recording (a quick test). Needs ffmpeg.
 */
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { check, meta, pieces } from './lib.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const args = process.argv.slice(2);
const opt = (n, d) => (args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1] : d);
const piece = pieces().find((p) => p.id === args[0]);
if (!piece) throw new Error(`No piece "${args[0]}" in pieces.json`);
const dir = path.resolve(opt('out', 'youtube-out'), piece.id);
fs.mkdirSync(dir, { recursive: true });
const t0 = Date.now();
const log = (...a) => console.log(`${piece.id} ${((Date.now() - t0) / 1000).toFixed(0)}s`, ...a);

// ---- the recording, without the silence around it
const src = path.join(dir, 'recording.src');
const wav = path.join(dir, `${piece.id}.wav`);
if (piece.audio.startsWith('http')) {
  const res = await fetch(piece.audio);
  if (!res.ok) throw new Error(`Recording: HTTP ${res.status}`);
  fs.writeFileSync(src, Buffer.from(await res.arrayBuffer()));
} else fs.copyFileSync(piece.audio, src);
const trim = 'silenceremove=start_periods=1:start_threshold=-50dB:start_silence=0.3,areverse,silenceremove=start_periods=1:start_threshold=-55dB:start_silence=0.5,areverse';
execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', src, ...(opt('seconds') ? ['-t', opt('seconds')] : []), '-vn', '-af', trim, '-ar', '44100', wav], { stdio: ['ignore', 'ignore', 'ignore'] });
fs.rmSync(src);

// ---- the app, served like the live site (threads need its headers)
const port = 5400 + Math.floor(Math.random() * 500);
const server = spawn('python3', ['-I', path.join(root, 'tests/e2e/isolation.server.py'), path.resolve(opt('dist', 'dist')), path.join(root, 'netlify.toml'), String(port)], { stdio: 'ignore' });
const base = `http://127.0.0.1:${port}`;
for (let i = 0; i < 80; i++) {
  if (await fetch(base).then(() => true, () => false)) break;
  await new Promise((r) => setTimeout(r, 150));
}
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, acceptDownloads: true });
await context.route(/\/api\/|cloudflareinsights/, (r) => r.abort()); // not a visitor: no counts
// the video is kept in memory: this browser works like a private window, where the export's file was forgotten after
// 10 minutes without a write (4 of 5 videos on 2026-12-30; the site now keeps it alive, see src/lib/export/exportFiles.ts)
await context.addInitScript(() => Object.defineProperty(StorageManager.prototype, 'getDirectory', { value: undefined }));
const page = await context.newPage();
page.setDefaultTimeout(30_000);
const save = async (button, file) => {
  const [d] = await Promise.all([page.waitForEvent('download'), button.click()]);
  await d.saveAs(file);
};
/** Renders until the video is there; throws when the export failed or showed no new frame for 5 minutes. */
async function render(dlg) {
  await dlg.getByRole('button', { name: 'Render video' }).click();
  for (let last = '', since = Date.now(); ; await page.waitForTimeout(2000)) {
    if (await dlg.getByRole('button', { name: /^Download/ }).count()) return;
    const now = await dlg.locator('[aria-live=polite]').first().innerText({ timeout: 1000 }).catch(() => 'no progress shown');
    if (now !== last) since = Date.now();
    const bad = await dlg.locator('p.text-bad').first().innerText({ timeout: 200 }).catch(() => '');
    if (bad) throw new Error(`The export failed: ${bad}`);
    if (now === 'no progress shown' && Date.now() - since > 10_000) throw new Error(`The export stopped: ${(await dlg.innerText()).replace(/\s+/g, ' ').slice(0, 600)}`);
    if (Date.now() - since > 5 * 60_000) throw new Error(`The export stands still: ${now.replace(/\s+/g, ' ')}`);
    last = now;
  }
}
try {
  await page.goto(`${base}/import?tab=audio`);
  await page.getByText('Piano solo', { exact: true }).first().click();
  await page.getByText('High accuracy', { exact: true }).first().click();
  await page.locator('input[type=file]:not([data-testid])').first().setInputFiles(wav);
  await page.waitForURL(/\/studio\/[^/]+$/, { timeout: 40 * 60_000 });
  log('notes found');
  await page.waitForTimeout(3000);
  await page.getByRole('button', { name: 'Studio Blue' }).first().click();
  await page.waitForTimeout(1500);

  await page.getByRole('button', { name: 'Export', exact: true }).click();
  await page.getByRole('menuitem', { name: /Thumbnail/ }).click();
  const thumb = page.getByRole('dialog').first();
  await thumb.getByRole('group', { name: 'Style' }).getByRole('button', { name: /Classic/ }).click();
  await page.getByTestId('thumbnail-title').fill(piece.short);
  await thumb.getByLabel('Second line').fill(piece.composer);
  await thumb.getByLabel('Shade behind the text').fill('0.6');
  await page.waitForTimeout(2500);
  await save(page.getByTestId('thumbnail-save'), path.join(dir, 'thumbnail.jpg'));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(800);

  await page.locator('button:has(svg.lucide-film)').first().click();
  const dlg = page.getByRole('dialog', { name: 'Export video' });
  await dlg.getByLabel('Resolution').selectOption({ label: '1080p' });
  await dlg.getByLabel('Frame rate').selectOption({ label: '30 FPS' });
  await dlg.getByRole('switch', { name: 'Add a title page' }).click();
  await dlg.getByRole('button', { name: 'Classic style' }).first().click();
  await dlg.getByLabel('Title', { exact: true }).first().fill(piece.title);
  await dlg.getByLabel('Composer or artist', { exact: true }).first().fill(piece.composer);
  await dlg.getByRole('switch', { name: 'Add an end card' }).click();
  await dlg.getByLabel('Main line', { exact: true }).fill('Thanks for watching');
  await dlg.getByLabel('Small line', { exact: true }).last().fill('Made with piano2vision.com');
  await page.waitForTimeout(1500);
  // seen once (2026-12-30): an export that stopped for good and worked the next time, so it gets a second try
  try {
    await render(dlg);
  } catch (e) {
    log(`${e.message} Trying once more.`);
    await page.screenshot({ path: path.join(dir, 'first-try.png') }).catch(() => {});
    await dlg.getByRole('button', { name: 'Cancel', exact: true }).click({ timeout: 2000 }).catch(() => {});
    await page.waitForTimeout(5000);
    await render(dlg);
  }
  await save(dlg.getByRole('button', { name: /^Download/ }), path.join(dir, 'video.mp4'));
  log('video saved');
} catch (e) {
  await page.screenshot({ path: path.join(dir, 'error.png') }).catch(() => {});
  throw e;
} finally {
  await browser.close();
  server.kill();
}
fs.writeFileSync(path.join(dir, 'meta.json'), `${JSON.stringify(meta(piece), null, 1)}\n`);
const { problems, facts } = check(dir, wav);
fs.rmSync(wav);
fs.writeFileSync(path.join(dir, 'check.json'), `${JSON.stringify({ facts, problems }, null, 1)}\n`);
log(JSON.stringify(facts));
for (const p of problems) log('PROBLEM', p);
process.exit(problems.length ? 1 : 0);
