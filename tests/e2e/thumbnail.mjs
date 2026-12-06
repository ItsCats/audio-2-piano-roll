/**
 * Thumbnail maker (Studio → Export → Thumbnail) in a real browser, on the Vite dev server.
 *
 *   node tests/e2e/thumbnail.mjs [--port 5393] [--out DIR]
 *
 * For a synthetic two-hand MIDI song: opens the dialog, checks the preview shows notes and the
 * title, tries every style, the "Top" position, a picture on the left and the name line, saves the
 * JPEG and checks it is 1280×720 and under 2 MB. With --out, screenshots of the dialog (desktop and
 * phone) and of each style's preview are saved there. Also: the Bold style (Oswald), the glow in the
 * note color, and a hands video (tests/e2e/handcam-video.mjs, needs ffmpeg) under the notes.
 * Exits 1 on a failure.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServer } from 'vite';
import { chromium, devices } from 'playwright';
import { makeHandsVideo, makeNotes, QUAD } from './handcam-video.mjs';

const args = process.argv.slice(2);
const opt = (n, d) => (args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1] : d);
const port = Number(opt('port', '5393'));
const out = opt('out', null);
if (out) fs.mkdirSync(out, { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'p2v-thumb-'));

let failures = 0;
const check = (name, ok, info = '') => {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${info ? '  ' + info : ''}`);
};

/** A 20 s song: left-hand broken chords and right-hand chords that get busier in the middle. */
function midiFile() {
  const TPB = 480;
  const tick = (s) => Math.round((s / 0.5) * TPB);
  const ev = [];
  const chords = [
    [57, 60, 64],
    [53, 57, 60],
    [48, 52, 55],
    [55, 59, 62],
  ];
  for (let s = 0.5; s < 19.5; s += 0.25) {
    const c = chords[Math.floor(s / 2) % 4];
    const lh = c[Math.round(s * 4) % 3] - 12;
    ev.push({ t: tick(s), d: [0x90, lh, 80] }, { t: tick(s + 0.22), d: [0x80, lh, 0] });
    const busy = s > 8 && s < 13;
    if (busy || Math.round(s * 4) % 4 === 0) {
      for (const m of c) ev.push({ t: tick(s), d: [0x90, m + 12, 96] }, { t: tick(s + (busy ? 0.2 : 0.9)), d: [0x80, m + 12, 0] });
    }
  }
  ev.sort((a, b) => a.t - b.t || a.d[0] - b.d[0]);
  const vlq = (v) => {
    const b = [v & 0x7f];
    while ((v >>= 7)) b.unshift((v & 0x7f) | 0x80);
    return b;
  };
  const trk = [0, 0xff, 0x51, 3, 0x07, 0xa1, 0x20];
  let last = 0;
  for (const e of ev) {
    trk.push(...vlq(e.t - last), ...e.d);
    last = e.t;
  }
  trk.push(0, 0xff, 0x2f, 0);
  const th = Buffer.from([0x4d, 0x54, 0x72, 0x6b, 0, 0, 0, 0]);
  th.writeUInt32BE(trk.length, 4);
  return Buffer.concat([Buffer.from([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, TPB >> 8, TPB & 0xff]), th, Buffer.from(trk)]);
}
const midi = path.join(tmp, 'Gymnopedie No 1.mid');
fs.writeFileSync(midi, midiFile());

/** a 600×600 PNG picture (a soft color gradient) for the side picture */
async function makePicture(page) {
  const b64 = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = c.height = 600;
    const x = c.getContext('2d');
    const g = x.createLinearGradient(0, 0, 600, 600);
    g.addColorStop(0, '#3a6df0');
    g.addColorStop(1, '#f05a9c');
    x.fillStyle = g;
    x.fillRect(0, 0, 600, 600);
    x.fillStyle = 'rgba(255,255,255,0.8)';
    x.beginPath();
    x.arc(300, 260, 140, 0, Math.PI * 2);
    x.fill();
    return c.toDataURL('image/png').split(',')[1];
  });
  const f = path.join(tmp, 'picture.png');
  fs.writeFileSync(f, Buffer.from(b64, 'base64'));
  return f;
}

/** JPEG size from its SOF marker */
function jpegSize(buf) {
  let i = 2;
  while (i < buf.length) {
    if (buf[i] !== 0xff) return null;
    const m = buf[i + 1];
    const len = buf.readUInt16BE(i + 2);
    if (m >= 0xc0 && m <= 0xc3) return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) };
    i += 2 + len;
  }
  return null;
}

/** mean brightness and share of bright pixels in a part of the preview */
const stats = (page, box) =>
  page.evaluate((box) => {
    const c = document.querySelector('[data-testid=thumbnail-preview]');
    const d = c.getContext('2d').getImageData(box.x, box.y, box.w, box.h).data;
    let sum = 0;
    let bright = 0;
    for (let i = 0; i < d.length; i += 4) {
      const l = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
      sum += l;
      if (l > 200) bright++;
    }
    return { mean: sum / (d.length / 4), bright: bright / (d.length / 4) };
  }, box);

const server = await createServer({ server: { port, strictPort: true }, logLevel: 'error' });
await server.listen();
const browser = await chromium.launch();
const errors = [];
try {
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 }, acceptDownloads: true, deviceScaleFactor: out ? 2 : 1 });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`http://localhost:${port}/import?tab=audio`);
  await page.locator('input[type=file]:not([data-testid])').first().setInputFiles(midi);
  await page.waitForURL(/\/studio\/[^/]+$/, { timeout: 120000 });
  await page.locator('canvas').first().waitFor();
  await page.waitForTimeout(800);

  await page.getByRole('button', { name: 'Export', exact: true }).click();
  await page.getByRole('menuitem', { name: /Thumbnail/ }).click();
  const dlg = page.getByRole('dialog');
  await dlg.waitFor();
  await page.locator('[data-testid=thumbnail-preview]').waitFor();
  await page.waitForTimeout(1500); // fonts

  const title = await page.locator('[data-testid=thumbnail-title]').inputValue();
  check('the title starts as the song title', /gymnop/i.test(title), JSON.stringify(title));
  const moment = Number(await page.locator('[data-testid=thumbnail-moment]').inputValue());
  check('the frame starts at the busiest moment (8–13 s)', moment >= 7.5 && moment <= 13, `${moment.toFixed(2)} s`);

  const notes = await stats(page, { x: 0, y: 0, w: 1280, h: 560 });
  check('the preview shows the piano roll', notes.mean > 4, `mean ${notes.mean.toFixed(1)}`);
  const middle = await stats(page, { x: 340, y: 200, w: 600, h: 180 });
  check('the title is drawn in the middle', middle.bright > 0.01, `bright ${(middle.bright * 100).toFixed(1)}%`);

  // every style
  const chips = dlg.getByRole('group', { name: 'Style' }).getByRole('button');
  const n = await chips.count();
  check('seven styles to pick from', n === 7, String(n));
  for (let i = 0; i < n; i++) {
    const name = (await chips.nth(i).getAttribute('aria-label')).replace(' style', '');
    await chips.nth(i).click();
    await page.waitForTimeout(700);
    const s = await stats(page, { x: 240, y: 150, w: 800, h: 300 });
    check(`${name}: title visible`, s.bright > 0.004 || s.mean > 30, `bright ${(s.bright * 100).toFixed(1)}%`);
    if (out) await page.locator('[data-testid=thumbnail-preview]').screenshot({ path: path.join(out, `style-${i + 1}-${name.toLowerCase()}.png`) });
  }
  await chips.nth(0).click();

  // second line + name + top position
  await dlg.getByLabel('Second line').fill('Piano Cover');
  await dlg.getByLabel('Name at the bottom').fill('My Channel');
  await dlg.getByRole('radio', { name: 'Top' }).or(dlg.getByRole('button', { name: 'Top', exact: true })).first().click();
  await page.waitForTimeout(700);
  const top = await stats(page, { x: 240, y: 40, w: 800, h: 220 });
  const lower = await stats(page, { x: 240, y: 330, w: 800, h: 120 });
  check('"Top" puts the title near the top', top.bright > lower.bright, `top ${(top.bright * 100).toFixed(1)}% vs middle ${(lower.bright * 100).toFixed(1)}%`);
  if (out) await page.locator('[data-testid=thumbnail-preview]').screenshot({ path: path.join(out, 'top-name.png') });

  // picture on the left
  await dlg.getByRole('radio', { name: 'Left' }).or(dlg.getByRole('button', { name: 'Left', exact: true })).first().click();
  const pic = await makePicture(page);
  await dlg.locator('input[type=file]').first().setInputFiles(pic);
  await page.waitForTimeout(1500);
  const left = await stats(page, { x: 20, y: 100, w: 300, h: 300 });
  check('the picture is drawn on the left', left.mean > 60, `mean ${left.mean.toFixed(1)}`);
  if (out) await page.locator('[data-testid=thumbnail-preview]').screenshot({ path: path.join(out, 'picture-left.png') });

  // the moment slider changes the frame
  const before = await stats(page, { x: 600, y: 0, w: 680, h: 560 });
  await page.locator('[data-testid=thumbnail-moment]').fill('2');
  await page.waitForTimeout(500);
  const after = await stats(page, { x: 600, y: 0, w: 680, h: 560 });
  check('moving the slider shows another moment', Math.abs(before.mean - after.mean) > 0.2, `${before.mean.toFixed(1)} → ${after.mean.toFixed(1)}`);
  await page.locator('[data-testid=thumbnail-busiest]').click();
  await page.waitForTimeout(300);
  const back = Number(await page.locator('[data-testid=thumbnail-moment]').inputValue());
  check('"Back to the busiest moment" returns', Math.abs(back - moment) < 0.01, back.toFixed(2));

  if (out) await page.screenshot({ path: path.join(out, 'dialog-desktop.png') });

  // save
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('[data-testid=thumbnail-save]').click()]);
  const file = path.join(tmp, download.suggestedFilename());
  await download.saveAs(file);
  const buf = fs.readFileSync(file);
  const size = jpegSize(buf);
  check('saved a JPEG', buf[0] === 0xff && buf[1] === 0xd8, download.suggestedFilename());
  check('1280×720', size?.w === 1280 && size?.h === 720, JSON.stringify(size));
  check('under 2 MB', buf.length < 2 * 1024 * 1024, `${Math.round(buf.length / 1024)} KB`);
  if (out) fs.copyFileSync(file, path.join(out, 'saved-thumbnail.jpg'));

  // settings are remembered when the dialog opens again
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  await page.getByRole('menuitem', { name: /Thumbnail/ }).click();
  await page.locator('[data-testid=thumbnail-preview]').waitFor();
  check('remembers the name', (await dlg.getByLabel('Name at the bottom').inputValue()) === 'My Channel');
  check('remembers the second line for this song', (await dlg.getByLabel('Second line').inputValue()) === 'Piano Cover');

  // Bold style + glow in the note color
  await page.getByRole('button', { name: 'Export', exact: true }).click().catch(() => {});
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  await page.getByRole('menuitem', { name: /Thumbnail/ }).click();
  await page.locator('[data-testid=thumbnail-preview]').waitFor();
  await dlg.getByRole('radio', { name: 'None' }).or(dlg.getByRole('button', { name: 'None', exact: true })).first().click();
  await dlg.getByRole('radio', { name: 'Middle' }).or(dlg.getByRole('button', { name: 'Middle', exact: true })).first().click();
  await dlg.getByRole('button', { name: 'Bold style' }).click();
  await page.waitForTimeout(1500);
  const oswald = await page.evaluate(() => document.fonts.check('700 40px "P2V Oswald"'));
  check('Bold: the Oswald font is loaded', oswald);
  const satAround = () =>
    page.evaluate(() => {
      const c = document.querySelector('[data-testid=thumbnail-preview]');
      const d = c.getContext('2d').getImageData(140, 150, 1000, 300).data;
      let s = 0;
      for (let i = 0; i < d.length; i += 4) s += Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2]);
      return s / (d.length / 4);
    });
  const sat0 = await satAround();
  if (out) await page.locator('[data-testid=thumbnail-preview]').screenshot({ path: path.join(out, 'bold.png') });
  await dlg.getByRole('radio', { name: 'Note color' }).or(dlg.getByRole('button', { name: 'Note color', exact: true })).first().click();
  await page.waitForTimeout(700);
  const sat1 = await satAround();
  check('glow: the note color shows around the title', sat1 > sat0 + 3, `color ${sat0.toFixed(1)} → ${sat1.toFixed(1)}`);
  if (out) await page.locator('[data-testid=thumbnail-preview]').screenshot({ path: path.join(out, 'bold-glow.png') });
  await page.keyboard.press('Escape');

  // a hands video, lined up with the keys, under the notes
  const SECONDS = 20;
  const video = path.join(tmp, 'hands.mp4');
  await makeHandsVideo({ out: video, notes: makeNotes(SECONDS), seconds: SECONDS });
  const b64 = fs.readFileSync(video).toString('base64');
  await page.evaluate(
    async ({ b64, quad }) => {
      const bin = atob(b64);
      const u = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
      const file = new File([u], 'hands.mp4', { type: 'video/mp4' });
      const { saveHandVideoBlob } = await import('/src/lib/storage/db.ts');
      const { probeVideo, handVideoFrom } = await import('/src/lib/handcam/media.ts');
      const { defaultCalibration } = await import('/src/lib/handcam/calibration.ts');
      const { useStudio } = await import('/src/state/studioStore.ts');
      const song = useStudio.getState().song;
      await saveHandVideoBlob(song.id, file, file.name);
      const probe = await probeVideo(file);
      useStudio.getState().updateSong({ handVideo: handVideoFrom(file, probe, { store: 'handcam', offset: 0, calibration: defaultCalibration({ corners: quad }) }) });
    },
    { b64, quad: QUAD },
  );
  const keysBand = await stats(page, { x: 0, y: 600, w: 1280, h: 120 }).catch(() => null);
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  await page.getByRole('menuitem', { name: /Thumbnail/ }).click();
  await page.locator('[data-testid=thumbnail-preview]').waitFor();
  const handsToggle = dlg.getByRole('switch', { name: /Show my hands video/ }).or(dlg.getByLabel(/Show my hands video/));
  check('hands: the option is there', (await handsToggle.count()) > 0);
  await page.waitForTimeout(4000); // the video's frame is decoded
  const band = await stats(page, { x: 0, y: 560, w: 1280, h: 160 });
  if (out) await page.locator('[data-testid=thumbnail-preview]').screenshot({ path: path.join(out, 'hands.png') });
  // the drawn keyboard is mostly white keys; the synthetic video's band is darker
  check('hands: the video replaces the drawn keyboard', band.mean < 150, `band mean ${band.mean.toFixed(1)}${keysBand ? '' : ''}`);
  await context.close();

  // phone layout
  const phone = await browser.newContext({ ...devices['iPhone 13'] });
  const p2 = await phone.newPage();
  p2.on('pageerror', (e) => errors.push(e.message));
  await p2.goto(`http://localhost:${port}/import?tab=audio`);
  await p2.locator('input[type=file]:not([data-testid])').first().setInputFiles(midi);
  await p2.waitForURL(/\/studio\/[^/]+$/, { timeout: 120000 });
  await p2.waitForTimeout(800);
  await p2.getByRole('button', { name: 'Export', exact: true }).click();
  await p2.getByRole('menuitem', { name: /Thumbnail/ }).click();
  await p2.locator('[data-testid=thumbnail-preview]').waitFor();
  await p2.waitForTimeout(1200);
  const overflow = await p2.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check('phone: no sideways scrolling', overflow <= 1, `${overflow}px`);
  const saves = p2.getByRole('button', { name: 'Save thumbnail' });
  let shown = 0;
  for (let i = 0; i < (await saves.count()); i++) if (await saves.nth(i).isVisible()) shown++;
  check('phone: one Save button on screen', shown === 1, String(shown));
  if (out) await p2.screenshot({ path: path.join(out, 'dialog-phone.png') });
  await phone.close();
} catch (e) {
  failures++;
  console.log('FAIL run:', e.message);
} finally {
  await browser.close();
  await server.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}
check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
console.log(failures ? `${failures} check(s) failed` : 'all checks passed');
process.exit(failures ? 1 : 0);
