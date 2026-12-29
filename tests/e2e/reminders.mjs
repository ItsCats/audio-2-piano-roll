/**
 * The review request (components/layout/ReviewNote.tsx), in Playwright Chromium (dev server):
 *
 *   node tests/e2e/reminders.mjs [--shots DIR]
 *
 * Not before two songs of one's own, not for the demo, not in the Studio; then once, and never again.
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
  const ctx = await browser.newContext({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 2, permissions: ['clipboard-read', 'clipboard-write'] });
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
  await note.getByRole('button', { name: 'Copy address' }).click();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  ok(/^\S+@\S+$/.test(copied) && (await note.isVisible()), 'the address can be copied, and the question stays');
  await note.getByRole('button', { name: 'No thanks' }).click();
  await page.reload();
  ok(!(await comes()), 'answered: never asked again');
} finally {
  await browser.close();
  await server.close();
}
process.exit(failed ? 1 : 0);
