/**
 * Write mode from a MIDI keyboard, end to end, in Playwright Chromium on a production build served
 * with the exact netlify.toml headers (tests/e2e/isolation.server.py). The keyboard is a fake Web MIDI
 * input put in the page before it loads (navigator.requestMIDIAccess replaced): the test plugs it in and
 * sends note-on / note-off messages through it. Only notes played here.
 *
 *   npx vite build --outDir /tmp/p2v-dist
 *   node tests/e2e/sheet-midi.mjs --dist /tmp/p2v-dist [--port 5743] [--shots DIR] [--only desktop,phone,android]
 *
 * desktop (1280×800): a new score in Write mode; MIDI access is not asked for before "MIDI keyboard" is
 *   turned on in the Write tools' MIDI menu; with no keyboard it says "No MIDI keyboard found", plugging
 *   one in shows its name (menu and status line "MIDI: <name>"); keys write their exact pitches at the
 *   cursor with the chosen length and velocity; keys pressed together, or while one is held, make a chord
 *   at one position; one undo takes a whole chord back; the sustain pedal writes nothing; Auto hand (split
 *   at middle C) writes low keys in the left hand and high keys in the right, each at its own cursor, a
 *   two-hand chord being one undo step; Play sound off keeps the Studio's piano quiet; the settings are
 *   remembered; Help says real-time recording is coming later.
 * phone (iPhone 14, touch, no Web MIDI as in Safari): no MIDI button in the Write dock, Help says the
 *   browser can't use a MIDI keyboard.
 * android (Pixel 7, Chrome with Web MIDI): the Write dock's MIDI panel turns the keyboard on; a chord is
 *   written from it.
 * Every page: no console errors and no CSP violations. Screenshots: m-*.png in --shots.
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
const port = Number(opt('port', '5743'));
const shots = opt('shots', fs.mkdtempSync(path.join(os.tmpdir(), 'p2v-sheet-midi-')));
const only = new Set((opt('only', 'desktop,phone,android') ?? '').split(','));
if (!dist || !fs.existsSync(path.join(dist, 'index.html'))) {
  console.error('usage: node tests/e2e/sheet-midi.mjs --dist BUILD_DIR [--port N] [--shots DIR] [--only parts]');
  process.exit(2);
}
fs.mkdirSync(shots, { recursive: true });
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

/** A fake Web MIDI keyboard: window.__midi.plug(), .on(midi, vel), .off(midi), .chord([..]), .pedal(down); __midiCalls counts requests. */
function fakeMidi() {
  window.__midiCalls = 0;
  const inputs = new Map();
  const access = { inputs, outputs: new Map(), sysexEnabled: false, onstatechange: null };
  const input = { id: 'fake-keys', name: 'Test Stage Piano', manufacturer: 'Test', type: 'input', state: 'connected', connection: 'open', onmidimessage: null };
  const send = (bytes, timeStamp = performance.now()) => input.onmidimessage?.({ data: new Uint8Array(bytes), timeStamp });
  Object.defineProperty(Navigator.prototype, 'requestMIDIAccess', {
    configurable: true,
    value: function requestMIDIAccess() {
      window.__midiCalls++;
      return Promise.resolve(access);
    },
  });
  window.__midi = {
    plug() {
      inputs.set(input.id, input);
      access.onstatechange?.({ port: input });
    },
    on: (midi, vel = 100) => send([0x90, midi, vel]),
    off: (midi) => send([0x80, midi, 0]),
    /** keys going down a few ms apart (time stamps as a keyboard sends them), then up */
    chord(midis, gapMs = 8) {
      const t = performance.now();
      midis.forEach((m, i) => send([0x90, m, 90], t + i * gapMs));
      midis.forEach((m) => send([0x80, m, 0]));
    },
    pedal: (down) => send([0xb0, 64, down ? 127 : 0]),
  };
  // count the sounds the Studio's piano starts (Play sound)
  window.__sounds = 0;
  for (const proto of [AudioBufferSourceNode.prototype, AudioScheduledSourceNode.prototype]) {
    if (!Object.prototype.hasOwnProperty.call(proto, 'start')) continue;
    const start = proto.start;
    proto.start = function (...a) {
      window.__sounds++;
      return start.apply(this, a);
    };
  }
}

async function newPage(opts = { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 }, midi = 'fake') {
  const ctx = await browser.newContext(opts);
  await ctx.addInitScript(() => {
    window.__csp = [];
    document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
  });
  if (midi === 'fake') await ctx.addInitScript(fakeMidi);
  // Safari on iPhone: no Web MIDI at all
  else await ctx.addInitScript(() => delete Navigator.prototype.requestMIDIAccess);
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text().slice(0, 300)));
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  return { ctx, page, errors };
}
const clean = async (page, errors, what) => {
  const csp = await page.evaluate(() => window.__csp);
  check(`${what}: no console errors, no CSP violations`, errors.length === 0 && csp.length === 0, { errors: errors.slice(0, 5), csp: csp.slice(0, 5) });
};

const sheetReady = (page) => page.waitForSelector('[data-testid="sheet-music"] .sheet-chunk svg', { timeout: 90000 });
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
    return el ? { hand: el.getAttribute('data-hand'), pos: Number(el.getAttribute('data-pos')) } : null;
  });
const status = (page) => page.getByTestId('sheet-status').first().innerText();
/** "R60@0+1" per note: hand, pitch, start and length in beats (♩ = 120), by start then pitch. */
const roll = (song) =>
  song.arrangements.hard.notes
    .map((n) => ({ ...n, b: Math.round(n.start * 2 * 100) / 100, l: Math.round(n.dur * 2 * 100) / 100 }))
    .sort((a, b) => a.b - b.b || a.midi - b.midi)
    .map((n) => `${n.hand}${n.midi}@${n.b}+${n.l}`);
const settings = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('pianovision-settings') ?? '{}').state?.sheet ?? {});
/** Runs MIDI in the page and waits for the song to be saved with `n` notes. */
async function play(page, id, fn, n, arg) {
  await page.evaluate(fn, arg);
  return savedWhen(page, id, (s) => s.arrangements.hard.notes.length === n);
}
const quiet = async (page) => {
  await page.getByRole('button', { name: 'Got it' }).click({ timeout: 500 }).catch(() => {});
  for (const b of await page.getByRole('button', { name: 'Dismiss' }).all()) await b.click({ timeout: 500 }).catch(() => {});
};

async function startScore(page, tapOrClick = 'click') {
  await page.goto(base + '/import?tab=write');
  await page.getByTestId('write-music').waitFor();
  await page.getByTestId('write-title').fill('Keyboard Sketch');
  await page.getByTestId('write-meter-4-4')[tapOrClick]();
  await page.getByTestId('write-tempo').fill('120');
  await page.getByTestId('write-bars').selectOption('8');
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
    const id = await startScore(page);
    await quiet(page);
    const c0 = await cursor(page);
    const calls0 = await page.evaluate(() => window.__midiCalls);
    const menu = page.getByTestId('sheet-midi-menu');
    check('Write mode is on; MIDI access is not asked for yet; the Write tools have a MIDI menu', c0?.pos === 0 && calls0 === 0 && (await menu.count()) === 1, { c0, calls0 });

    await menu.click();
    await page.getByTestId('sheet-midi-panel').waitFor();
    const offTexts = await page.getByTestId('sheet-midi-panel').innerText();
    await page.getByTestId('sheet-midi-on').check();
    await page.getByTestId('sheet-midi-device').getByText(/No MIDI keyboard found/).waitFor({ timeout: 5000 });
    const calls1 = await page.evaluate(() => window.__midiCalls);
    const st1 = await status(page);
    check('Turning on "MIDI keyboard" asks for MIDI once; with none plugged in it says so (menu and status line)', calls1 === 1 && /MIDI: no keyboard found/.test(st1) && /coming later/.test(offTexts), { calls1, st1 });
    await page.evaluate(() => window.__midi.plug());
    await page.getByTestId('sheet-midi-device').getByText('Test Stage Piano').waitFor({ timeout: 5000 });
    const st2 = await status(page);
    await page.screenshot({ path: path.join(shots, 'm-menu.png') });
    check('Plugging a keyboard in shows its name; the status line says "MIDI: Test Stage Piano"', /MIDI: Test Stage Piano/.test(st2), { st2 });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);
    check('Esc closes the MIDI menu; Write mode stays on', (await page.getByTestId('sheet-midi-panel').count()) === 0 && !!(await cursor(page)));

    // single notes: exact pitches (C♯4, then E♭4: no key-signature guess), the length chosen, the velocity
    await page.evaluate(() => {
      window.__midi.on(61, 100);
      window.__midi.off(61);
    });
    await savedWhen(page, id, (s) => s.arrangements.hard.notes.length === 1);
    await page.keyboard.press('6'); // half notes
    await page.waitForTimeout(100);
    const s1 = await play(
      page,
      id,
      () => {
        window.__midi.on(63, 64);
        window.__midi.off(63);
      },
      2,
    );
    const c1 = await cursor(page);
    const vel = s1.arrangements.hard.notes.map((n) => n.vel);
    check('Each key writes its exact pitch at the cursor with the chosen length; the cursor moves on', JSON.stringify(roll(s1)) === JSON.stringify(['R61@0+1', 'R63@1+2']) && c1?.pos === 36, { got: roll(s1), c1 });
    check('The velocity is stored', Math.abs(vel[0] - 100 / 127) < 0.01 && Math.abs(vel[1] - 64 / 127) < 0.01, { vel });

    // a chord: keys pressed together (8 ms apart) are one chord, at one position
    await page.keyboard.press('5'); // quarter notes
    const s2 = await play(page, id, () => window.__midi.chord([60, 64, 67]), 5);
    const c2 = await cursor(page);
    check('Keys pressed together make a chord at one position; the cursor moves once', JSON.stringify(roll(s2).slice(2)) === JSON.stringify(['R60@3+1', 'R64@3+1', 'R67@3+1']) && c2?.pos === 48, { got: roll(s2), c2 });
    // the sustain pedal writes nothing
    await page.evaluate(() => {
      window.__midi.pedal(true);
      window.__midi.pedal(false);
    });
    await page.waitForTimeout(400);
    const sP = await idbSong(page, id);
    check('The sustain pedal writes nothing', sP.arrangements.hard.notes.length === 5 && (await cursor(page)).pos === 48);
    // one undo takes the whole chord back; redo brings it again
    await page.keyboard.press('Control+z');
    const u1 = await savedWhen(page, id, (s) => s.arrangements.hard.notes.length === 2);
    await page.keyboard.press('Control+Shift+z');
    const r1 = await savedWhen(page, id, (s) => s.arrangements.hard.notes.length === 5);
    check('One undo takes the whole chord back (one step); redo brings it back', u1.arrangements.hard.notes.length === 2 && r1.arrangements.hard.notes.length === 5, { undo: u1.arrangements.hard.notes.length, redo: r1.arrangements.hard.notes.length });

    // a key pressed while another is held joins the chord, even late
    const s3 = await play(
      page,
      id,
      async () => {
        window.__midi.on(65);
        await new Promise((r) => setTimeout(r, 300));
        window.__midi.on(69);
        window.__midi.off(65);
        window.__midi.off(69);
        await new Promise((r) => setTimeout(r, 100));
        window.__midi.on(72);
        window.__midi.off(72);
      },
      8,
    );
    check('A key pressed while another is held joins its chord; after release the next key is a new note', JSON.stringify(roll(s3).slice(5)) === JSON.stringify(['R65@4+1', 'R69@4+1', 'R72@5+1']) && (await cursor(page)).pos === 72, { got: roll(s3).slice(5) });
    await page.screenshot({ path: path.join(shots, 'm-written.png') });

    // Auto hand: below middle C the left hand, each hand at its own cursor
    await menu.click();
    await page.getByTestId('sheet-midi-auto').check();
    const split = await page.getByTestId('sheet-midi-split').inputValue();
    await page.keyboard.press('Escape');
    const s4 = await play(page, id, () => window.__midi.chord([48, 76]), 10);
    const s5 = await play(
      page,
      id,
      () => {
        window.__midi.on(43);
        window.__midi.off(43);
      },
      11,
    );
    const cL = await cursor(page);
    const s6 = await play(
      page,
      id,
      () => {
        window.__midi.on(77);
        window.__midi.off(77);
      },
      12,
    );
    const cR = await cursor(page);
    const lh = roll(s6).filter((n) => n.startsWith('L'));
    const rh = roll(s6).filter((n) => n.startsWith('R'));
    check('Auto hand (split at middle C): low keys write the left hand from its own cursor, high keys the right hand from its own', split === '60' && JSON.stringify(lh) === JSON.stringify(['L48@0+1', 'L43@1+1']) && rh.slice(-2).join() === 'R76@6+1,R77@7+1' && cL?.hand === 'L' && cL.pos === 24 && cR?.hand === 'R' && cR.pos === 96, { split, lh, rh: rh.slice(-2), cL, cR, s4: s4.arrangements.hard.notes.length, s5: s5.arrangements.hard.notes.length });
    // undo: the last right-hand note, the lone left-hand note, then the two-hand chord in one step
    await page.keyboard.press('Control+z');
    await savedWhen(page, id, (s) => s.arrangements.hard.notes.length === 11);
    await page.keyboard.press('Control+z');
    await savedWhen(page, id, (s) => s.arrangements.hard.notes.length === 10);
    await page.keyboard.press('Control+z');
    const u2 = await savedWhen(page, id, (s) => s.arrangements.hard.notes.length === 8);
    check('Undo: one step per note, the two hands played together are one step', u2.arrangements.hard.notes.length === 8 && !u2.arrangements.hard.notes.some((n) => n.hand === 'L'), { n: u2.arrangements.hard.notes.length });

    // Play sound: the Studio's piano sounds the keys, unless it is off (a moment of playback loads its samples)
    await page.keyboard.press('Space');
    await page.waitForFunction(() => window.__sounds > 0, null, { timeout: 30000 }).catch(() => {});
    await page.keyboard.press('Space');
    await page.waitForTimeout(500);
    await page.evaluate(() => (window.__sounds = 0));
    await play(
      page,
      id,
      () => {
        window.__midi.on(79);
        window.__midi.off(79);
      },
      9,
    );
    await page.waitForTimeout(300);
    const soundOn = await page.evaluate(() => window.__sounds);
    await menu.click();
    await page.getByTestId('sheet-midi-sound').uncheck();
    await page.keyboard.press('Escape');
    await page.evaluate(() => (window.__sounds = 0));
    await play(
      page,
      id,
      () => {
        window.__midi.on(81);
        window.__midi.off(81);
      },
      10,
    );
    await page.waitForTimeout(300);
    const soundOff = await page.evaluate(() => window.__sounds);
    check('Play sound: the Studio’s piano sounds a key; with it off it stays quiet (the keyboard makes its own sound)', soundOn > 0 && soundOff === 0, { soundOn, soundOff });

    const st = await settings(page);
    check('The MIDI settings are remembered', st.midiWrite === true && st.midiAutoHand === true && st.midiSplit === 60 && st.midiSound === false, { st });

    // leaving Write mode: keys write nothing
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    await page.evaluate(() => {
      window.__midi.on(84);
      window.__midi.off(84);
    });
    await page.waitForTimeout(800);
    const sOut = await idbSong(page, id);
    check('Out of Write mode, the keyboard writes nothing', sOut.arrangements.hard.notes.length === 10 && !(await cursor(page)));

    // Help
    await page.keyboard.press('Shift+Slash');
    await page.waitForSelector('[data-testid="sheet-help-midi"]');
    const help = await page.getByTestId('sheet-help-midi').innerText();
    await page.screenshot({ path: path.join(shots, 'm-help.png') });
    await page.keyboard.press('Escape');
    check('Help explains the MIDI keyboard and says real-time recording is coming later', /Auto hand/.test(help) && /Play sound/.test(help) && /coming later/.test(help), { help: help.slice(0, 200) });
    await clean(page, errors, 'desktop');
    await ctx.close();
  }

  // ---------------------------------------------------------------- iPhone 14 (no Web MIDI)
  if (only.has('phone')) {
    const { ctx, page, errors } = await newPage({ ...devices['iPhone 14'] }, 'none');
    await startScore(page, 'tap');
    await page.getByRole('button', { name: 'Close the hint' }).tap({ timeout: 2000 }).catch(() => {});
    const writing = (await page.locator('[data-testid="sheet-edit-dock"][data-writing="true"]').count()) === 1;
    const midiBtn = await page.getByTestId('sheet-midi-menu').count();
    await page.screenshot({ path: path.join(shots, 'm-phone-write.png') });
    check('phone (no Web MIDI): the Write dock has no MIDI button', writing && midiBtn === 0, { writing, midiBtn });
    await page.getByTestId('sheet-write-done').tap();
    await page.getByTestId('sheet-help-open').first().tap();
    await page.waitForSelector('[data-testid="sheet-help-midi"]');
    const note = await page.getByTestId('sheet-help-midi-none').innerText().catch(() => '');
    await page.screenshot({ path: path.join(shots, 'm-phone-help.png') });
    check('phone: Help says this browser can’t use a MIDI keyboard', /can’t use a MIDI keyboard/.test(note), { note });
    await clean(page, errors, 'phone');
    await ctx.close();
  }
  // ---------------------------------------------------------------- Android phone (Chrome: Web MIDI)
  if (only.has('android')) {
    const { ctx, page, errors } = await newPage({ ...devices['Pixel 7'] });
    const id = await startScore(page, 'tap');
    await page.getByRole('button', { name: 'Close the hint' }).tap({ timeout: 2000 }).catch(() => {});
    await page.getByTestId('sheet-midi-menu').tap();
    await page.getByTestId('sheet-midi-on').tap();
    await page.evaluate(() => window.__midi.plug());
    await page.getByTestId('sheet-midi-device').getByText('Test Stage Piano').waitFor({ timeout: 5000 });
    await page.screenshot({ path: path.join(shots, 'm-android-panel.png') });
    await page.getByTestId('sheet-midi-close').tap();
    const s = await play(page, id, () => window.__midi.chord([60, 64]), 2);
    const st = await status(page);
    check('Android: the Write dock’s MIDI panel turns the keyboard on; a chord is written', JSON.stringify(roll(s)) === JSON.stringify(['R60@0+1', 'R64@0+1']) && /MIDI: Test Stage Piano/.test(st) && (await page.getByTestId('sheet-write-pad').count()) === 1, { got: roll(s), st });
    await clean(page, errors, 'android');
    await ctx.close();
  }
} catch (e) {
  console.error(e);
  failed = true;
} finally {
  await browser.close();
  server.kill();
}
console.log(JSON.stringify({ passed: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).length, shots }));
process.exit(failed ? 1 : 0);
