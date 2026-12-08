/**
 * One-tap rhythm fixes for songs made from audio (music/tempoFix.ts; Notes tab → Tempo → "Fix the
 * rhythm"), in Playwright Chromium on a PRODUCTION build served with the exact netlify.toml headers
 * (tests/e2e/isolation.server.py).
 *
 *   npx vite build --outDir /tmp/p2v-dist
 *   node tests/e2e/rhythm-fixes.mjs --dist /tmp/p2v-dist [--port 6047] [--shots DIR]
 *
 * The recording is made here, with nothing copyrighted: a synthetic MIDI file (a 3/4 piece, a bass on
 * beat 1, chords on 2 and 3, running eighth notes on top) is imported, and its Hard level is exported as
 * WAV by the app's own piano engine. That WAV is then imported with "Piano solo" (the default model).
 *
 * Desktop 1280×800:
 *  - a MIDI song has no "Fix the rhythm" (its grid is exact); the song from the WAV has it;
 *  - Tempo ×2 doubles the stored grid (one toast with Undo; Undo puts the grid back exactly);
 *  - Time signature 6/8: stored as 6 eighth-note beats a bar with the same bar lines as 3/4; the sheet
 *    music (drawn) and the MusicXML export say 6/8; Easy and Medium are rebuilt;
 *  - bar lines Later moves beat 1 by one beat; Undo puts it back;
 * iPhone 14: the same import; the fixes fit the screen (no sideways scroll) and work with a tap.
 * Both: no console errors, no CSP violations. Screenshots in --shots.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(import.meta.url);
const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i < 0 ? def : args[i + 1];
};
const dist = opt('dist');
const port = Number(opt('port', '6047'));
const shots = opt('shots', fs.mkdtempSync(path.join(os.tmpdir(), 'p2v-rhythm-')));
if (!dist || !fs.existsSync(path.join(dist, 'index.html'))) {
  console.error('usage: node tests/e2e/rhythm-fixes.mjs --dist BUILD_DIR [--port N] [--shots DIR]');
  process.exit(2);
}
fs.mkdirSync(shots, { recursive: true });
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'p2v-rhythm-work-'));
const { chromium, devices } = await import('playwright');
const { Midi } = require('@tonejs/midi');

let failed = false;
const check = (name, ok, info) => {
  failed ||= !ok;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${info !== undefined ? ' ' + (typeof info === 'string' ? info : JSON.stringify(info)) : ''}`);
};

// ---- the synthetic piece: 3/4 at 112 BPM, 16 bars
const BPM = 112;
const Q = 60 / BPM;
const BARS = 16;
const LEAD = 0.5;
const midiFile = path.join(work, 'waltz.mid');
{
  const midi = new Midi();
  midi.header.setTempo(BPM);
  midi.header.timeSignatures.push({ ticks: 0, timeSignature: [3, 4], measures: 0 });
  midi.header.update();
  const tr = midi.addTrack();
  const roots = [48, 43, 45, 41];
  for (let b = 0; b < BARS; b++) {
    const t = LEAD + b * 3 * Q;
    const r = roots[b % 4];
    tr.addNote({ midi: r - 12, time: t, duration: Q * 0.9, velocity: 0.75 });
    for (const k of [1, 2]) for (const m of [r + 7, r + 12, r + 16]) tr.addNote({ midi: m, time: t + k * Q, duration: Q * 0.5, velocity: 0.45 });
    for (let e = 0; e < 6; e++) tr.addNote({ midi: [76, 74, 72, 74, 76, 79][(e + b) % 6], time: t + (e * Q) / 2, duration: Q * 0.45, velocity: e === 0 ? 0.8 : 0.55 });
  }
  fs.writeFileSync(midiFile, Buffer.from(midi.toArray()));
}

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

async function newPage(contextOpts) {
  const ctx = await browser.newContext({ acceptDownloads: true, ...contextOpts });
  const page = await ctx.newPage();
  const errors = [];
  const asked = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('dialog', (d) => {
    asked.push(d.message());
    void d.accept();
  });
  await page.addInitScript(() => {
    window.__csp = [];
    document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
  });
  return { ctx, page, errors, asked };
}
const songId = (page) => decodeURIComponent(new URL(page.url()).pathname.split('/').pop());
const getSong = (page) =>
  page.evaluate(
    (id) =>
      new Promise((res, rej) => {
        const r = indexedDB.open('pianovision');
        r.onerror = () => rej(r.error);
        r.onsuccess = () => {
          const g = r.result.transaction('songs').objectStore('songs').get(id);
          g.onsuccess = () => {
            res(g.result);
            r.result.close();
          };
          g.onerror = () => rej(g.error);
        };
      }),
    songId(page),
  );
async function storedSong(page, pred, timeoutMs = 8000) {
  const t0 = Date.now();
  for (;;) {
    const s = await getSong(page);
    if (s && pred(s)) return s;
    if (Date.now() - t0 > timeoutMs) return s;
    await page.waitForTimeout(200);
  }
}
const sideScroll = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const exportMenu = (page) => page.locator('button[aria-haspopup="menu"]:has(svg.lucide-download)').first();
async function download(page, item, file) {
  await exportMenu(page).click();
  const [d] = await Promise.all([page.waitForEvent('download', { timeout: 180000 }), page.getByRole('menuitem', { name: item }).click()]);
  await d.saveAs(file);
  for (const b of await page.getByRole('button', { name: 'Dismiss' }).all()) await b.click({ timeout: 2000 }).catch(() => {});
  return file;
}
const difficulty = (page, d) => page.getByRole('radiogroup', { name: 'Difficulty' }).getByRole('radio', { name: d }).click();
async function openPanel(page, tab) {
  if (!(await page.getByRole('tab', { name: tab }).count()) || !(await page.getByRole('tab', { name: tab }).isVisible())) await page.getByRole('button', { name: 'Show panel' }).first().click();
  await page.getByRole('tab', { name: tab }).click();
}
async function closePanelIfOverlay(page) {
  const close = page.getByRole('button', { name: 'Close panel' });
  if ((await close.count()) && (await close.isVisible())) await close.click();
}
async function importPianoSolo(page, wav) {
  await page.goto(`${base}/import`);
  await page.getByRole('heading', { name: 'Import music', exact: true }).waitFor();
  await page.getByRole('radiogroup', { name: 'Detection preset' }).getByRole('radio', { name: 'Piano solo' }).click();
  await page.locator('[role="button"] input[type="file"]').first().setInputFiles(wav);
  await page.waitForURL(/\/studio\/[^/]+$/, { timeout: 10 * 60000 });
  await page.locator('canvas').first().waitFor();
}
const fixes = (page) => page.getByTestId('tempo-fix');
const meterRadio = (page, m) => fixes(page).getByRole('radiogroup', { name: 'Time signature' }).getByRole('radio', { name: m });
const toast = (page, title) => page.getByRole('alertdialog', { name: title }).last();
const barTimes = (t) => {
  const out = [];
  for (let i = t.downbeatIndex; i < t.beats.length; i += t.beatsPerBar) out.push(t.beats[i]);
  return out;
};
const sameBars = (a, b) => {
  const k = Math.min(a.length, b.length) - 1;
  return k > 3 && a.slice(0, k).every((x, i) => Math.abs(x - b[i]) < 0.002);
};
const sameGrid = (a, b) => a.beats.length === b.beats.length && a.beats.every((x, i) => Math.abs(x - b.beats[i]) < 1e-6) && a.beatsPerBar === b.beatsPerBar && a.downbeatIndex === b.downbeatIndex && (a.beatUnit ?? 4) === (b.beatUnit ?? 4);

try {
  // ======== desktop
  const { ctx, page, errors, asked } = await newPage({ viewport: { width: 1280, height: 800 } });
  // 1. the MIDI song: exact grid, no rhythm fixes; its Hard level becomes the recording
  await page.goto(`${base}/import?tab=audio`);
  await page.locator('input[type=file]:not([data-testid])').first().setInputFiles(midiFile);
  await page.waitForURL(/\/studio\/[^/]+$/, { timeout: 120000 });
  await page.locator('canvas').first().waitFor();
  await openPanel(page, 'Notes');
  check('desktop: a MIDI song has no rhythm fixes (exact grid)', (await fixes(page).count()) === 0);
  await closePanelIfOverlay(page);
  await difficulty(page, 'Hard');
  const wav = await download(page, /^Audio WAV \(hard\)/, path.join(work, 'recording.wav'));

  // 2. the recording, imported as Piano solo
  await importPianoSolo(page, wav);
  await openPanel(page, 'Notes');
  await fixes(page).waitFor({ timeout: 10000 });
  check('desktop: a song from audio has "Fix the rhythm"', await fixes(page).isVisible());
  let s0 = await getSong(page);
  console.log(`     found: ${s0.tempo.bpm} BPM, ${s0.tempo.beatsPerBar}/${s0.tempo.beatUnit ?? 4}, beat 1 at ${s0.tempo.beats[s0.tempo.downbeatIndex]?.toFixed(2)} s, ${s0.tempo.source}`);
  // start from 3/4 (the tracker may have found 4/4: the same fix the user would make)
  if (s0.tempo.beatsPerBar !== 3 || (s0.tempo.beatUnit ?? 4) !== 4) {
    await meterRadio(page, '3/4').click();
    s0 = await storedSong(page, (s) => s.tempo.beatsPerBar === 3);
    check('desktop: Time signature 3/4 stored', s0.tempo.beatsPerBar === 3 && (s0.tempo.beatUnit ?? 4) === 4);
  }
  await page.screenshot({ path: path.join(shots, 'desktop-fix-the-rhythm.png') });
  await fixes(page).screenshot({ path: path.join(shots, 'desktop-fix-the-rhythm-panel.png') });

  // 3. Tempo ×2, then Undo from its toast
  const before = s0.tempo;
  await fixes(page).getByRole('button', { name: 'Tempo ×2' }).click();
  const tDouble = toast(page, /^Tempo doubled/);
  await tDouble.waitFor({ timeout: 5000 });
  let s1 = await storedSong(page, (s) => s.tempo.beats.length > before.beats.length);
  check('desktop: Tempo ×2 doubles the stored grid', Math.abs(s1.tempo.beats.length - 2 * before.beats.length) <= 2 && s1.tempo.source === 'manual', { before: before.beats.length, after: s1.tempo.beats.length, bpm: s1.tempo.bpm });
  check('desktop: the toast says the new tempo and offers Undo', (await tDouble.getByRole('button', { name: 'Undo' }).count()) === 1, (await tDouble.innerText()).split('\n')[0]);
  await page.screenshot({ path: path.join(shots, 'desktop-tempo-doubled-toast.png') });
  await tDouble.getByRole('button', { name: 'Undo' }).click();
  s1 = await storedSong(page, (s) => sameGrid(s.tempo, before));
  check('desktop: Undo puts the grid back exactly (one undo step)', sameGrid(s1.tempo, before));

  // 4. 6/8: the same bar lines, counted in eighth notes; the sheet and MusicXML follow
  const easyBefore = s1.arrangements.easy.generatedAt;
  await meterRadio(page, '6/8').click();
  await toast(page, 'Time signature: 6/8').waitFor({ timeout: 5000 });
  const s2 = await storedSong(page, (s) => s.tempo.beatsPerBar === 6);
  check('desktop: 6/8 stored (6 eighth-note beats a bar)', s2.tempo.beatsPerBar === 6 && s2.tempo.beatUnit === 8);
  check('desktop: 6/8 keeps the 3/4 bar lines', sameBars(barTimes(s2.tempo), barTimes(before)));
  check('desktop: Easy and Medium rebuilt', s2.arrangements.easy.generatedAt !== easyBefore && s2.arrangements.easy.notes.length > 0 && s2.arrangements.medium.notes.length > 0);
  check('desktop: the radio shows 6/8', (await meterRadio(page, '6/8').getAttribute('aria-checked')) === 'true');
  const tempoRow = await page.getByTestId('tempo-value').innerText();
  check('desktop: the Tempo row counts dotted quarters in 6/8', /♩\. = \d/.test(tempoRow), tempoRow);
  const xml = fs.readFileSync(await download(page, /MusicXML/, path.join(work, 'six-eight.musicxml')), 'utf8');
  check('desktop: the MusicXML export is in 6/8', xml.includes('<beats>6</beats><beat-type>8</beat-type>'));
  await closePanelIfOverlay(page);
  await page.getByRole('radio', { name: 'Sheet music' }).click();
  await page.locator('[data-testid="sheet-view"], .osmd-container, svg').first().waitFor({ timeout: 30000 }).catch(() => {});
  await page.waitForTimeout(2500);
  await page.screenshot({ path: path.join(shots, 'desktop-sheet-6-8.png') });
  await page.getByRole('radio', { name: 'Piano roll' }).click();

  // 5. bar lines a beat later, and Undo
  await openPanel(page, 'Notes');
  await fixes(page).getByRole('button', { name: 'Move bar lines one beat later' }).click();
  const tLater = toast(page, 'Bar lines moved a beat later');
  await tLater.waitFor({ timeout: 5000 });
  const s3 = await storedSong(page, (s) => s.tempo.downbeatIndex !== s2.tempo.downbeatIndex);
  check('desktop: Later moves beat 1 one beat on', s3.tempo.downbeatIndex === (s2.tempo.downbeatIndex + 1) % 6 && s3.tempo.beats.length === s2.tempo.beats.length);
  await tLater.getByRole('button', { name: 'Undo' }).click();
  const s4 = await storedSong(page, (s) => s.tempo.downbeatIndex === s2.tempo.downbeatIndex);
  check('desktop: Undo puts the bar lines back', sameGrid(s4.tempo, s2.tempo));
  check('desktop: no question asked (no edits to lose)', asked.length === 0, asked);
  check('desktop: no sideways scroll', (await sideScroll(page)) <= 0);
  const csp = await page.evaluate(() => window.__csp);
  check('desktop: no CSP violations', csp.length === 0, csp);
  check('desktop: no console errors', errors.length === 0, errors.slice(0, 5));
  await ctx.close();

  // ======== iPhone 14
  {
    const { ctx: pctx, page: p, errors: perr } = await newPage({ ...devices['iPhone 14'] });
    await importPianoSolo(p, wav);
    await openPanel(p, 'Notes');
    await fixes(p).scrollIntoViewIfNeeded();
    check('iPhone: "Fix the rhythm" is there', await fixes(p).isVisible());
    const box = await fixes(p).boundingBox();
    const vw = p.viewportSize().width;
    check('iPhone: the fixes fit the screen width', box && box.x >= 0 && box.x + box.width <= vw + 1, box);
    const m0 = (await getSong(p)).tempo;
    const target = m0.beatsPerBar === 3 && (m0.beatUnit ?? 4) === 4 ? '6/8' : '3/4';
    await meterRadio(p, target).tap();
    await toast(p, `Time signature: ${target}`).waitFor({ timeout: 5000 });
    const ps = await storedSong(p, (s) => `${s.tempo.beatsPerBar}/${s.tempo.beatUnit ?? 4}` === target);
    check(`iPhone: a tap on ${target} sets it`, `${ps.tempo.beatsPerBar}/${ps.tempo.beatUnit ?? 4}` === target);
    await p.screenshot({ path: path.join(shots, 'iphone-fix-the-rhythm.png') });
    await fixes(p).getByRole('button', { name: 'Tempo ÷2' }).tap();
    await toast(p, /^Tempo halved/).waitFor({ timeout: 5000 });
    const ph = await storedSong(p, (s) => s.tempo.beats.length < ps.tempo.beats.length);
    check('iPhone: Tempo ÷2 halves the grid', ph.tempo.beats.length <= Math.ceil(ps.tempo.beats.length / 2) + 1, { before: ps.tempo.beats.length, after: ph.tempo.beats.length });
    check('iPhone: no sideways scroll', (await sideScroll(p)) <= 0);
    const pcsp = await p.evaluate(() => window.__csp);
    check('iPhone: no CSP violations', pcsp.length === 0, pcsp);
    check('iPhone: no console errors', perr.length === 0, perr.slice(0, 5));
    await pctx.close();
  }
} catch (e) {
  failed = true;
  console.error('ERROR', e);
} finally {
  await browser.close();
  server.kill();
  fs.rmSync(work, { recursive: true, force: true });
}
console.log(failed ? 'FAILED' : 'ALL PASSED', `screenshots: ${shots}`);
process.exit(failed ? 1 : 0);
