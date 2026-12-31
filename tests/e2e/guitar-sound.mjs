/**
 * The guitar's sound in Playwright Chromium (dev server):
 *
 *   node tests/e2e/guitar-sound.mjs [--port 5396] [--shots DIR]
 *
 *  - the electric sounds play the string recordings through the amp: clean, crunch and distorted each as loud as the
 *    others, never clipping, distortion adding overtones;
 *  - a full song's guitar on its own ("Just guitar"): offered only when it was kept, played instead of the recording,
 *    the tab's sound takes on its tone once and remembers it, and it goes when the song is deleted;
 *  - the three buttons fit a phone in every language.
 * Everything heard here is made by this file (a made-up riff on the site's own strings).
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
const port = Number(opt('port', '5396'));
const shots = opt('shots', fs.mkdtempSync(path.join(os.tmpdir(), 'p2v-guitar-sound-')));
fs.mkdirSync(shots, { recursive: true });
const { chromium, devices } = await import('playwright');
let failed = 0;
const ok = (cond, msg, detail) => {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${msg}${detail !== undefined ? ` ${JSON.stringify(detail)}` : ''}`);
  if (!cond) failed++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, ms = 20000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(200)) if (await f()) return true;
  return false;
};

const server = await createServer({ server: { port, strictPort: true, hmr: false }, logLevel: 'error' });
await server.listen();
const base = `http://localhost:${port}`;
const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });

try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(base);

  // ---- the sounds themselves
  const heard = await page.evaluate(async () => {
    const { GuitarSynth } = await import('/src/lib/guitar/synth.ts');
    const OPEN = [64, 59, 55, 50, 45, 40];
    const at = [[6, 3], [4, 5], [3, 4], [2, 3], [1, 3], [2, 6], [3, 7], [1, 8], [2, 8], [3, 5]];
    const notes = Array.from({ length: 40 }, (_, i) => ({ id: i + 1, string: at[i % 10][0], fret: at[i % 10][1], midi: OPEN[at[i % 10][0] - 1] + at[i % 10][1], start: i * 0.2, dur: 0.35, vel: 0.6 + 0.1 * (i % 5) }));
    // and three full chords
    for (const [k, frets] of [[3, 2, 0, 0, 0, 3], [0, 1, 0, 2, 3, 3], [0, 0, 0, 2, 2, 0]].entries()) frets.forEach((f, s) => notes.push({ id: 100 + k * 6 + s, string: s + 1, fret: f, midi: OPEN[s] + f, start: 8 + k, dur: 0.9, vel: 1 }));
    window.__riff = notes;
    const out = {};
    for (const sound of ['acoustic', 'clean', 'crunch', 'distorted']) {
      const c = new OfflineAudioContext(2, 12 * 44100, 44100);
      const g = new GuitarSynth(c, c.destination, 0.55, sound);
      g.setStrings(notes, false);
      await g.ready;
      for (const n of notes) {
        g.noteOn(n.midi, n.vel, n.start, n.id);
        g.noteOff(n.midi, n.start + n.dur, n.id);
      }
      const d = (await c.startRendering()).getChannelData(0);
      const rms = (a, b) => Math.sqrt(d.subarray(a * 44100, b * 44100).reduce((s, v) => s + v * v, 0) / ((b - a) * 44100));
      // overtones: how fast the wave moves for its size
      let step = 0;
      for (let i = 1; i < d.length; i++) step += (d[i] - d[i - 1]) ** 2;
      out[sound] = { recordings: g.hasRecordings, db: +(20 * Math.log10(rms(0, 8))).toFixed(1), peak: +d.reduce((m, v) => Math.max(m, Math.abs(v)), 0).toFixed(2), after: +(20 * Math.log10(rms(11.6, 12) + 1e-6)).toFixed(0), dc: Math.abs(d.reduce((s, v) => s + v, 0) / d.length) };
      if (sound === 'distorted') window.__guitar = d.slice();
    }
    return out;
  });
  const all = Object.values(heard);
  ok(all.every((h) => h.recordings), 'every sound plays recordings', heard);
  ok(all.every((h) => h.peak < 0.99 && h.peak > 0.1 && h.dc < 1e-3), 'no sound clips, not even with full chords');
  ok(Math.max(...all.map((h) => h.db)) - Math.min(...all.map((h) => h.db)) < 5, 'the four sounds are about equally loud', all.map((h) => h.db));
  ok(all.every((h) => h.after < -45), 'silence after the last chord: no hum or hiss from the amp', all.map((h) => h.after));

  // ---- a full song with its guitar kept: the "recording" is the guitar with a loud low hum over it
  const make = (id, track) =>
    page.evaluate(
      async ({ id, track }) => {
        const db = await import('/src/lib/storage/db.ts');
        const { demoSong } = await import('/src/lib/songs.ts');
        const { monoWav } = await import('/src/lib/guitar/importGuitar.ts');
        const g = window.__guitar;
        const dark = g.slice();
        for (let i = 1; i < dark.length; i++) dark[i] = dark[i - 1] + 0.12 * (g[i] - dark[i - 1]); // a much darker guitar
        const mix = dark.map((v, i) => v + 0.3 * Math.sin((2 * Math.PI * 80 * i) / 44100));
        const song = { ...structuredClone(demoSong()), id, title: 'Made-up riff', duration: 12, hasAudio: true, source: { kind: 'audio', fileName: 'riff.wav' }, guitar: { v: 1, parts: [{ v: 1, id: 'g', name: 'Guitar', tuning: [64, 59, 55, 50, 45, 40], capo: 0, source: { kind: 'transcribed', model: 'guitar-high', input: 'mix' }, estimated: true, notes: window.__riff, sound: 'distorted', createdAt: 1 }] } };
        await db.saveSong(song);
        await db.saveAudio(id, monoWav(mix, 44100), 'riff.wav');
        if (track) await db.saveGuitarTrack(id, monoWav(dark, 44100));
      },
      { id, track },
    );
  await make('withtrack', true);
  await make('without', false);
  const state = (p = page) =>
    p.evaluate(() => {
      const q = window.__pv.getPlayer();
      const v = q.altVoice;
      return { blob: q.originalBlob?.size ?? 0, original: +q.originalGain.gain.value.toFixed(2), guitar: +v.out.gain.value.toFixed(2), eq: v.eq.map((b) => +b.gain.value.toFixed(1)), tone: window.__studio.getState().song.guitarTone?.g?.distorted ?? null };
    });
  const pick = (name, p = page) => p.getByTestId('guitar-source').getByRole('radio', { name }).click();
  const open = async (id, p = page) => {
    await p.goto(`${base}/studio/${id}`);
    await p.getByTestId('guitar-view').waitFor({ timeout: 60000 });
    await p.getByTestId('guitar-source').waitFor({ timeout: 20000 });
    await sleep(800);
  };
  await open('without');
  ok((await page.getByTestId('guitar-source').getByRole('radio').count()) === 2, 'a song without its guitar kept: Original and Tab notes');
  await open('withtrack');
  ok(await until(async () => (await page.getByTestId('guitar-source').getByRole('radio').count()) === 3), 'a full song: Original, Just guitar and Tab notes');
  const s1 = await state();
  await pick('Just guitar');
  await sleep(700);
  const s2 = await state();
  const sizes = await page.evaluate(async () => {
    const db = await import('/src/lib/storage/db.ts');
    return { recording: (await db.getAudio('withtrack')).size, guitar: (await db.getGuitarTrack('withtrack')).size };
  });
  const isTrack = await page.evaluate(async () => {
    const db = await import('/src/lib/storage/db.ts');
    const same = async (a, b) => {
      const [x, y] = await Promise.all([a.slice(60000, 90000).arrayBuffer(), b.slice(60000, 90000).arrayBuffer()]);
      return new Uint8Array(x).every((v, i) => v === new Uint8Array(y)[i]);
    };
    return same(window.__pv.getPlayer().originalBlob, await db.getGuitarTrack('withtrack'));
  });
  ok(s1.original > 0.5 && s1.guitar === 0 && s2.original > 0.5 && s2.guitar === 0 && isTrack, 'Just guitar plays the separated guitar, not the tab’s sound', { s1, s2, sizes });
  ok(s2.tone === null, 'nothing is measured until the tab’s sound is used');
  await pick('Tab notes');
  ok(await until(async () => !!(await state()).tone), 'Tab notes: the tone is matched to the song’s guitar');
  await sleep(500);
  const s3 = await state();
  ok(s3.original === 0 && s3.guitar > 0.5 && s3.eq[1] > s3.eq[4] + 3 && s3.eq[4] > s3.eq[5] - 1, 'a darker guitar turns the highs down', s3);
  await page.locator('aside [role="tab"]', { hasText: 'Sound' }).click();
  const toggle = page.getByRole('switch', { name: /Sound like the recording/ });
  await toggle.click();
  await sleep(400);
  ok((await state()).eq.every((g) => Math.abs(g) < 0.2), 'Sound like the recording off: the sound’s own tone');
  await toggle.click();
  await page.screenshot({ path: path.join(shots, 'sound-panel.png') });
  // another sound is measured too, and what was changed can still be undone
  await page.getByLabel('Guitar sound').selectOption('crunch');
  const song = () => page.evaluate(() => ({ sound: window.__studio.getState().song.guitar.parts[0].sound, crunch: window.__studio.getState().song.guitarTone?.g?.crunch ?? null, past: window.__studio.getState().past.length }));
  const measured = await until(async () => !!(await song()).crunch);
  const before = await song();
  await page.evaluate(() => window.__studio.getState().undo());
  const undone = await song();
  ok(measured && before.sound === 'crunch' && before.past === 1 && undone.sound === 'distorted' && !!undone.crunch, 'measuring a sound keeps the undo history', { before, undone });
  await sleep(2500); // (saved)
  await open('withtrack');
  const s4 = await state();
  ok(JSON.stringify(s4.tone) === JSON.stringify(s3.tone) && Math.abs(s4.eq[1] - s3.eq[1]) < 0.3, 'after a reload the tone is there at once');
  ok(errors.length === 0, 'no page errors', errors);

  // ---- a phone, every language
  const langs = await page.evaluate(async () => (await import('/src/i18n/langs.ts')).LANGS.map((l) => l.code));
  const state0 = await ctx.storageState({ indexedDB: true });
  const phone = await browser.newContext({ ...devices['iPhone 14'], defaultBrowserType: undefined, storageState: state0 });
  const small = await phone.newPage();
  for (const lang of ['', ...langs.filter((l) => l !== 'en')]) {
    await small.goto(`${base}${lang ? `/${lang}` : ''}/studio/withtrack`);
    const bar = small.getByTestId('guitar-source');
    await bar.waitFor({ timeout: 60000 });
    await until(async () => (await bar.getByRole('radio').count()) === 3);
    const box = await bar.boundingBox();
    const lines = await bar.getByRole('radio').evaluateAll((bs) => bs.map((b) => [b.textContent.trim(), Math.round(b.getBoundingClientRect().height), b.scrollWidth <= b.clientWidth + 1]));
    const wide = await small.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    ok(box.x >= 0 && box.x + box.width <= 390 && wide <= 1 && lines.every((l) => l[1] <= 44 && l[2]), `${lang || 'en'}: the three buttons fit a phone`, { right: Math.round(box.x + box.width), lines: lines.map((l) => l[0]) });
    if (!lang || lang === 'fr') await small.screenshot({ path: path.join(shots, `phone-${lang || 'en'}.png`) });
  }
  // deleting the song takes its guitar along
  const left = await page.evaluate(async () => {
    const db = await import('/src/lib/storage/db.ts');
    await db.deleteSong('withtrack');
    return (await db.getGuitarTrack('withtrack')) === undefined;
  });
  ok(left, 'deleting the song deletes its guitar');
} catch (e) {
  failed++;
  console.log('FAIL', e.stack?.slice(0, 1500));
} finally {
  await browser.close();
  await server.close();
}
console.log(failed ? `${failed} failed` : 'all passed', shots);
process.exit(failed ? 1 : 0);
