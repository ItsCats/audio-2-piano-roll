/**
 * Importing a guitar video that shows a tab (lib/guitar/video) in Playwright Chromium, dev server:
 *
 *   node tests/e2e/guitar-video-tab.mjs [--port 5394] [--shots DIR]
 *
 * The videos are made in the browser from our own test riff (tests/e2e/tabVideo.ts):
 *  - pages with a playing line that runs late, light on dark over a moving picture with a guitar neck in it, tuned half a step down:
 *    strings, frets and times are right and the tuning is found by listening;
 *  - the same with bows, a slide, a bend and vibrato written over it: each on its note, drawn in both looks;
 *  - a scrolling tab, dark on light, standard tuning;
 *  - a video without a tab, only a guitar neck: the notes come from the sound, as before, and the song says so;
 *  - the switch "Read the tab shown in a video" turned off.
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
const port = Number(opt('port', '5394'));
const shots = opt('shots', fs.mkdtempSync(path.join(os.tmpdir(), 'p2v-tabvideo-')));
fs.mkdirSync(shots, { recursive: true });
const { chromium } = await import('playwright');
let failed = 0;
const ok = (cond, msg, detail) => {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${msg}${detail !== undefined ? ` ${JSON.stringify(detail)}` : ''}`);
  if (!cond) failed++;
};
const server = await createServer({ server: { port, strictPort: true, fs: { allow: [process.cwd(), fs.realpathSync('node_modules')] } }, logLevel: 'error' });
await server.listen();
const base = `http://localhost:${port}`;
const { CLIP_NOTES } = await server.ssrLoadModule('/tests/guitar/clip.ts');
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await (await browser.newContext({ viewport: { width: 1280, height: 860 } })).newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));

const make = async (look) =>
  Buffer.from(
    await page.evaluate(async (l) => {
      const { makeTabVideo } = await import('/tests/e2e/tabVideo.ts');
      const b = await makeTabVideo(l);
      let s = '';
      for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode(...b.subarray(i, i + 32768));
      return btoa(s);
    }, look),
    'base64',
  );

async function importVideo(name, buffer, readTab = true) {
  await page.goto(`${base}/import`);
  await page.getByRole('radio', { name: 'Guitar', exact: true }).click();
  await page.getByRole('radio', { name: 'Guitar only' }).click();
  await page.getByRole('radio', { name: 'High accuracy' }).click();
  const sw = page.getByTestId('guitar-read-tab').getByRole('switch');
  if ((await sw.getAttribute('aria-checked')) !== String(readTab)) await sw.click();
  if (readTab) await page.screenshot({ path: path.join(shots, 'import.png') });
  await page.locator('[role="button"] input[type="file"]').first().setInputFiles({ name, mimeType: 'video/webm', buffer });
  const said = page.getByText('Reading the tab in the video').first().waitFor({ timeout: 60000 }).then(() => true, () => false);
  await page.waitForURL(/\/studio\/[^/]+$/, { timeout: 240000 });
  await page.getByTestId('guitar-view').waitFor({ timeout: 30000 });
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(shots, `${name}.png`) });
  const song = await page.evaluate(() => {
    const s = window.__studio.getState().song;
    return { part: s.guitar.parts[0], warnings: s.transcription.warnings };
  });
  return { ...song, said: await Promise.race([said, new Promise((r) => setTimeout(() => r(false), 100))]) };
}
/** share of the riff that is there: string, fret and time; and notes that are not in it */
const score = (notes, down) => {
  const used = new Set();
  let right = 0;
  for (const n of CLIP_NOTES) {
    const i = notes.findIndex((m, k) => !used.has(k) && m.string === n.string && m.fret === n.fret + down && Math.abs(m.start - n.start) < 0.12);
    if (i >= 0) {
      used.add(i);
      right++;
    }
  }
  return { found: Math.round((right / CLIP_NOTES.length) * 100) / 100, extra: notes.length - used.size };
};

try {
  await page.goto(`${base}/import`);
  {
    const r = await importVideo('pages.webm', await make({ kind: 'pages', down: 1, neck: true }));
    const s = score(r.part.notes, 1);
    ok(r.part.source.tab === 'video' && s.found >= 0.95 && s.extra <= 1, 'pages with a playing line: strings, frets and times are right', { ...s, source: r.part.source });
    ok(r.part.tuning.join() === '63,58,54,49,44,39' && r.part.capo === 0, 'the tuning (half a step down) is found by listening', r.part.tuning);
    ok(r.warnings.some((w) => w.includes('Half step down (Eb)')), 'the song says so', r.warnings);
    ok((await page.getByTestId('guitar-part-source').textContent()).includes('read from the tab in your video'), 'the Guitar panel says where the tab came from');
    ok(r.said, 'the import says “Reading the tab in the video”');
  }
  {
    const r = await importVideo('marks.webm', await make({ kind: 'pages', marks: true }));
    const s = score(r.part.notes, 0);
    ok(s.found >= 0.95 && s.extra <= 1, 'a tab with marks: strings, frets and times are right', s);
    const how = (n) => [n.from, n.vibrato && 'vibrato', n.bend && `bend ${n.bend.amount}`].filter(Boolean).join();
    const got = r.part.notes.filter((n) => how(n)).map((n) => `${n.string}-${n.fret} ${how(n)}`);
    const want = ['5-2 hammer', '3-7 slide', '2-8 vibrato', '2-5 pull', '3-7 bend 2', '1-10 hammer'];
    ok(JSON.stringify(got) === JSON.stringify(want), 'hammer-ons, a pull-off, a slide, a bend and vibrato are read, on their notes', got);
    for (const look of ['Guitar neck', 'Printed tab']) {
      await page.getByRole('radio', { name: look }).click();
      await page.evaluate(() => window.__pv.getPlayer().seek(2.2));
      await page.waitForTimeout(400);
      await page.screenshot({ path: path.join(shots, `marks-${look.split(' ')[0]}.png`) });
      ok((await page.getByTestId('guitar-view').textContent()).includes('Now: A string, fret 2, hammer-on'), `${look}: in words too`);
    }
    // the card of a note: the hammer-on is on, and can be taken off
    const view = page.getByTestId('guitar-view').locator('canvas').first();
    const [hitX, pps, y0, gap] = (await view.getAttribute('data-layout')).split(',').map(Number);
    const note = r.part.notes.find((n) => n.string === 5 && n.fret === 2 && n.from);
    await view.click({ position: { x: hitX + (note.start - 2.2) * pps, y: y0 + 4 * gap } });
    const played = page.getByTestId('guitar-played');
    ok((await played.getByRole('button', { pressed: true }).allTextContents()).join() === 'Hammer-on', 'the note card says how it is played', await played.getByRole('button').allTextContents());
    await page.screenshot({ path: path.join(shots, 'marks-card.png') });
    await played.getByRole('button', { name: 'Picked' }).click();
    const after = await page.evaluate((id) => window.__studio.getState().song.guitar.parts[0].notes.find((n) => n.id === id), note.id);
    ok(after.from === undefined && !after.how?.legato && (await played.getByRole('button', { pressed: true }).allTextContents()).join() === 'Picked', 'and changes it', after);
  }
  {
    const r = await importVideo('scroll.webm', await make({ kind: 'scroll', dark: false, font: '19px serif' }));
    const s = score(r.part.notes, 0);
    ok(r.part.source.tab === 'video' && s.found >= 0.95 && s.extra <= 1, 'a scrolling tab: strings, frets and times are right', s);
    ok(r.part.tuning.join() === '64,59,55,50,45,40', 'standard tuning', r.part.tuning);
  }
  {
    const r = await importVideo('plain.webm', await make({ kind: 'none', neck: true }));
    ok(r.part.source.tab === undefined && r.part.notes.length > 20 && r.warnings.some((w) => /^No tab was found/.test(w)), 'a video without a tab: from the sound, and the song says so', { notes: r.part.notes.length, warnings: r.warnings });
  }
  {
    const r = await importVideo('off.webm', await make({ kind: 'pages', down: 1 }), false);
    ok(r.part.source.tab === undefined && r.part.tuning.join() === '64,59,55,50,45,40', 'switched off: the picture is not looked at', r.part.source);
  }
  ok(errors.length === 0, 'no page errors', errors);
} catch (e) {
  ok(false, `stopped: ${e.message.slice(0, 400)}`);
  await page.screenshot({ path: path.join(shots, 'stopped.png') }).catch(() => {});
} finally {
  await browser.close();
  await server.close();
}
console.log(`${failed ? `${failed} failed` : 'all passed'}; screenshots in ${shots}`);
process.exit(failed ? 1 : 0);
