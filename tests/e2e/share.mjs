/**
 * Share links in a browser, with the server functions mocked (page.route): the share page /s/:id on a
 * phone-sized screen (title, sheet music, falling notes, downloads, Open in Studio, Report), a removed
 * and an unknown link, and making and deleting a link from the Studio.
 *
 *   node tests/e2e/share.mjs [--port 5191]
 *
 * Prints one PASS/FAIL line per check; exits 1 on a failure.
 */
import { createServer } from 'vite';

let chromium;
try {
  ({ chromium } = await import('playwright'));
} catch {
  console.error('Playwright is not installed. Run: npm i -D playwright && npx playwright install chromium');
  process.exit(2);
}

const argv = process.argv.slice(2);
const PORT = Number(argv[argv.indexOf('--port') + 1] || 0) || 5191;
const server = await createServer({ server: { port: PORT, strictPort: true }, logLevel: 'error' });
await server.listen();
const origin = `http://localhost:${PORT}`;

// share data of a made-up song, built by the app's own code
const { demoSong } = await server.ssrLoadModule('/src/lib/songs.ts');
const { songToSharePayload } = await server.ssrLoadModule('/src/lib/share/payload.ts');
const song = demoSong();
song.title = 'Paper Lanterns';
song.artist = 'The Imaginary Band';
const payload = songToSharePayload(song, 'medium');
const ID = 'AbCd1234';

let failed = false;
const check = (ok, what) => {
  failed ||= !ok;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`);
};

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
try {
  // an iPhone-sized screen
  const ctx = await browser.newContext({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, acceptDownloads: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const reports = [];
  await ctx.route('**/api/share/*', async (route) => {
    const id = new URL(route.request().url()).pathname.split('/').pop();
    if (route.request().method() === 'DELETE') return route.fulfill({ status: 200, json: { ok: true } });
    if (id === ID) return route.fulfill({ status: 200, json: { id, created: Date.parse('2026-12-01T10:00:00Z'), payload } });
    if (id === 'Gone0000') return route.fulfill({ status: 404, json: { error: 'removed', reason: 'copyright' } });
    return route.fulfill({ status: 404, json: { error: 'not_found' } });
  });
  await ctx.route('**/api/share-report', async (route) => {
    reports.push(route.request().postDataJSON());
    return route.fulfill({ status: 201, json: { ok: true, ref: 'test-ref' } });
  });
  let uploaded = null;
  await ctx.route('**/api/share', async (route) => {
    uploaded = route.request().postDataBuffer();
    return route.fulfill({ status: 201, json: { id: 'NewLink1', url: `${origin}/s/NewLink1`, deleteToken: 'tok_123456789012345678901234567890' } });
  });

  // ---- the share page
  await page.goto(`${origin}/s/${ID}`);
  await page.getByTestId('share-title').waitFor({ timeout: 30000 });
  check((await page.getByTestId('share-title').textContent()) === 'Paper Lanterns', 'share page shows the title');
  check((await page.title()).startsWith('Paper Lanterns by The Imaginary Band'), 'page title names the song');
  await page.locator('[data-testid="sheet-music"] .sheet-chunk svg').first().waitFor({ timeout: 60000 });
  check((await page.locator('[data-testid="sheet-music"] .sheet-chunk svg').count()) > 0, 'sheet music is drawn');
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/share.png`, fullPage: false });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  check(overflow <= 0, `no sideways scrolling on a phone (${overflow}px)`);
  check(await page.getByTestId('share-promo').isVisible(), '"Made with Piano2Vision" bar is shown');

  await page.getByTestId('share-play').click();
  await page.getByRole('button', { name: 'Pause' }).waitFor({ timeout: 60000 });
  await page.waitForTimeout(2500);
  const clock = await page.locator('[data-testid="share-play"] + span').textContent();
  check(!clock.startsWith('0:00 '), `Play plays the song (${clock})`);
  await page.getByTestId('share-play').click();

  const midi = page.waitForEvent('download', { timeout: 15000 });
  await page.getByTestId('share-midi').click();
  check((await midi).suggestedFilename().endsWith('(medium).mid'), 'MIDI download');
  const xml = page.waitForEvent('download', { timeout: 15000 });
  await page.getByTestId('share-musicxml').click();
  check((await xml).suggestedFilename().endsWith('.musicxml'), 'MusicXML download');
  const pdf = page.waitForEvent('download', { timeout: 60000 });
  await page.getByTestId('share-pdf').click();
  check((await pdf).suggestedFilename().endsWith('.pdf'), 'PDF download');

  await page.getByRole('radio', { name: 'Falling notes' }).click();
  await page.getByTestId('share-roll').waitFor({ timeout: 10000 });
  check(await page.getByTestId('share-roll').isVisible(), 'falling notes view');

  await page.getByTestId('share-report').click();
  await page.getByLabel('Spam or a misleading link').check();
  await page.getByTestId('report-send').click();
  await page.getByText('Thanks, we got your report').waitFor({ timeout: 10000 });
  check(reports.length === 1 && reports[0].id === ID && reports[0].reason === 'spam', 'report is sent');
  await page.getByRole('button', { name: 'Close', exact: true }).last().click();

  await page.getByTestId('share-open-studio').click();
  await page.waitForURL(/\/studio\/[0-9a-f-]{36}/, { timeout: 30000 });
  // (moving from the share page to the Studio may load the page again: src/lib/isolation.ts)
  await page.waitForTimeout(1500);
  await page.waitForLoadState('load');
  await page.locator('[aria-label^="Song position"]').waitFor({ timeout: 60000 });
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/studio.png` });
  // the Studio's title is an input
  await page.waitForFunction(() => [...document.querySelectorAll('input')].some((i) => i.value === 'Paper Lanterns'), null, { timeout: 30000 });
  check(true, 'Open in Studio copies the song and opens it');
  await page.waitForURL(/\/studio\/[0-9a-f-]{36}$/, { timeout: 10000 });
  await page.waitForTimeout(500);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/studio2.png` });
  const levelChecked = await page.evaluate(() => [...document.querySelectorAll('[role="radiogroup"][aria-label="Difficulty"] [role="radio"]')].map((b) => `${b.textContent}:${b.getAttribute('aria-checked')}`).join(' '));
  check(/medium\d*:true/i.test(levelChecked), `the Studio opens on the shared level (${levelChecked})`);
  const inLibrary = await page.evaluate(
    () =>
      new Promise((resolve) => {
        const req = indexedDB.open('pianovision');
        req.onsuccess = () => {
          const tx = req.result.transaction('songs', 'readonly');
          const all = tx.objectStore('songs').getAll();
          all.onsuccess = () => resolve(all.result.map((s) => s.title));
        };
        req.onerror = () => resolve([]);
      }),
  );
  check(inLibrary.includes('Paper Lanterns'), 'the copy is in the library');

  // ---- a removed and an unknown link
  await page.goto(`${origin}/s/Gone0000`);
  await page.getByTestId('share-gone').waitFor({ timeout: 30000 });
  check((await page.getByTestId('share-gone').textContent()).includes('Removed after a copyright notice'), 'removed link says so');
  await page.goto(`${origin}/s/Nope0000`);
  await page.getByTestId('share-gone').waitFor({ timeout: 30000 });
  check((await page.getByTestId('share-gone').textContent()).includes('doesn’t exist'), 'unknown link says so');

  // ---- making and deleting a link in the Studio (a desktop window)
  const desk = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  for (const [pattern, handler] of [
    ['**/api/share', async (route) => {
      uploaded = route.request().postDataBuffer();
      return route.fulfill({ status: 201, json: { id: 'NewLink1', url: `${origin}/s/NewLink1`, deleteToken: 'tok_123456789012345678901234567890' } });
    }],
    ['**/api/share/*', (route) => route.fulfill({ status: 200, json: { ok: true } })],
  ])
    await desk.route(pattern, handler);
  const p2 = await desk.newPage();
  p2.on('pageerror', (e) => errors.push(e.message));
  await p2.goto(`${origin}/`);
  await p2.getByRole('button', { name: 'Play the demo' }).click();
  await p2.locator('[aria-label^="Song position"]').waitFor({ timeout: 60000 });
  await p2.getByRole('button', { name: 'Export', exact: true }).click();
  await p2.getByRole('menuitem', { name: /Share sheet music link/ }).click();
  check(await p2.getByTestId('share-create').isDisabled(), 'Create link waits for the rights checkbox');
  await p2.getByTestId('share-agree').check();
  await p2.getByTestId('share-create').click();
  await p2.getByLabel('Share link').first().waitFor({ timeout: 15000 });
  if (process.env.SHOTS) await p2.screenshot({ path: `${process.env.SHOTS}/dialog.png` });
  check((await p2.getByLabel('Share link').first().inputValue()) === `${origin}/s/NewLink1`, 'the link is shown');
  check(!!uploaded && uploaded[0] === 0x1f && uploaded[1] === 0x8b, 'the upload is gzipped');
  const stored = await p2.evaluate(() => JSON.parse(localStorage.getItem('pianovision-shares') ?? '[]'));
  check(stored.length === 1 && stored[0].id === 'NewLink1' && stored[0].deleteToken.startsWith('tok_'), 'the link and its delete token are remembered');
  await p2.getByRole('button', { name: 'Delete this link' }).click();
  await p2.getByRole('button', { name: 'Delete', exact: true }).click();
  await p2.waitForFunction(() => JSON.parse(localStorage.getItem('pianovision-shares') ?? '[]').length === 0, null, { timeout: 10000 });
  check(true, 'deleting forgets the link');

  // the copyright notice form, filled in from a share page's link
  await p2.goto(`${origin}/copyright?link=${encodeURIComponent(`${origin}/s/${ID}`)}#notice`);
  await p2.getByTestId('takedown-form').waitFor({ timeout: 30000 });
  check((await p2.getByLabel(/Share link\(s\) to remove/).inputValue()) === `${origin}/s/${ID}`, 'the notice form is filled in with the link');
  await p2.getByRole('textbox', { name: 'Your full name', exact: true }).fill('Alex Example');
  await p2.getByLabel('Your email').fill('alex@example.com');
  await p2.getByLabel(/The work you own/).fill('A song I wrote.');
  await p2.getByLabel(/I believe in good faith/).check();
  await p2.getByLabel(/under penalty of perjury/).check();
  await p2.getByLabel(/^Signature/).fill('Alex Example');
  await desk.route('**/api/share-report', (route) => (reports.push(route.request().postDataJSON()), route.fulfill({ status: 201, json: { ok: true, ref: 'abc-12345678' } })));
  await p2.getByRole('button', { name: 'Send copyright notice' }).click();
  await p2.getByTestId('takedown-sent').waitFor({ timeout: 10000 });
  const last = reports.at(-1);
  check(last?.type === 'takedown' && last.links[0] === `${origin}/s/${ID}` && last.goodFaith && last.accurate, 'the notice is sent');
  if (process.env.SHOTS) await p2.screenshot({ path: `${process.env.SHOTS}/copyright.png`, fullPage: true });

  check(errors.length === 0, `no page errors${errors.length ? `: ${errors.join(' | ')}` : ''}`);
} catch (e) {
  console.error(e);
  failed = true;
} finally {
  await browser.close();
  await server.close();
}
process.exit(failed ? 1 : 0);
