/**
 * "Piano solo" with the fast splitter, and the question on the import card, in Playwright Chromium set up like an iPhone
 * (dev server):
 *
 *   node tests/e2e/piano-fast-split.mjs SONG.wav [--shots DIR]
 *
 * SONG.wav: a piano with a singer (kept outside the repo).
 */
import path from 'node:path';
import { createServer } from 'vite';
const { chromium, devices } = await import('playwright');
const song = process.argv[2];
const s = process.argv.indexOf('--shots');
const shots = s < 0 ? null : process.argv[s + 1];
const port = 5399;
const server = await createServer({ server: { port, strictPort: true, hmr: false }, logLevel: 'error' });
await server.listen();
const browser = await chromium.launch();
let failed = 0;
const ok = (c, msg, d) => {
  console.log(`${c ? 'PASS' : 'FAIL'} ${msg}${d !== undefined ? ` ${JSON.stringify(d)}` : ''}`);
  if (!c) failed++;
};
try {
  const { defaultBrowserType: _d, ...phone } = devices['iPhone 15 Pro'];
  const page = await (await browser.newContext(phone)).newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`http://localhost:${port}/import`);
  await page.getByText('Piano solo', { exact: true }).first().click();
  const box = page.getByRole('checkbox', { name: /Remove the singing/ });
  await box.waitFor({ timeout: 20000 });
  ok(await page.getByTestId('splitter-option').getByRole('radio', { name: 'Fast' }).isChecked().catch(async () => (await page.getByTestId('splitter-option').getByRole('radio', { name: 'Fast' }).getAttribute('aria-checked')) === 'true'), 'a phone starts on Fast');
  ok((await page.getByText('May run out of memory').count()) === 0, 'no memory warning with Fast');
  await box.check();
  if (shots) {
    await page.getByTestId('splitter-option').scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(shots, 'piano-splitter.png') });
  }
  const t = Date.now();
  await page.locator('input[type=file]').first().setInputFiles(song);
  const q = page.getByTestId('music-question');
  await q.waitFor({ timeout: 15000 });
  ok(true, 'the question comes while the import runs');
  await page.waitForTimeout(600);
  if (shots) await page.screenshot({ path: path.join(shots, 'music-question.png') });
  await page.getByText('Removing the singing').first().waitFor({ timeout: 30000 });
  await q.getByRole('button', { name: 'Classical' }).click();
  await page.getByText('Thanks!').waitFor();
  ok((await q.count()) === 0, 'one tap answers it');
  await page.waitForFunction(() => window.__studio?.getState().song || document.querySelector('[data-import-card]')?.textContent.includes('Transcription complete'), null, { timeout: 200000 });
  const info = await page.evaluate(async () => {
    const db = await import('/src/lib/storage/db.ts');
    const id = (await import('/src/state/importStore.ts')).useImport.getState().job.songId;
    const x = await db.getSong(id);
    return { sep: x.transcription.separation, warnings: x.transcription.warnings, notes: x.arrangements.hard.notes.length };
  });
  ok(info.sep?.engine === 'spleeter-browser' && info.sep.pianoPart && info.notes > 20, `the fast splitter made it, ${Math.round((Date.now() - t) / 1000)} s`, info);
  ok(errors.length === 0, 'no page errors', errors);
} finally {
  await browser.close();
  await server.close();
}
process.exit(failed ? 1 : 0);
