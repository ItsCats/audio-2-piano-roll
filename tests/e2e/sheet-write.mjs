/**
 * "Write music", end to end, in Playwright Chromium on a production build served with the exact
 * netlify.toml headers (tests/e2e/isolation.server.py). Only music typed here (a made-up tune).
 *
 *   npx vite build --outDir /tmp/p2v-dist
 *   node tests/e2e/sheet-write.mjs --dist /tmp/p2v-dist [--port 5741] [--shots DIR] [--only desktop,phone]
 *
 * desktop (1280×800): Import → Write music (3/4, D major, ♩ = 90, 8 bars) → Start writing opens the
 *   Studio on Hard, in the sheet music, Edit and Write mode on, the cursor at bar 1 (right hand);
 *   letters and length keys write a tune (a chord with Shift, a rest with 0), Tab moves to the left
 *   hand, Backspace takes back the last note; the notes are in the sheet, the song (seconds at 90 BPM)
 *   and the MusicXML download (pitches, durations); a click on a note moves the cursor after it; a
 *   click on the staff writes a note there; the cursor reaching the last bar adds bars; reload keeps
 *   everything; Easy has notes made from Hard; the Library card says "Written".
 * phone (iPhone 14, touch): the Write music tab fits, a score starts, and a tap on the staff places a
 *   note.
 * Every page: no console errors and no CSP violations. Screenshots: w-*.png in --shots.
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
const port = Number(opt('port', '5741'));
const shots = opt('shots', fs.mkdtempSync(path.join(os.tmpdir(), 'p2v-sheet-write-')));
const only = new Set((opt('only', 'desktop,phone') ?? '').split(','));
if (!dist || !fs.existsSync(path.join(dist, 'index.html'))) {
  console.error('usage: node tests/e2e/sheet-write.mjs --dist BUILD_DIR [--port N] [--shots DIR] [--only parts]');
  process.exit(2);
}
fs.mkdirSync(shots, { recursive: true });
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'p2v-sheet-write-work-'));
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
const headOf = (page, ids) =>
  page.evaluate((ids) => {
    const el = [...document.querySelectorAll('[data-note-ids]')].find((e) => e.getAttribute('data-note-ids') === ids);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { ids, x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }, ids);
/** Note ids on drawn noteheads (the heads of a chord can carry one id: a lower bound). */
const headCount = (page) => page.evaluate(() => new Set([...document.querySelectorAll('[data-note-ids]')].flatMap((e) => (e.getAttribute('data-note-ids') || '').split(',').filter(Boolean))).size);
const cursor = (page) =>
  page.evaluate(() => {
    const el = document.querySelector('[data-testid="sheet-write-cursor"]');
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { hand: el.getAttribute('data-hand'), pos: Number(el.getAttribute('data-pos')), x: r.left + r.width / 2, top: r.top, bottom: r.bottom, w: r.width, h: r.height };
  });
const status = (page) => page.getByTestId('sheet-status').first().innerText();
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
/** "F#5:12" for each pitched note, in file order (measure by measure, treble staff then bass). */
const xmlNotes = (xml) =>
  [...xml.matchAll(/<note>(?:(?!<\/note>)[\s\S])*?<pitch><step>([A-G])<\/step>(?:<alter>(-?\d)<\/alter>)?<octave>(\d)<\/octave><\/pitch><duration>(\d+)<\/duration>/g)].map(
    (m) => `${m[1]}${m[2] === '1' ? '#' : m[2] === '-1' ? 'b' : ''}${m[3]}:${m[4]}`,
  );
async function quiet(page) {
  await page.getByRole('button', { name: 'Got it' }).click({ timeout: 500 }).catch(() => {});
  for (const b of await page.getByRole('button', { name: 'Dismiss' }).all()) await b.click({ timeout: 500 }).catch(() => {});
  await page.waitForTimeout(200);
}
const roll = (song) =>
  song.arrangements.hard.notes
    .map((n) => ({ midi: n.midi, start: n.start, dur: n.dur, hand: n.hand }))
    .sort((a, b) => a.start - b.start || a.midi - b.midi);
const overflowX = (page) => page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);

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

try {
  // ---------------------------------------------------------------- desktop
  if (only.has('desktop')) {
    const { ctx, page, errors } = await newPage();
    await page.goto(base + '/');
    await page.getByRole('button', { name: /Write music/ }).first().click();
    await page.getByTestId('write-music').waitFor();
    check('Home: "Write music" opens the Write music tab', new URL(page.url()).search === '?tab=write');
    const tab = page.getByRole('tab', { name: /Write music/ });
    check('Import: the "Write music" tab is open, with a NEW badge', (await tab.getAttribute('aria-selected')) === 'true' && /NEW/.test(await tab.innerText()));
    const midiLink = await page.getByRole('link', { name: /Start from a MIDI or MusicXML file instead/ }).getAttribute('href');
    check('Import: a link to start from a MIDI or MusicXML file instead', midiLink === '/import?tab=midi');
    // the form: 3/4, D major, 90, 8 bars
    await page.getByTestId('write-title').fill('Little Waltz in D');
    await page.getByTestId('write-composer').fill('Test Writer');
    await page.getByTestId('write-meter-3-4').click();
    await page.getByTestId('write-key').selectOption('2:major');
    await page.getByTestId('write-tempo').fill('90');
    await page.getByTestId('write-bars').selectOption('8');
    const pickups = await page.locator('[data-testid^="write-pickup-"]').count();
    const form = await page.getByTestId('write-music').innerText();
    await page.screenshot({ path: path.join(shots, 'w-form.png'), fullPage: true });
    check('Form: 3/4 offers pickups of none, 1 and 2 beats; the tempo shows its word', pickups === 3 && /Andante|Moderato/.test(form), { pickups });
    await page.getByTestId('write-start').click();
    await page.waitForURL(/\/studio\/.+/, { timeout: 60000 });
    await sheetReady(page);
    await page.waitForTimeout(900);
    const id = songId(page);

    const hardOn = (await page.getByRole('radio', { name: /^hard/i }).getAttribute('aria-checked')) === 'true';
    const sheetOn = (await page.getByRole('radio', { name: /Sheet music/ }).first().getAttribute('aria-checked')) === 'true';
    const bar = (await page.locator('[data-testid="sheet-edit-bar"]').count()) === 1;
    const c0 = await cursor(page);
    const st0 = await status(page);
    const badge = (await page.locator('header').getByText('Written', { exact: true }).count()) === 1;
    await page.screenshot({ path: path.join(shots, 'w-start.png') });
    check('Start writing: the Studio opens on Hard, in the sheet music, Edit and Write on', hardOn && sheetOn && bar && !!c0, { hardOn, sheetOn, bar });
    check('The cursor is at bar 1 in the right hand; the status says what comes next', c0?.hand === 'R' && c0?.pos === 0 && st0.includes('Next: quarter note · right hand · bar 1, beat 1 · type A–G'), { c0, st0 });
    check('The header says "Written"', badge);
    const s0 = await idbSong(page, id);
    check('The song is saved: no notes, 3/4, D major, 90 BPM, 8 bars', s0?.arrangements.hard.notes.length === 0 && s0.sheet?.bars === 8 && s0.sheet.grid.beatsPerBar === 3 && s0.key?.name === 'D major' && s0.tempo.bpm === 90 && s0.source.written === true, {
      bars: s0?.sheet?.bars,
      key: s0?.key?.name,
      bpm: s0?.tempo?.bpm,
    });

    // the first beat is at the left of bar 1 (not in the middle of the empty bar)
    const box = await page.locator('[data-testid="sheet-music"] .sheet-chunk svg').first().boundingBox();
    check('The cursor stands at the start of bar 1, over the treble staff', c0 && c0.x < box.x + box.width * 0.4 && c0.h > 20 && c0.w >= 2, { c0, box });

    // the tune: F♯ (quarter), G (half), A + D (chord), half rest; left hand: D (dotted half), A, then E taken back
    const keys = ['5', 'f', '6', 'g', '5', 'a', 'Shift+d', '6', '0'];
    for (const k of keys) {
      const n = await drawnCount(page);
      await page.keyboard.press(k);
      if (/^[a-g]$|Shift|^0$/.test(k)) await redrawn(page, n).catch(() => {});
    }
    const cR = await cursor(page);
    const stR = await status(page);
    await page.keyboard.press('Tab');
    await page.waitForTimeout(200);
    const cL = await cursor(page);
    const stL = await status(page);
    check('Right hand: the cursor ends after the rest (bar 3); Tab moves to the left hand at bar 1', cR?.pos === 72 && cR.hand === 'R' && /bar 3, beat 1/.test(stR) && cL?.hand === 'L' && cL.pos === 0 && /left hand · bar 1, beat 1/.test(stL) && cL.top > cR.top + 20, { cR, stR, cL, stL });
    for (const k of ['6', '.', 'd', 'a', 'e']) {
      const n = await drawnCount(page);
      await page.keyboard.press(k);
      if (/^[a-g]$/.test(k)) await redrawn(page, n);
    }
    const before = (await savedWhen(page, id, (s) => s.arrangements.hard.notes.length === 7)).arrangements.hard.notes.length;
    const drawn7 = await headCount(page);
    await edit(page, () => page.keyboard.press('Backspace'));
    const after = (await savedWhen(page, id, (s) => s.arrangements.hard.notes.length === 6)).arrangements.hard.notes.length;
    const drawn6 = await headCount(page);
    const cB = await cursor(page);
    await quiet(page);
    await page.screenshot({ path: path.join(shots, 'w-written.png') });
    check('Backspace takes back the last note and steps the cursor back', before === 7 && after === 6 && drawn6 === drawn7 - 1 && cB?.pos === 72, { before, after, drawn7, drawn6, cB });

    const sec = 60 / 90;
    const want = [
      { midi: 50, start: 0, dur: 3, hand: 'L' },
      { midi: 78, start: 0, dur: 1, hand: 'R' },
      { midi: 79, start: 1, dur: 2, hand: 'R' },
      { midi: 45, start: 3, dur: 3, hand: 'L' },
      { midi: 81, start: 3, dur: 1, hand: 'R' },
      { midi: 86, start: 3, dur: 1, hand: 'R' },
    ];
    const s1 = await savedWhen(page, id, (s) => s.arrangements.hard.notes.length === 6);
    const got = roll(s1);
    const near = (a, b) => Math.abs(a - b) < 1e-3;
    const same = got.length === want.length && got.every((n, i) => n.midi === want[i].midi && n.hand === want[i].hand && near(n.start, want[i].start * sec) && near(n.dur, want[i].dur * sec));
    check('The song has the written notes at 90 BPM (the piano roll plays these)', same, { got: got.map((n) => `${n.hand}${n.midi}@${n.start.toFixed(3)}+${n.dur.toFixed(3)}`) });

    const xml = await musicXml(page);
    const notes = xmlNotes(xml);
    check(
      'MusicXML: D major, 3/4, ♩ = 90, the pitches and lengths written, the half rest',
      JSON.stringify(notes) === JSON.stringify(['F#5:12', 'G5:24', 'D3:36', 'A5:12', 'D6:12', 'A2:36']) &&
        xml.includes('<fifths>2</fifths>') &&
        xml.includes('<beats>3</beats><beat-type>4</beat-type>') &&
        /<per-minute>90<\/per-minute>/.test(xml) &&
        /<note><rest\/><duration>24<\/duration><voice>1<\/voice>/.test(xml) &&
        xml.includes('Little Waltz in D'),
      { notes },
    );
    await quiet(page);

    // a click on a note: the cursor goes after it (that hand); a click on the staff writes there
    const fs1 = s1.arrangements.hard.notes.find((n) => n.midi === 78);
    const h = await headOf(page, String(fs1.id));
    await page.mouse.click(h.x, h.y);
    await page.waitForTimeout(250);
    const cN = await cursor(page);
    check('A click on a note selects it and moves the cursor to its end', cN?.hand === 'R' && cN.pos === 12, { cN });
    // bar 4 (empty): click the treble staff a little after the bar line
    await page.keyboard.press('5');
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(200);
    const r0 = await cursor(page);
    for (let i = 0; i < 10 && (await cursor(page)).pos < 108; i++) await page.keyboard.press('Shift+ArrowRight');
    const c4 = await cursor(page);
    check('→ moves the cursor by the length; Shift+→ to the next bar line', r0?.pos === 24 && c4?.pos === 108, { r0, c4 });
    const clickX = c4.x + 1;
    const clickY = c4.top + (c4.bottom - c4.top) * 0.45;
    const count0 = (await idbSong(page, id)).arrangements.hard.notes.length;
    await edit(page, () => page.mouse.click(clickX, clickY));
    const s2 = await savedWhen(page, id, (s) => s.arrangements.hard.notes.length === count0 + 1);
    const added = s2.arrangements.hard.notes.find((n) => !s1.arrangements.hard.notes.some((o) => o.id === n.id));
    const cC = await cursor(page);
    check('A click on the staff of an empty bar writes a quarter there, at beat 1; the cursor moves after it', !!added && added.hand === 'R' && near(added.start, 9 * sec) && near(added.dur, sec) && cC?.pos === 120, {
      added,
      cC,
    });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(150);
    await page.keyboard.press('n');
    await page.waitForTimeout(150);

    // bars grow: walk to the last bar and write there
    for (let i = 0; i < 10 && (await cursor(page)).pos < 7 * 36 + 0; i++) await page.keyboard.press('Shift+ArrowRight');
    const cLast = await cursor(page);
    await edit(page, () => page.keyboard.press('c'));
    const s3 = await savedWhen(page, id, (s) => (s.sheet?.bars ?? 0) > 8);
    check('Writing in the last bar adds 4 more bars', s3.sheet?.bars === 12, { bars: s3.sheet?.bars, cLast });
    await edit(page, () => page.keyboard.press('Control+z'));
    const s4 = await savedWhen(page, id, (s) => s.sheet?.bars === 8);
    check('Undo takes the note and the added bars back in one step', s4.sheet?.bars === 8 && s4.arrangements.hard.notes.length === count0 + 1, { bars: s4.sheet?.bars });

    // Help lists the Write keys
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);
    const writeOff = (await cursor(page)) === null;
    await page.keyboard.press('Shift+Slash');
    await page.waitForSelector('[data-testid="sheet-help"]');
    const writeRows = await page.locator('[data-testid="sheet-help-write"] kbd').count();
    await page.screenshot({ path: path.join(shots, 'w-help.png') });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);
    check('Esc leaves Write mode; Help lists the Write mode keys', writeOff && writeRows >= 10, { writeOff, writeRows });

    // reload: the notes stay
    await page.reload();
    await sheetReady(page);
    await page.waitForTimeout(800);
    const reloaded = await idbSong(page, id);
    check('Reload keeps the written notes', reloaded.arrangements.hard.notes.length === count0 + 1 && (await headCount(page)) >= count0, { notes: reloaded.arrangements.hard.notes.length });

    // the piano roll
    await page.getByRole('radio', { name: /Piano roll/ }).click();
    await page.waitForTimeout(800);
    await quiet(page);
    await page.screenshot({ path: path.join(shots, 'w-roll.png') });
    await page.getByRole('radio', { name: /Sheet music/ }).click();
    await sheetReady(page);

    // Easy: made from what was written
    await page.getByRole('radio', { name: /^easy/i }).click();
    await page.waitForTimeout(600);
    const easy = await savedWhen(page, id, (s) => s.arrangements.easy.notes.length > 0);
    await sheetReady(page);
    await page.waitForTimeout(500);
    await page.screenshot({ path: path.join(shots, 'w-easy.png') });
    check('Easy has notes, made from Hard', easy.arrangements.easy.notes.length > 0 && (await headCount(page)) > 0, { easy: easy.arrangements.easy.notes.length });

    // Library: the card says Written
    await page.goto(base + '/library');
    await page.getByText('Little Waltz in D').first().waitFor();
    const card = page.locator('a, article, li, div').filter({ hasText: 'Little Waltz in D' }).last();
    await page.screenshot({ path: path.join(shots, 'w-library.png') });
    check('Library: the song shows as "Written"', (await page.getByText('Written', { exact: true }).count()) >= 1, { card: (await card.innerText()).slice(0, 120) });
    await clean(page, errors, 'desktop');
    await ctx.close();
  }

  // ---------------------------------------------------------------- iPhone 14
  if (only.has('phone')) {
    const { ctx, page, errors } = await newPage({ ...devices['iPhone 14'] });
    await page.goto(base + '/import?tab=write');
    await page.getByTestId('write-music').waitFor();
    await page.screenshot({ path: path.join(shots, 'w-phone-form.png'), fullPage: true });
    check('phone: the Write music tab fits (no sideways scroll)', !(await overflowX(page)));
    const id = await startScore(page, { title: 'Phone Tune' }, 'tap');
    await page.getByRole('button', { name: 'Close the hint' }).tap({ timeout: 2000 }).catch(() => {});
    await page.waitForTimeout(300);
    const c0 = await cursor(page);
    const hidden = await page.evaluate(({ x, y }) => !document.elementFromPoint(x, y)?.closest('[data-testid="sheet-music"]'), { x: c0.x + 1, y: c0.top + (c0.bottom - c0.top) * 0.45 });
    const st = await status(page);
    await page.screenshot({ path: path.join(shots, 'w-phone-start.png') });
    check('phone: the score opens in Write mode with the cursor in view; the status says to tap a key or the staff', !!c0 && !hidden && /tap a key or the staff/.test(st) && (await page.locator('[data-testid="sheet-edit-dock"][data-writing="true"]').count()) === 1, { c0, st, hidden });
    // tap the treble staff a little after the cursor (bar 1, beat 1)
    await edit(page, () => page.touchscreen.tap(c0.x + 1, c0.top + (c0.bottom - c0.top) * 0.45));
    const s = await savedWhen(page, id, (s) => s.arrangements.hard.notes.length === 1);
    const c1 = await cursor(page);
    await page.screenshot({ path: path.join(shots, 'w-phone-note.png') });
    check('phone: a tap on the staff places a note at bar 1 and moves the cursor after it', s.arrangements.hard.notes.length === 1 && s.arrangements.hard.notes[0].start < 0.01 && c1?.pos === 12, { notes: s.arrangements.hard.notes.length, c1 });
    check('phone: no sideways scroll in the Studio', !(await overflowX(page)));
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
