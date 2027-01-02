/**
 * Trills and notes faster than 16ths on the sheet, in Playwright Chromium on a production build (tests/e2e/isolation.server.py), with a
 * made-up MIDI file: a trill, a run of 32nds and six notes in a quarter.
 *
 *   npx vite build --outDir /tmp/p2v-dist
 *   node tests/e2e/sheet-trill.mjs --dist /tmp/p2v-dist [--port 5790] [--shots DIR]
 *
 * The trill is one notehead with "tr" that stands for all its notes; every drawn notehead stands for a note; ↑, → and ] change the
 * trill as a whole (it stays one), Ctrl+Z brings the song back; the song itself keeps every note; the MusicXML has them too.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const { Midi } = createRequire(import.meta.url)('@tonejs/midi');
const { chromium } = await import('playwright');
const args = process.argv.slice(2);
const opt = (name, def) => (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : def);
const dist = opt('dist');
const port = opt('port', '5790');
if (!dist || !fs.existsSync(path.join(dist, 'index.html'))) {
  console.error('usage: node tests/e2e/sheet-trill.mjs --dist BUILD_DIR [--port N] [--shots DIR]');
  process.exit(2);
}
const shots = opt('shots', fs.mkdtempSync(path.join(os.tmpdir(), 'p2v-trill-')));
fs.mkdirSync(shots, { recursive: true });
const q = 0.75;
const midi = new Midi();
midi.header.setTempo(80);
midi.header.timeSignatures.push({ ticks: 0, timeSignature: [4, 4] });
midi.header.update();
const [rh, lh] = [midi.addTrack(), midi.addTrack()];
const add = (t, m, at, len) => t.addNote({ midi: m, time: at * q, duration: len * q * 0.96, velocity: 0.7 });
for (let bar = 0; bar < 8; bar++) {
  const b = bar * 4;
  add(rh, 67, b, 1);
  // beats 2 and 3 of bars 1 and 5: C–D swapping, 20 notes; of bars 2 and 6: eight notes and six
  if (bar % 4 === 0) for (let i = 0; i < 20; i++) add(rh, 72 + (i % 2) * 2, b + 1 + i / 10, 1 / 10);
  else if (bar % 4 === 1) {
    for (let i = 0; i < 8; i++) add(rh, [72, 74, 76, 77, 79, 81, 83, 84][i], b + 1 + i / 8, 1 / 8);
    for (let i = 0; i < 6; i++) add(rh, [84, 83, 81, 79, 77, 76][i], b + 2 + i / 6, 1 / 6);
  } else add(rh, 72, b + 1, 2);
  add(rh, 76, b + 3, 1);
  // enough plain notes for the file to be written out, not played
  for (let i = 0; i < 16; i++) {
    const six = bar % 4 === 1 && i >> 2 === 2; // one note under the six
    if (!six || i % 4 === 0) add(lh, [48, 55, 52, 55][i % 4], b + i / 4, six ? 1 : 1 / 4);
  }
}
const file = path.join(shots, 'trill.mid');
fs.writeFileSync(file, Buffer.from(midi.toArray()));

let failed = 0;
const check = (name, ok, info) => {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${info !== undefined ? ' ' + JSON.stringify(info).slice(0, 300) : ''}`);
};
const server = spawn('python3', [path.join(root, 'tests/e2e/isolation.server.py'), dist, path.join(root, 'netlify.toml'), port], { stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 800));
const browser = await chromium.launch();
try {
  const page = await (await browser.newContext({ acceptDownloads: true, viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2, locale: 'en-US' })).newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const hard = () =>
    page.evaluate(
      () =>
        new Promise((res) => {
          const r = indexedDB.open('pianovision');
          r.onsuccess = () => {
            r.result.transaction('songs').objectStore('songs').getAll().onsuccess = (e) => {
              res(e.target.result[0].arrangements.hard.notes.map((n) => ({ id: n.id, midi: n.midi, start: n.start, dur: n.dur })));
              r.result.close();
            };
          };
        }),
    );
  const when = async (pred) => {
    let n = [];
    for (let i = 0; i < 40; i++) {
      n = await hard();
      if (pred(n)) return n;
      await page.waitForTimeout(200);
    }
    return n;
  };
  const heads = () => page.evaluate(() => [...document.querySelectorAll('[data-note-ids]')].map((e) => ({ ids: e.getAttribute('data-note-ids'), x: e.getBoundingClientRect().x + e.getBoundingClientRect().width / 2, y: e.getBoundingClientRect().y + e.getBoundingClientRect().height / 2 })));
  // (a trill across a beat is drawn as tied notes: counted once)
  const trills = async () => (await heads()).filter((h, i, all) => h.ids.split(',').length >= 5 && all.findIndex((x) => x.ids === h.ids) === i);
  await page.goto(`http://127.0.0.1:${port}/import?tab=midi`);
  await page.locator('[role="button"] input[type="file"]').first().setInputFiles(file);
  await page.waitForURL(/\/studio\/[^/]+$/, { timeout: 60000 });
  await page.getByRole('radio', { name: /Sheet music/ }).click();
  await page.getByRole('radio', { name: 'Hard' }).click();
  await page.waitForSelector('[data-testid="sheet-music"] .sheet-chunk svg', { timeout: 60000 });
  await page.waitForTimeout(1000);
  const before = await hard();
  const all = await heads();
  const t0 = await trills();
  check('each trill is one notehead for its 20 notes', t0.length === 2 && t0.every((t) => t.ids.split(',').length === 20), t0.map((t) => t.ids.split(',').length));
  check('every drawn notehead stands for a note, every note has one', all.every((h) => h.ids) && new Set(all.flatMap((h) => h.ids.split(','))).size === before.length, { heads: all.length, notes: before.length });
  await page.screenshot({ path: path.join(shots, 'trill.png') });
  await page.keyboard.press('e');
  await page.waitForTimeout(500);
  const at = (await trills())[0];
  const ids = new Set(at.ids.split(',').map(Number));
  const mine = (ns) => ns.filter((n) => ids.has(n.id)).sort((a, b) => a.start - b.start);
  await page.mouse.click(at.x, at.y);
  await page.keyboard.press('ArrowUp');
  let now = mine(await when((n) => mine(n)[0].midi !== 72));
  check('↑ moves both of its notes a step', now.every((n, i) => n.midi === (i % 2 ? 76 : 74) && Math.abs(n.start - mine(before)[i].start) < 1e-6) && (await trills()).length === 2);
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(200);
  now = mine(await when((n) => mine(n)[0].start > mine(before)[0].start + 0.05));
  const by = now[0].start - mine(before)[0].start;
  check('→ moves it whole, at its speed', now.length === 20 && now.every((n, i) => Math.abs(n.start - mine(before)[i].start - by) < 1e-4) && Math.abs(by - q / 4) < 0.01 && (await trills()).length === 2, { by });
  await page.screenshot({ path: path.join(shots, 'trill-edited.png') });
  for (let i = 0; i < 2; i++) await page.keyboard.press('Control+z');
  const back = await when((n) => JSON.stringify(n) === JSON.stringify(before));
  check('Ctrl+Z brings the song back', JSON.stringify(back) === JSON.stringify(before));
  await page.getByRole('button', { name: /Export/ }).last().click();
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('menuitem', { name: /MusicXML/ }).click()]);
  const xml = fs.readFileSync(await dl.path(), 'utf8');
  const count = (re) => (xml.match(re) ?? []).length;
  const found = { trills: count(/<trill-mark/g), '32nds': count(/<type>32nd</g), sixes: count(/<tuplet type="start"/g) };
  check('the MusicXML has the trills, the 32nds and the sixes', found.trills === 2 && found['32nds'] === 16 && found.sixes === 2, found);
  check('no errors', !errors.length, errors);
} finally {
  await browser.close();
  server.kill();
}
console.log(JSON.stringify({ failed, shots }));
process.exit(failed ? 1 : 0);
