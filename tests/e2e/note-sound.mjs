/**
 * A note's own sustain and reverb in Playwright Chromium, dev server:
 *
 *   node tests/e2e/note-sound.mjs [--port 5392] [--shots DIR]
 *
 * Edit mode, desktop and phone: pick notes (all, or from A to B), choose a sustain and a reverb, undo, still there
 * after a reload; then the sound itself, rendered with the real piano: how loud it is after the key is let go.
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
const port = Number(opt('port', '5392'));
const shots = opt('shots', fs.mkdtempSync(path.join(os.tmpdir(), 'p2v-notesound-')));
fs.mkdirSync(shots, { recursive: true });
const { chromium, devices } = await import('playwright');
let failed = 0;
const ok = (cond, msg, detail) => {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${msg}${detail !== undefined ? ` ${JSON.stringify(detail)}` : ''}`);
  if (!cond) failed++;
};
const server = await createServer({ server: { port, strictPort: true, hmr: false }, logLevel: 'error' });
await server.listen();
const base = `http://localhost:${port}`;
const browser = await chromium.launch();
const errors = [];
const { defaultBrowserType: _d, ...phone } = devices['iPhone 14 Pro'];

try {
  for (const [name, ctx] of [['desktop', { viewport: { width: 1280, height: 760 } }], ['phone', phone]]) {
    const page = await (await browser.newContext(ctx)).newPage();
    page.setDefaultTimeout(15000);
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/api/**', (r) => r.fulfill({ status: 204 }));
    await page.goto(`${base}/studio`);
    await page.getByRole('button', { name: /Demo/ }).first().click();
    await page.waitForURL(/\/studio\/[^/]+$/);
    await page.waitForFunction(() => window.__studio?.getState().song);
    await page.getByRole('button', { name: 'Edit', exact: true }).first().click();
    const counts = () =>
      page.evaluate(() => {
        const s = window.__studio.getState();
        const notes = s.song.arrangements[s.difficulty].notes;
        return { all: notes.length, picked: s.selection.size, ring: notes.filter((n) => n.ring === 1).length, reverb: notes.filter((n) => n.reverb === 0).length };
      });
    await page.getByRole('button', { name: 'Select all notes' }).click();
    const all = await counts();
    ok(all.picked === all.all, `${name}: “Select all notes”`, all);
    // the loop button makes a loop of 8 s from here
    await page.getByRole('button', { name: /^Loop section/ }).click();
    await page.getByRole('button', { name: 'Select the notes from A to B' }).click();
    const some = await counts();
    ok(some.picked > 5 && some.picked < some.all, `${name}: with a loop, only the notes from A to B`, some);
    await page.getByTestId('note-ring').selectOption({ label: 'Rings 1 second' });
    await page.getByTestId('note-reverb').selectOption({ label: 'No reverb' });
    await page.screenshot({ path: path.join(shots, `${name}.png`) });
    const set = await counts();
    ok(set.ring === some.picked && set.reverb === some.picked && some.picked > 0, `${name}: sustain and reverb go to the picked notes only`, set);
    const bar = await page.getByTestId('note-reverb').boundingBox();
    const ring = await page.getByTestId('note-ring').boundingBox();
    ok(Math.abs(bar.y - ring.y) < 4 && bar.x + bar.width <= page.viewportSize().width, `${name}: both fit side by side`);
    await page.getByRole('button', { name: 'Undo (Ctrl+Z)' }).click();
    const undone = await counts();
    ok(undone.reverb === 0 && undone.ring === some.picked, `${name}: undo takes back one step`, undone);
    await page.waitForTimeout(1500); // the Studio saves 0.6 s after an edit
    await page.reload();
    await page.waitForFunction(() => window.__studio?.getState().song);
    ok((await counts()).ring === some.picked, `${name}: saved with the song`);
    if (name === 'phone') continue;
    const sound = await page.evaluate(async () => {
      const { renderOffline } = await import('/src/lib/audio/offlineRender.ts');
      const { DEFAULT_AUDIO_SETTINGS } = await import('/src/lib/audio/types.ts');
      /** dB at 0.75 s and 1.95 s after the key was let go (at 0.45 s); the pedal is down for 3 s */
      const play = async (extra, pedal, reverbType) => {
        const buf = await renderOffline({
          notes: [{ id: 1, midi: 60, start: 0.05, dur: 0.4, vel: 0.7, hand: 'R', ...extra }],
          pedal: pedal ? [{ start: 0, end: 3 }] : [],
          settings: { ...DEFAULT_AUDIO_SETTINGS, mechanicalNoise: false, reverbType, reverbMix: 0.4 },
          start: 0, end: 4, rate: 1, tail: 1, sampleRate: 44100,
        });
        const d = buf.getChannelData(0);
        return [1.2, 2.4].map((t) => {
          let e = 0;
          for (let i = Math.floor(t * 44100), k = 0; k < 3528; k++) e += d[i + k] ** 2;
          return Math.round(10 * Math.log10(e / 3528 + 1e-12));
        });
      };
      return {
        pedal: await play({}, true, 'off'), stops: await play({ ring: 0 }, true, 'off'), plain: await play({}, false, 'off'), rings: await play({ ring: 1 }, false, 'off'),
        hall: await play({}, false, 'hall'), none: await play({ reverb: 0 }, false, 'hall'), more: await play({ reverb: 2 }, false, 'hall'),
      };
    });
    ok(sound.pedal[0] > -55 && sound.stops[0] < -80 && Math.abs(sound.stops[0] - sound.plain[0]) < 3, '“Stops with the key”: silent although the pedal is down', sound);
    ok(sound.rings[0] > -55 && sound.rings[1] < -90, '“Rings 1 second”: still there after 0.8 s without a pedal, gone after 2 s');
    ok(sound.none[0] < sound.hall[0] - 25 && Math.abs(sound.more[0] - sound.hall[0] - 6) <= 1, 'no reverb: dry; more reverb: twice as much (6 dB)');
  }
  ok(errors.length === 0, 'no page errors', errors);
} catch (e) {
  ok(false, `stopped: ${e.message.slice(0, 400)}`);
} finally {
  await browser.close();
  await server.close();
}
console.log(`${failed ? `${failed} failed` : 'all passed'}; screenshots in ${shots}`);
process.exit(failed ? 1 : 0);
