/**
 * The requests for a review (components/layout/TellBox.tsx) and for a star on GitHub (StarAsk.tsx), in Playwright Chromium (dev server):
 *
 *   node tests/e2e/reminders.mjs [--shots DIR]
 *
 * A review: not before two songs of one's own, not for the demo, not in the Studio; then once, and never again. A star: after
 * three songs, once, never in the same visit as the review.
 */
import path from 'node:path';
import { createServer } from 'vite';
const s = process.argv.indexOf('--shots');
const shots = s < 0 ? null : process.argv[s + 1];
const { chromium } = await import('playwright');
const port = 5398;
const server = await createServer({ server: { port, strictPort: true, hmr: false }, logLevel: 'error' });
await server.listen();
const browser = await chromium.launch();
let failed = 0;
const ok = (c, msg, d) => {
  console.log(`${c ? 'PASS' : 'FAIL'} ${msg}${d !== undefined ? ` ${JSON.stringify(d)}` : ''}`);
  if (!c) failed++;
};
try {
  const ctx = await browser.newContext({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const url = `http://localhost:${port}`;
  const note = page.getByRole('alertdialog', { name: 'What do you think of Piano2Vision?' });
  const comes = (ms = 6500) => note.waitFor({ timeout: ms }).then(() => true, () => false);
  await page.goto(`${url}/`);
  const id = await page.evaluate(async () => (await import('/src/state/importStore.ts')).useImport.getState().importDemo());
  /** copies of the demo as the user's own songs */
  const own = (n) =>
    page.evaluate(
      async ({ id, n }) => {
        const db = await import('/src/lib/storage/db.ts');
        const song = await db.getSong(id);
        for (let i = 0; i < n; i++) await db.saveSong({ ...song, id: `own-${i}`, title: `Song ${i + 1}`, source: { kind: 'midi', fileName: 'a.mid' } });
      },
      { id, n },
    );
  await own(1);
  await page.reload();
  ok(!(await comes()), 'one song and the demo: not asked yet');
  await own(2);
  await page.goto(`${url}/studio/own-1`);
  ok(!(await comes()), 'two songs, in the Studio: not over the song');
  await page.goto(`${url}/library`);
  ok(await comes(), 'two songs, in the library: asked');
  await page.waitForTimeout(500);
  if (shots) await page.screenshot({ path: path.join(shots, 'review-note.png') });
  await note.getByRole('button', { name: 'Write a review' }).click();
  ok(await page.getByLabel('Your review').waitFor().then(() => true, () => false), 'it opens the text box');
  await page.reload();
  ok(!(await comes()), 'answered: never asked again');
  // ---- the star
  const star = page.getByRole('alertdialog', { name: 'Do you like Piano2Vision?' });
  const starComes = (ms = 9000) => star.waitFor({ timeout: ms }).then(() => true, () => false);
  ok(!(await starComes()), 'two songs: no star asked yet');
  await own(3);
  await page.goto(`${url}/studio/own-1`);
  ok(!(await starComes()), 'three songs, in the Studio: not over the song');
  await page.goto(`${url}/library`);
  ok(await starComes(), 'three songs, in the library: asked for a star');
  await page.waitForTimeout(500);
  if (shots) await page.screenshot({ path: path.join(shots, 'star-note.png') });
  await ctx.route('https://github.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: 'the repository' }));
  const [tab] = await Promise.all([ctx.waitForEvent('page'), star.getByRole('button', { name: 'Star on GitHub' }).click()]);
  await tab.waitForLoadState();
  ok(tab.url() === 'https://github.com/ItsCats/audio-2-piano-roll' && new URL(page.url()).pathname === '/library', 'it opens the repository in a new tab', tab.url());
  await tab.close();
  await page.reload();
  ok(!(await starComes()), 'answered: never asked again');
  // someone new with three songs: the review first, the star on a later visit
  const ctx2 = await browser.newContext({ viewport: { width: 402, height: 874 }, storageState: await ctx.storageState({ indexedDB: true }) });
  const p2 = await ctx2.newPage();
  await p2.goto(`${url}/library`);
  await p2.evaluate(() => ['review', 'star'].forEach((k) => localStorage.removeItem(`piano2vision-${k}-note`)));
  await p2.reload();
  const n2 = p2.getByRole('alertdialog');
  await n2.waitFor({ timeout: 9000 });
  const first = await n2.getAttribute('aria-label').then((x) => x ?? n2.innerText());
  await n2.getByRole('button', { name: 'No thanks' }).click();
  await p2.waitForTimeout(8000);
  const sameVisit = await n2.count();
  await p2.reload();
  ok(first.includes('What do you think') && !sameVisit && (await p2.getByRole('alertdialog', { name: 'Do you like Piano2Vision?' }).waitFor({ timeout: 9000 }).then(() => true, () => false)), 'both are due: the review first, the star on the next visit', { first });
} finally {
  await browser.close();
  await server.close();
}
process.exit(failed ? 1 : 0);
