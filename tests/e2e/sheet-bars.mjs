/**
 * The Write mode piano and the bar tools, end to end, in Playwright Chromium on a production build
 * served with the exact netlify.toml headers (tests/e2e/isolation.server.py). Only music typed here.
 *
 *   npx vite build --outDir /tmp/p2v-dist
 *   node tests/e2e/sheet-bars.mjs --dist /tmp/p2v-dist [--port 5751] [--shots DIR] [--only desktop,phone]
 *
 * desktop (1280×800): a new 4/4 score (8 bars) opens with the piano under the sheet, in the right
 *   hand's register; clicks on keys write a phrase (Shift+click: a chord), Tab moves the piano to the
 *   left hand's register; a click on a bar number area selects bar 1, Shift+click extends to bar 2;
 *   Ctrl+C copies, Ctrl+V pastes at the cursor's bar; the Bars menu pastes to the left hand an octave
 *   down; R repeats a bar; Insert adds an empty bar, Delete takes it away, Ctrl+Z undoes each step.
 *   Checked in the saved song (bar by bar) and the MusicXML download (measures and pitches).
 * phone (iPhone 14, touch): the docked piano is shown with keys at least 44 px wide; taps write
 *   notes, the Chord toggle adds to the chord, Rest writes a rest, ⌫ takes the last note back; a long
 *   press on a bar selects it and opens the bar tools; Repeat duplicates it.
 * Every page: no console errors and no CSP violations. Screenshots: b-*.png in --shots.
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
const port = Number(opt('port', '5751'));
const shots = opt('shots', fs.mkdtempSync(path.join(os.tmpdir(), 'p2v-sheet-bars-')));
const only = new Set((opt('only', 'desktop,phone') ?? '').split(','));
if (!dist || !fs.existsSync(path.join(dist, 'index.html'))) {
  console.error('usage: node tests/e2e/sheet-bars.mjs --dist BUILD_DIR [--port N] [--shots DIR] [--only parts]');
  process.exit(2);
}
fs.mkdirSync(shots, { recursive: true });
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'p2v-sheet-bars-work-'));
const { chromium, devices } = await import('playwright');

const results = [];
let failed = false;
const check = (name, ok, info) => {
  results.push({ name, ok, info });
  failed ||= !ok;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${info !== undefined ? ' ' + JSON.stringify(info) : ''}`);
};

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
const browser = await chromium.launch();

async function newPage(opts = { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 }) {
  const ctx = await browser.newContext({ acceptDownloads: true, ...opts });
  await ctx.addInitScript(() => {
    window.__csp = [];
    document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text().slice(0, 300)));
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  return { ctx, page, errors };
}
const clean = async (page, errors, what) => {
  const csp = await page.evaluate(() => window.__csp);
  check(`${what}: crossOriginIsolated, no console errors, no CSP violations`, (await page.evaluate(() => crossOriginIsolated)) === true && errors.length === 0 && csp.length === 0, { errors: errors.slice(0, 5), csp: csp.slice(0, 5) });
};

const drawnCount = (page) => page.evaluate(() => performance.getEntriesByName('sheet:all-chunks').length + performance.getEntriesByName('sheet:edit-done').length);
const sheetReady = (page) => page.waitForSelector('[data-testid="sheet-music"] .sheet-chunk svg', { timeout: 90000 });
async function redrawn(page, before) {
  await page.waitForFunction((n) => performance.getEntriesByName('sheet:all-chunks').length + performance.getEntriesByName('sheet:edit-done').length > n, before, { timeout: 30000 });
  await page.waitForTimeout(150);
}
/** Runs an action that changes the sheet and waits for its redraw. */
async function edit(page, fn) {
  const n = await drawnCount(page);
  await fn();
  await redrawn(page, n);
}
const songId = (page) => new URL(page.url()).pathname.split('/').pop();
const idbSong = (page, id) =>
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
    id,
  );
/** Polls IndexedDB until `pred(song)` holds (saves run shortly after an edit). */
async function savedWhen(page, id, pred, ms = 8000) {
  const t0 = Date.now();
  let s;
  while (Date.now() - t0 < ms) {
    s = await idbSong(page, id);
    if (s && pred(s)) return s;
    await page.waitForTimeout(200);
  }
  return s;
}
const cursor = (page) =>
  page.evaluate(() => {
    const el = document.querySelector('[data-testid="sheet-write-cursor"]');
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { hand: el.getAttribute('data-hand'), pos: Number(el.getAttribute('data-pos')), x: r.left + r.width / 2, top: r.top, bottom: r.bottom, w: r.width, h: r.height };
  });
const status = (page) => page.getByTestId('sheet-status').first().innerText();
const barSel = (page) =>
  page.evaluate(() => {
    const el = document.querySelector('[data-testid="sheet-bar-sel"][data-from]');
    return el ? { from: Number(el.getAttribute('data-from')), to: Number(el.getAttribute('data-to')) } : null;
  });
async function download(page, action) {
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 180000 }), action()]);
  const file = path.join(work, `${Date.now()}-${dl.suggestedFilename()}`);
  await dl.saveAs(file);
  return file;
}
async function exportItem(page, label) {
  await page.getByRole('button', { name: /Export/ }).last().click();
  await page.getByRole('menuitem', { name: label }).click();
}
const musicXml = async (page) => fs.readFileSync(await download(page, () => exportItem(page, /MusicXML/)), 'utf8');
/** Per measure: its pitched notes as "C4" names, in file order. */
const xmlMeasures = (xml) =>
  [...xml.matchAll(/<measure\b[^>]*>([\s\S]*?)<\/measure>/g)].map((m) =>
    [...m[1].matchAll(/<pitch><step>([A-G])<\/step>(?:<alter>(-?\d)<\/alter>)?<octave>(\d)<\/octave><\/pitch>/g)].map((p) => `${p[1]}${p[2] === '1' ? '#' : p[2] === '-1' ? 'b' : ''}${p[3]}`),
  );
async function quiet(page) {
  await page.getByRole('button', { name: 'Got it' }).click({ timeout: 500 }).catch(() => {});
  for (const b of await page.getByRole('button', { name: 'Dismiss' }).all()) await b.click({ timeout: 500 }).catch(() => {});
  await page.waitForTimeout(200);
}
const overflowX = (page) => page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
/**
 * The song bar by bar (4/4, one tempo): "R60.1 R64.1 | L48.4" — hand, pitch and length in beats,
 * sorted; one string per bar (the song's bar count).
 */
function barsOf(song) {
  const beat = 60 / song.tempo.bpm;
  const per = song.sheet.grid.beatsPerBar;
  const out = Array.from({ length: song.sheet.bars }, () => []);
  for (const n of song.arrangements.hard.notes) {
    const b = Math.floor(n.start / beat / per + 1e-6);
    const at = n.start / beat - b * per;
    if (out[b]) out[b].push(`${n.hand}${n.midi}@${+at.toFixed(2)}+${+(n.dur / beat).toFixed(2)}`);
  }
  return out.map((b) => b.sort().join(' '));
}
/** Pins (written positions) agree with each note's seconds. */
const pinsOk = (song) => song.arrangements.hard.notes.every((n) => !n.pin || (Math.abs(n.pin.t - n.start) < 1e-6 && Math.abs(n.pin.d - n.dur) < 1e-6));

/** Fills the Write music form and starts; returns the new song's id. */
async function startScore(page, { title, meter, key, tempo, bars }, tapOrClick = 'click') {
  await page.goto(base + '/import?tab=write');
  await page.getByTestId('write-music').waitFor();
  await page.getByTestId('write-title').fill(title);
  if (meter) await page.getByTestId(`write-meter-${meter}`)[tapOrClick]();
  if (key) await page.getByTestId('write-key').selectOption(key);
  if (tempo) await page.getByTestId('write-tempo').fill(String(tempo));
  if (bars) await page.getByTestId('write-bars').selectOption(String(bars));
  await page.getByTestId('write-start')[tapOrClick]();
  await page.waitForURL(/\/studio\/.+/, { timeout: 60000 });
  await sheetReady(page);
  await page.waitForTimeout(800);
  return songId(page);
}

/** Desktop: the bar number area of the bar at x (hovered until "Select bar" shows): its box, or null. */
async function barHead(page, x, yFrom, yTo) {
  for (let y = yFrom; y <= yTo; y += 3) {
    await page.mouse.move(x, y);
    await page.waitForTimeout(30);
    const r = await page.evaluate(() => {
      const el = document.querySelector('[data-testid="sheet-bar-hover"] rect');
      if (!el) return null;
      const b = el.getBoundingClientRect();
      return { x: b.left, y: b.top, w: b.width, h: b.height };
    });
    if (r) return { ...r, clickY: y };
  }
  return null;
}

try {
  // ---------------------------------------------------------------- desktop
  if (only.has('desktop')) {
    const { ctx, page, errors } = await newPage();
    const id = await startScore(page, { title: 'Bar Tools Tune', bars: 8, tempo: 120 });
    await quiet(page);
    const piano = page.getByTestId('sheet-piano');
    const keys = page.getByTestId('sheet-piano-keys');
    const startR = Number(await keys.getAttribute('data-start'));
    const range0 = await page.getByTestId('sheet-piano-range').innerText();
    const labels = await keys.innerText();
    const toggle = await page.getByTestId('sheet-write-piano').getAttribute('aria-pressed');
    check('Write mode: the piano is under the sheet, at C4–C6 for the right hand, C keys labeled; the Piano toggle is on', (await piano.isVisible()) && startR === 60 && /C4/.test(range0) && /C4/.test(labels) && /C5/.test(labels) && toggle === 'true', { startR, range0, toggle });

    // right hand: bar 1 C E G(+C5 with Shift) F quarters; bar 2 E D halves
    const key = (m) => page.getByTestId(`sheet-piano-key-${m}`);
    const tap = async (m, shift = false) => edit(page, () => key(m).click(shift ? { modifiers: ['Shift'] } : {}));
    await tap(60);
    await tap(64);
    await tap(67);
    await tap(72, true);
    await tap(65);
    await page.keyboard.press('6');
    await tap(64);
    const kb = await key(62).boundingBox();
    const n62 = await drawnCount(page);
    await page.mouse.move(kb.x + kb.width / 2, kb.y + kb.height * 0.8);
    await page.mouse.down();
    await page.waitForTimeout(120);
    const pressed = await key(62).evaluate((el) => el.hasAttribute('data-down'));
    await page.mouse.up();
    await redrawn(page, n62);
    await page.waitForTimeout(250);
    const cR = await cursor(page);
    const sR = await savedWhen(page, id, (s) => s.arrangements.hard.notes.length === 7);
    const A = 'R60@0+1 R64@1+1 R65@3+1 R67@2+1 R72@2+1';
    const B = 'R62@2+2 R64@0+2';
    const b1 = barsOf(sR);
    check('Clicks on piano keys write the phrase at the cursor; Shift+click adds to the chord; the cursor follows', b1[0] === A && b1[1] === B && cR?.pos === 96 && pinsOk(sR), { b1: b1.slice(0, 2), cR });
    check('A pressed key shows it is down', pressed);

    // Tab: the left hand, its register (C2–C4); whole notes C3, G2
    await page.keyboard.press('Tab');
    await page.waitForTimeout(250);
    const startL = Number(await keys.getAttribute('data-start'));
    const rangeL = await page.getByTestId('sheet-piano-range').innerText();
    await page.keyboard.press('7');
    await tap(48);
    await tap(43);
    await page.getByTestId('sheet-piano-up').click();
    await page.waitForTimeout(150);
    const upL = Number(await keys.getAttribute('data-start'));
    await page.getByTestId('sheet-piano-down').click();
    await page.waitForTimeout(150);
    const sL = await savedWhen(page, id, (s) => s.arrangements.hard.notes.length === 9);
    const A0 = `L48@0+4 ${A}`;
    const B0 = `L43@0+4 ${B}`;
    const b2 = barsOf(sL);
    check('Tab moves the piano to the left hand (C2–C4); ‹ › shift it an octave; the left hand is written', startL === 36 && /C2/.test(rangeL) && upL === 48 && b2[0] === A0 && b2[1] === B0, { startL, rangeL, upL, b2: b2.slice(0, 2) });
    await page.mouse.move(10, 10);
    await quiet(page);
    await page.screenshot({ path: path.join(shots, 'b-piano.png') });

    // select bars 1–2 at the bar number area (over the treble staff)
    await page.keyboard.press('Tab');
    await page.waitForTimeout(150);
    const c1 = await cursor(page);
    const svgBox = await page.locator('[data-testid="sheet-music"] .sheet-chunk svg').first().boundingBox();
    const head1 = await barHead(page, svgBox.x + 140, c1.top - 70, c1.top + 10);
    let sel12 = null;
    let st12 = '';
    if (head1) {
      await page.mouse.click(svgBox.x + 140, head1.clickY);
      await page.waitForTimeout(150);
      const head2 = await barHead(page, head1.x + head1.w + 30, head1.clickY - 3, head1.clickY + 3);
      if (head2) {
        await page.keyboard.down('Shift');
        await page.mouse.click(head1.x + head1.w + 30, head2.clickY);
        await page.keyboard.up('Shift');
      }
      await page.waitForTimeout(250);
      sel12 = await barSel(page);
      st12 = await status(page);
    }
    await page.mouse.move(10, 10);
    await page.waitForTimeout(100);
    await page.screenshot({ path: path.join(shots, 'b-select.png') });
    check('A click on the bar number area selects bar 1; Shift+click extends to bar 2; the status lists the bar keys', !!head1 && sel12?.from === 0 && sel12.to === 1 && /Bars 1–2 selected/.test(st12) && /Ctrl\/⌘\+C/.test(st12), { head1, sel12, st12 });

    // copy; the cursor to bar 5; paste
    await page.keyboard.press('Control+c');
    await page.waitForTimeout(200);
    const copied = await page.getByText(/Copied bars 1–2/).count();
    for (let i = 0; i < 6 && (await cursor(page)).pos < 192; i++) await page.keyboard.press('Shift+ArrowRight');
    const c5 = await cursor(page);
    await edit(page, () => page.keyboard.press('Control+v'));
    const sP = await savedWhen(page, id, (s) => s.arrangements.hard.notes.length === 18);
    const b3 = barsOf(sP);
    const selP = await barSel(page);
    check('Ctrl+C copies bars 1–2; Ctrl+V pastes them at the cursor’s bar (5–6), both hands', copied >= 1 && c5?.pos === 192 && b3[4] === A0 && b3[5] === B0 && b3[2] === '' && sP.sheet.bars === 8 && selP?.from === 4 && selP.to === 5, { copied, c5, b3, selP });

    // the Bars menu: paste to the left hand an octave down, at bar 7
    for (let i = 0; i < 6 && (await cursor(page)).pos < 288; i++) await page.keyboard.press('Shift+ArrowRight');
    await page.getByTestId('sheet-bars-menu').click();
    await page.getByTestId('sheet-bars-panel').waitFor();
    await page.screenshot({ path: path.join(shots, 'b-menu.png') });
    await edit(page, () => page.getByTestId('sheet-bars-paste-left-down').click());
    const sD = await savedWhen(page, id, (s) => s.arrangements.hard.notes.length === 27);
    const b4 = barsOf(sD);
    const A1 = 'L36@0+4 L48@0+1 L52@1+1 L53@3+1 L55@2+1 L60@2+1';
    const B1 = 'L31@0+4 L50@2+2 L52@0+2';
    check('Bars menu → Paste to left hand, an octave down: bars 7–8 get both hands’ notes in the left hand, an octave lower', b4[6] === A1 && b4[7] === B1 && (await page.getByTestId('sheet-bars-panel').count()) === 0, { b7: b4[6], b8: b4[7] });

    // R repeats bar 1 (selected again): 9 bars, everything after moves a bar later
    await page.keyboard.press('Escape');
    await page.waitForTimeout(100);
    const headR = await barHead(page, svgBox.x + 140, c1.top - 70, c1.top + 10);
    if (headR) await page.mouse.click(svgBox.x + 140, headR.clickY);
    await page.waitForTimeout(150);
    const selR = await barSel(page);
    await edit(page, () => page.keyboard.press('r'));
    const sR2 = await savedWhen(page, id, (s) => s.sheet?.bars === 9);
    const b5 = barsOf(sR2);
    const wantR = [A0, A0, B0, '', '', A0, B0, A1, B1];
    check('R repeats the selected bar right after it: 9 bars, the music after moves a bar later', selR?.from === 0 && selR.to === 0 && JSON.stringify(b5) === JSON.stringify(wantR) && pinsOk(sR2), { selR, b5 });

    // Insert a bar before the selection (the copy), then delete it
    await page.getByTestId('sheet-bars-menu').click();
    await edit(page, () => page.getByTestId('sheet-bars-insert-before').click());
    const sI = await savedWhen(page, id, (s) => s.sheet?.bars === 10);
    const b6 = barsOf(sI);
    const selI = await barSel(page);
    check('Insert a bar before: an empty bar at bar 2, 10 bars, selected', JSON.stringify(b6) === JSON.stringify([A0, '', A0, B0, '', '', A0, B0, A1, B1]) && selI?.from === 1 && selI.to === 1, { b6, selI });
    await page.mouse.move(10, 10);
    await page.screenshot({ path: path.join(shots, 'b-insert.png') });
    await page.getByTestId('sheet-bars-menu').click();
    await edit(page, () => page.getByTestId('sheet-bars-delete').click());
    const sX = await savedWhen(page, id, (s) => s.sheet?.bars === 9);
    check('Delete bars: the empty bar goes and the music after moves back', JSON.stringify(barsOf(sX)) === JSON.stringify(wantR) && (await barSel(page)) === null, { b: barsOf(sX) });

    // undo: each tool is one step
    await edit(page, () => page.keyboard.press('Control+z'));
    const u1 = await savedWhen(page, id, (s) => s.sheet?.bars === 10);
    await edit(page, () => page.keyboard.press('Control+z'));
    const u2 = await savedWhen(page, id, (s) => s.sheet?.bars === 9);
    await edit(page, () => page.keyboard.press('Control+z'));
    const u3 = await savedWhen(page, id, (s) => s.sheet?.bars === 8);
    check('Ctrl+Z undoes delete, insert and repeat one step at a time', u1.sheet.bars === 10 && u2.sheet.bars === 9 && JSON.stringify(barsOf(u2)) === JSON.stringify(wantR) && JSON.stringify(barsOf(u3)) === JSON.stringify(b4), { u1: u1.sheet.bars, u2: u2.sheet.bars, u3: barsOf(u3) });
    await edit(page, () => page.keyboard.press('Control+Shift+z')).catch(() => {});
    const r1 = await savedWhen(page, id, (s) => s.sheet?.bars === 9);
    check('Redo brings the repeat back', r1.sheet.bars === 9 && JSON.stringify(barsOf(r1)) === JSON.stringify(wantR), { bars: r1.sheet.bars });

    // MusicXML: 9 measures, the right pitches per measure
    await quiet(page);
    const xml = await musicXml(page);
    const ms = xmlMeasures(xml);
    const p1 = [...ms[0]].sort().join(' ');
    const p8 = [...ms[7]].sort().join(' ');
    check(
      'MusicXML: 9 measures; bars 1 and 2 the same; bar 8 has the left hand an octave down',
      ms.length === 9 && p1 === [...ms[1]].sort().join(' ') && p1 === 'C3 C4 C5 E4 F4 G4' && p8 === 'C2 C3 C4 E3 F3 G3' && ms[3].length === 0,
      { measures: ms.length, p1, p8 },
    );
    await quiet(page);
    await page.mouse.move(10, 10);
    await page.screenshot({ path: path.join(shots, 'b-desktop.png') });

    // Help lists the bar tools
    await page.keyboard.press('Escape');
    await page.waitForTimeout(150);
    await page.keyboard.press('Shift+Slash');
    await page.waitForSelector('[data-testid="sheet-help"]');
    const help = await page.getByTestId('sheet-help').innerText();
    await page.keyboard.press('Escape');
    check('Help lists the bar tools and the piano', /bar number/i.test(help) && /Ctrl\/⌘\+C \/ X \/ V/.test(help) && /piano key/i.test(help), { help: help.slice(0, 80) });
    await clean(page, errors, 'desktop');
    await ctx.close();
  }

  // ---------------------------------------------------------------- iPhone 14
  if (only.has('phone')) {
    const { ctx, page, errors } = await newPage({ ...devices['iPhone 14'] });
    const id = await startScore(page, { title: 'Phone Bars' }, 'tap');
    await page.getByRole('button', { name: 'Close the hint' }).tap({ timeout: 2000 }).catch(() => {});
    await page.waitForTimeout(300);
    const dock = page.locator('[data-testid="sheet-edit-dock"][data-writing="true"]');
    const pad = page.getByTestId('sheet-write-pad');
    const whites = await page.evaluate(() =>
      [...document.querySelectorAll('[data-testid^="sheet-piano-key-"]')]
        .map((el) => ({ m: Number(el.getAttribute('data-midi')), r: el.getBoundingClientRect() }))
        .filter((k) => ![1, 3, 6, 8, 10].includes(k.m % 12))
        .map((k) => ({ m: k.m, w: k.r.width, bottom: k.r.bottom })),
    );
    const minW = Math.min(...whites.map((k) => k.w));
    const inView = whites.every((k) => k.bottom <= 844);
    await page.screenshot({ path: path.join(shots, 'b-phone-pad.png') });
    check('phone: the docked piano shows in Write mode, white keys at least 44 px wide, in view', (await dock.count()) === 1 && (await pad.isVisible()) && whites.length >= 7 && minW >= 44 && inView && !(await overflowX(page)), { keys: whites.length, minW, inView });

    const tapKey = (m) => edit(page, () => page.getByTestId(`sheet-piano-key-${m}`).tap());
    await tapKey(60);
    await tapKey(62);
    await page.getByTestId('sheet-write-chord').tap();
    const chordOn = await page.getByTestId('sheet-write-chord').getAttribute('aria-pressed');
    await tapKey(67);
    await page.getByTestId('sheet-write-chord').tap();
    const cRest0 = (await cursor(page)).pos;
    await page.getByTestId('sheet-write-rest').tap();
    await page.waitForTimeout(250);
    const cRest = (await cursor(page)).pos;
    await tapKey(64);
    const s4 = await savedWhen(page, id, (s) => s.arrangements.hard.notes.length === 4);
    await edit(page, () => page.getByTestId('sheet-write-back').tap());
    const s3 = await savedWhen(page, id, (s) => s.arrangements.hard.notes.length === 3);
    const c = await cursor(page);
    const want1 = 'R60@0+1 R62@1+1 R67@1+1';
    check('phone: taps on keys write notes; Chord adds the next tap to the chord; Rest writes a rest; ⌫ takes the last note back', chordOn === 'true' && cRest0 === 24 && cRest === 36 && s4.arrangements.hard.notes.length === 4 && barsOf(s3)[0] === want1 && c?.pos === 36, { chordOn, cRest0, cRest, bar1: barsOf(s3)[0], c });
    await page.screenshot({ path: path.join(shots, 'b-phone-notes.png') });

    // a long press on bar 1 selects it and opens the bar tools
    const box = await page.locator('[data-testid="sheet-music"] .sheet-chunk svg').first().boundingBox();
    const px = Math.max(box.x + 60, c.x - 30);
    const py = c.top + (c.bottom - c.top) * 0.5;
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: px, y: py }] });
    await page.waitForTimeout(800);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.waitForTimeout(300);
    let sel = await barSel(page);
    const viaPress = !!sel;
    if (!sel) {
      // the "Select bar" button does the same
      await page.getByTestId('sheet-bars-open').tap();
      await page.getByTestId('sheet-bars-select').tap();
      await page.waitForTimeout(200);
      sel = await barSel(page);
    }
    const sheetOpen = await page.getByTestId('sheet-bars-panel').isVisible();
    const notesAfter = (await idbSong(page, id)).arrangements.hard.notes.length;
    await page.screenshot({ path: path.join(shots, 'b-phone-bars.png') });
    check('phone: a long press on bar 1 selects it and opens the bar tools (no note written)', viaPress && sel?.from === 0 && sel.to === 0 && sheetOpen && notesAfter === 3, { sel, viaPress, sheetOpen, notesAfter });
    const sheetBtnH = await page.getByTestId('sheet-bars-repeat').boundingBox();
    await edit(page, () => page.getByTestId('sheet-bars-repeat').tap());
    const sRep = await savedWhen(page, id, (s) => s.sheet?.bars === 17);
    const bb = barsOf(sRep);
    await page.screenshot({ path: path.join(shots, 'b-phone-repeat.png') });
    check('phone: Repeat duplicates bar 1 into bar 2 (17 bars)', sRep.sheet.bars === 17 && bb[0] === want1 && bb[1] === want1 && bb[2] === '' && sheetBtnH.height >= 44, { bars: sRep.sheet.bars, b2: bb[1], btnH: sheetBtnH.height });
    await page.getByTestId('sheet-bars-close').tap();
    await page.waitForTimeout(200);
    check('phone: Done closes the bar tools and the piano comes back; no sideways scroll', (await pad.isVisible()) && !(await overflowX(page)));
    await clean(page, errors, 'phone');
    await ctx.close();
  }
} catch (e) {
  console.error(e);
  failed = true;
} finally {
  await browser.close();
  server.kill();
  fs.rmSync(work, { recursive: true, force: true });
}
console.log(JSON.stringify({ passed: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).length, shots }));
process.exit(failed ? 1 : 0);
