/**
 * Putting time into the piano roll in Playwright Chromium, dev server:
 *
 *   node tests/e2e/insert-time.mjs [--port 5390] [--shots DIR]
 *
 * Edit mode, desktop and phone: pick every note from here on (button and Shift+A), put in a bar at the line above the
 * keys and a beat before a picked note, undo, still there after a reload; a song with its recording says what won't move.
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
const port = Number(opt('port', '5390'));
const shots = opt('shots', fs.mkdtempSync(path.join(os.tmpdir(), 'p2v-inserttime-')));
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
const near = (a, b) => Math.abs(a - b) < 1e-3;

try {
  for (const [name, ctx] of [['desktop', { viewport: { width: 1280, height: 760 } }], ['phone', phone]]) {
    const page = await (await browser.newContext(ctx)).newPage();
    page.setDefaultTimeout(15000);
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/api/**', (r) => r.fulfill({ status: 204 }));
    await page.goto(`${base}/studio`);
    await page.getByRole('button', { name: /Demo/ }).first().click();
    await page.waitForURL(/\/studio\/[^/]+$/);
    await page.waitForFunction(() => window.__studio?.getState().song && window.__pv);
    await page.getByRole('button', { name: 'Edit', exact: true }).first().click();
    const get = () =>
      page.evaluate(() => {
        const s = window.__studio.getState();
        const a = s.song.arrangements;
        return { hard: a[s.difficulty].notes.map((n) => [n.id, n.start]), easy: a.easy.notes.map((n) => n.start), picked: [...s.selection], beats: s.song.tempo.beats.slice(0, 40), bpb: s.song.tempo.beatsPerBar, duration: s.song.duration };
      });
    const a = await get();
    const bar = a.beats[a.bpb] - a.beats[0];
    const at = a.beats[2 * a.bpb];
    await page.evaluate((t) => window.__pv.getPlayer().seek(t), at + 0.01);
    await page.getByRole('button', { name: 'Select every note from here on (Shift+A)' }).click();
    const later = a.hard.filter(([, t]) => t >= at - 0.05);
    let now = await get();
    ok(now.picked.length === later.length && later.every(([id]) => now.picked.includes(id)), `${name}: picks every note from the line on`, [now.picked.length, a.hard.length]);
    if (name === 'desktop') {
      await page.keyboard.press('Escape');
      await page.keyboard.press('Shift+A');
      ok((await get()).picked.length === later.length, 'desktop: Shift+A does the same');
    }
    await page.evaluate(() => window.__studio.getState().clearSelection());
    await page.getByRole('button', { name: 'Insert time here' }).click();
    const box = page.getByTestId('insert-time');
    await box.getByRole('button', { name: 'Insert', exact: true }).click();
    await page.waitForTimeout(150);
    await page.screenshot({ path: path.join(shots, `${name}.png`) });
    now = await get();
    const was = new Map(a.hard);
    ok(now.hard.every(([id, t]) => near(t, was.get(id) + (was.get(id) >= at - 0.05 ? bar : 0))), `${name}: one bar at the line: the notes from there on move by one bar, the others stay`);
    ok(now.easy.length === a.easy.length && near(now.easy.at(-1), a.easy.at(-1) + bar) && near(now.duration, a.duration + bar), `${name}: the other levels move with it`);
    ok(now.beats.every((b, i) => near(b, a.beats[i])), `${name}: the bar lines stay regular`);
    const b = await box.boundingBox();
    ok(b.x >= 0 && b.x + b.width <= page.viewportSize().width + 0.5, `${name}: the tool fits the screen`);
    await page.getByRole('button', { name: 'Undo (Ctrl+Z)' }).click();
    ok(JSON.stringify((await get()).hard) === JSON.stringify(a.hard), `${name}: undo takes it all back in one step`);
    // one beat before a picked note
    const [pid, pt] = a.hard[20];
    await page.evaluate((id) => window.__studio.getState().select([id]), pid);
    await box.locator('select').selectOption({ label: '1 beat' });
    await box.getByRole('button', { name: 'Insert', exact: true }).click();
    now = await get();
    ok(near(new Map(now.hard).get(pid), pt + bar / a.bpb) && near(now.hard[0][1], a.hard[0][1]), `${name}: one beat before the picked note`);
    await page.waitForTimeout(1500); // the Studio saves 0.6 s after an edit
    await page.reload();
    await page.waitForFunction(() => window.__studio?.getState().song);
    ok(near(new Map((await get()).hard).get(pid), pt + bar / a.bpb), `${name}: saved with the song`);
    if (name === 'desktop') {
      await page.evaluate(() => window.__studio.setState((s) => ({ song: { ...s.song, hasAudio: true } })));
      await page.getByRole('button', { name: 'Edit', exact: true }).first().click();
      await page.getByRole('button', { name: 'Insert time here' }).click();
      ok((await page.getByTestId('insert-time').textContent()).includes('The original recording can’t move with it'), 'a song made from a recording: says what won’t move');
    }
    await page.close();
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
