/**
 * Reviews and manga recommendations (components/layout/TellBox.tsx) in Playwright Chromium: dev server, the real server code
 * (netlify/share) with an in-memory store, from the text box to the admin page. Also: a browser in Japanese opens the site
 * in Japanese, and a manga is asked for after the first song (in the Studio, once it has played and stopped).
 *
 *   node tests/e2e/messages.mjs [--shots DIR]
 */
import path from 'node:path';
import { createServer } from 'vite';
const s = process.argv.indexOf('--shots');
const shots = s < 0 ? null : process.argv[s + 1];
const { chromium } = await import('playwright');
const port = 5371;
const url = `http://localhost:${port}`;
process.env.ADMIN_TOKEN = 'test-admin-token-not-real-0123';
process.env.URL = url;
const server = await createServer({ server: { port, strictPort: true, hmr: false }, logLevel: 'error' });
await server.listen();
const { handleMessage } = await server.ssrLoadModule('/netlify/share/messages.ts');
const { handleAdmin } = await server.ssrLoadModule('/netlify/share/core.ts');
const kv = (await server.ssrLoadModule('/netlify/share/store.ts')).memoryKV();
const browser = await chromium.launch();
let failed = 0;
const ok = (c, msg, d) => {
  console.log(`${c ? 'PASS' : 'FAIL'} ${msg}${!c && d !== undefined ? ` ${JSON.stringify(d)}` : ''}`);
  if (!c) failed++;
};
const errors = [];
let down = false;
async function open(more = {}) {
  const ctx = await browser.newContext({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, ...more });
  const answer = (handle) => async (route) => {
    const r = route.request();
    if (down) return route.abort();
    const res = await handle(new Request(r.url(), { method: r.method(), headers: await r.allHeaders(), ...(r.method() === 'POST' ? { body: r.postData() } : {}) }), { kv, ip: '203.0.113.7' });
    return route.fulfill({ status: res.status, contentType: 'application/json', body: await res.text() });
  };
  await ctx.route('**/api/message', answer(handleMessage));
  await ctx.route('**/api/share-admin*', answer(handleAdmin));
  const page = await ctx.newPage();
  page.setDefaultTimeout(12_000);
  page.on('pageerror', (e) => errors.push(e.message));
  return { ctx, page };
}
/** a running import, as the store has it */
const importing = (page, stage = 'analyzing', songId) =>
  page.evaluate(
    async ({ stage, songId }) => {
      const { useImport } = await import('/src/state/importStore.ts');
      useImport.setState({ job: { id: 1, kind: 'audio', title: 'Song', stage, progress: 0.4, startedAt: Date.now() - 20000, history: ['decoding', stage], plan: ['decoding', 'analyzing', 'saving', 'done'], warnings: [], ...(songId ? { songId, finishedAt: Date.now() } : {}) } });
    },
    { stage, songId },
  );
const shot = async (page, name) => {
  if (!shots) return;
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(shots, name) });
};
try {
  {
    const { ctx, page } = await open();
    await page.goto(`${url}/import`);
    await importing(page);
    await page.locator('[data-import-card]').waitFor();
    ok(!(await page.getByTestId('manga-button').count()) && !(await page.getByTestId('review-button').count()), 'English: no manga, and no review before the first songs');
    // two songs of one's own, then the next import
    await page.evaluate(async () => {
      const id = await (await import('/src/state/importStore.ts')).useImport.getState().importDemo();
      const db = await import('/src/lib/storage/db.ts');
      const song = await db.getSong(id);
      for (let i = 0; i < 2; i++) await db.saveSong({ ...song, id: `own-${i}`, title: `Song ${i + 1}`, source: { kind: 'midi', fileName: 'a.mid' } });
    });
    await page.goto(`${url}/import`);
    await importing(page);
    const review = page.getByTestId('review-button');
    await review.waitFor();
    await shot(page, 'review-import.png');
    await review.click();
    await page.getByLabel('Your review').fill('I like the falling notes. The guitar sound could be better.');
    await shot(page, 'review-dialog.png');
    await page.getByRole('button', { name: 'Send' }).click();
    await page.getByText('Thank you! Every review gets read.').waitFor();
    const star = page.getByRole('link', { name: 'Star on GitHub' });
    ok((await star.getAttribute('href')) === 'https://github.com/ItsCats/audio-2-piano-roll' && (await page.evaluate(() => localStorage.getItem('piano2vision-star-note'))) === '1', 'the thank-you asks for a star, and that counts as asked');
    await shot(page, 'review-thanks.png');
    await page.getByRole('button', { name: 'Close' }).last().click();
    ok(!(await review.count()), 'English: a review after two songs, and not asked again');
    await ctx.close();
  }
  for (const [l, tip, reminder] of [
    ['ko', '재미있는 만화\n그림이 좋아요', '재미있는 만화를 추천해 주세요!'],
    ['ja', 'おすすめの漫画', 'おすすめの漫画を教えてください！'],
  ]) {
    const { ctx, page } = await open();
    await page.goto(`${url}/${l}/import`);
    await importing(page);
    const button = page.getByTestId('manga-button');
    await button.waitFor();
    await shot(page, `manga-${l}-import.png`);
    await button.click();
    const dialog = page.getByRole('dialog');
    const box = dialog.locator('textarea');
    await box.waitFor();
    ok(await box.evaluate((el) => el === document.activeElement && parseFloat(getComputedStyle(el).fontSize) >= 16), `${l}: the box is ready to type in, without a zoom on iPhone`);
    ok(await dialog.locator('button[type=submit]').isDisabled(), `${l}: nothing to send yet`);
    await box.fill(tip);
    await shot(page, `manga-${l}-dialog.png`);
    down = true;
    await dialog.locator('button[type=submit]').click();
    await dialog.getByRole('alert').waitFor();
    ok((await box.inputValue()) === tip, `${l}: no connection: it says so and keeps the text`);
    down = false;
    // the import finishes and the Studio opens while someone is typing
    const id = await page.evaluate(async () => (await import('/src/state/importStore.ts')).useImport.getState().importDemo());
    await page.evaluate((to) => { history.pushState({}, '', to); dispatchEvent(new PopStateEvent('popstate')); }, `/${l}/studio/${id}`);
    await page.waitForTimeout(1500);
    ok((await box.isVisible()) && (await box.inputValue()) === tip, `${l}: still open, with the text, when the Studio opens`);
    await dialog.locator('button[type=submit]').click();
    await dialog.getByRole('status').waitFor();
    await shot(page, `manga-${l}-thanks.png`);
    await dialog.locator('button').last().click();
    await page.goto(`${url}/${l}/import`);
    await importing(page);
    await page.locator('[data-import-card]').waitFor();
    ok(!(await button.count()), `${l}: sent: not asked again`);
    await ctx.close();

    const second = await open();
    await second.page.goto(`${url}/${l}/`);
    const note = second.page.getByRole('alertdialog', { name: reminder });
    await second.page.waitForTimeout(5000);
    ok(!(await note.count()), `${l}: not asked before the first song`);
    const own = await second.page.evaluate(async () => {
      const id = await (await import('/src/state/importStore.ts')).useImport.getState().importDemo();
      const db = await import('/src/lib/storage/db.ts');
      await db.saveSong({ ...(await db.getSong(id)), id: 'own-1', title: 'Song 1', source: { kind: 'midi', fileName: 'a.mid' } });
      return 'own-1';
    });
    if (l === 'ja') {
      // in the Studio: after the song has played for a while, once it is stopped
      await second.page.goto(`${url}/${l}/studio/${own}`);
      const play = (playing) => second.page.evaluate(async (on) => (await import('/src/state/transportStore.ts')).useTransport.setState({ playing: on }), playing);
      await second.page.waitForFunction(() => window.__studio?.getState().song?.id === 'own-1');
      await play(true);
      await second.page.waitForTimeout(3000);
      await play(false);
      await second.page.waitForTimeout(3500);
      ok(!(await note.count()), 'ja: not asked in the Studio after a few seconds of a song');
      await play(true);
      await second.page.waitForTimeout(21000);
      ok(!(await note.count()), 'ja: nor while the song plays');
      await play(false);
    } else await second.page.goto(`${url}/${l}/`);
    await note.waitFor({ timeout: 15000 });
    if (l === 'ja') {
      const play = await second.page.locator('button[aria-label^="再生"]:visible').first().boundingBox();
      const box = await note.boundingBox();
      ok(!!play && !!box && box.y + box.height <= play.y, 'ja: in the Studio it leaves the play button free', { play, box });
    }
    await shot(second.page, `manga-${l}-reminder.png`);
    await note.getByRole('button').first().click();
    await second.page.getByRole('dialog').locator('textarea').waitFor();
    ok(true, `${l}: the reminder opens the same box`);
    await second.ctx.close();
  }
  {
    // a phone in Japanese opens the site in Japanese, at once; English, once picked, stays
    const { ctx, page } = await open({ locale: 'ja-JP' });
    await page.goto(`${url}/import?tab=midi`);
    await page.waitForURL(`${url}/ja/import?tab=midi`);
    ok((await page.evaluate(() => document.documentElement.lang)) === 'ja' && !(await page.getByTestId('language-offer').count()), 'a browser in Japanese: the Japanese page, same place');
    await page.goto(`${url}/ja/`);
    await page.locator('[data-testid="language"]:visible').first().selectOption('en');
    await page.waitForURL(`${url}/`);
    await page.goto(`${url}/import`);
    await page.getByTestId('language').first().waitFor({ state: 'attached' });
    ok(new URL(page.url()).pathname === '/import', 'English picked there: English from then on');
    await ctx.close();
    const de = await open({ locale: 'de-DE' });
    await de.page.goto(`${url}/`);
    await de.page.getByTestId('language-offer').waitFor();
    ok(new URL(de.page.url()).pathname === '/', 'a browser in German: still asked');
    await de.ctx.close();
  }
  ok(kv.data.size === 3 && [...kv.data.values()].every((v) => Object.keys(JSON.parse(v)).sort().join() === 'at,lang,ref,text'), 'the server keeps the text, language and time only', [...kv.data.values()]);
  const { ctx, page } = await open();
  await page.goto(`${url}/admin`);
  await page.getByLabel('Admin token').fill(process.env.ADMIN_TOKEN);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('tab', { name: 'Manga' }).click();
  const cards = page.getByTestId('message-card');
  await cards.first().waitFor();
  ok((await cards.count()) === 2 && (await cards.first().innerText()).includes('おすすめの漫画'), 'the admin page shows both, newest first');
  ok((await cards.last().getByRole('link', { name: 'Translate' }).getAttribute('href')).startsWith('https://translate.google.com/?sl=ko&tl=en&'), 'Translate opens Google Translate');
  ok((await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)) <= 0, 'no sideways scrolling on a phone');
  await shot(page, 'manga-admin.png');
  await cards.first().getByRole('button', { name: 'Delete' }).click();
  await page.getByTestId('confirm-ok').click();
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="message-card"]').length === 1);
  ok(kv.data.size === 2, 'Delete removes one');
  await page.getByRole('tab', { name: 'Reviews' }).click();
  await cards.first().getByText('I like the falling notes.').waitFor();
  ok((await cards.count()) === 1 && !(await cards.getByRole('link', { name: 'Translate' }).count()), 'the review is under Reviews, with nothing to translate');
  await shot(page, 'review-admin.png');
  const mail = await open();
  await mail.page.goto(`${url}/admin#tab=manga`);
  await mail.page.getByLabel('Admin token').fill(process.env.ADMIN_TOKEN);
  await mail.page.getByRole('button', { name: 'Sign in' }).click();
  ok(await mail.page.getByTestId('message-card').first().waitFor().then(() => true, () => false), 'the link in an alert email opens that tab');
  await mail.ctx.close();
  await ctx.close();
  ok(!errors.length, 'no page errors', errors);
} finally {
  await browser.close();
  await server.close();
}
process.exit(failed ? 1 : 0);
