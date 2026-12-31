/**
 * Text that isn't translated, in Playwright Chromium (dev server, port 5397):
 *
 *   node tests/e2e/i18n.mjs            a stand-in language with every message in ⟦brackets⟧: whatever shows English
 *                                      letters outside brackets is text the build step didn't find
 *   node tests/e2e/i18n.mjs --real     the real languages: pages open, no errors, nothing wider than a phone
 *   [--langs ja,ko]                    only these
 *   [--shots DIR]                      a picture of each page
 */
import path from 'node:path';
const real = process.argv.includes('--real');
if (!real) process.env.I18N_FAKE = '1';
const s = process.argv.indexOf('--shots');
const shots = s < 0 ? null : process.argv[s + 1];
const { createServer } = await import('vite');
const { chromium } = await import('playwright');
const port = 5397;
const server = await createServer({ server: { port, strictPort: true, hmr: false }, logLevel: 'error' });
await server.listen();
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
let failed = 0;
const ok = (c, msg, d) => {
  console.log(`${c ? 'PASS' : 'FAIL'} ${msg}${d !== undefined ? ` ${JSON.stringify(d)}` : ''}`);
  if (!c) failed++;
};
// names, units, codes and sample values that are the same in every language
const SAME = /Piano2Vision|A?GPL-[\d.]+(?:-or-later|-only)?|2Vision|MusicXML|MuseScore|Synthesia|YouTube|GitHub|MIDI|MP3|MP4|WAV|WebM|PDF|BPM|FPS|AGPL|Bach|Prelude|Chrome|Safari|Netlify|Cloudflare|https?:\S+|\S+@\S+|\bCtrl\b|\bEsc\b|Alt\+\S+|Shift\+\S+|\bMIT(?:-CMU)?\b|\bISC\b|[A-Z][\w-]*-\d[\w.]*(?:-\w+)?|MIT-CMU|Slakh2100|AnthemScore|SCNet|homr|Inter|Cinzel|TensorFlow\.js|three\.js|alphaTab|@tonejs\/midi|\bidb\b|OpenSheetMusicDisplay|svg2pdf\.js|fflate|yt-dlp|FFmpeg|python-multipart|Demucs|mir_eval & librosa|[\d.]+\/min|#[0-9a-f]{6}|日本語|Español|Deutsch|Français|Português|English/g;
const left = new Map();
/** every visible text and label outside brackets */
const read = async (page, where) => {
  const found = await page.evaluate(() => {
    const out = [];
    const seen = (el) => el.checkVisibility?.() !== false;
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) if (!n.parentElement.closest('script,style,noscript,[lang]:not(html),svg') && seen(n.parentElement)) out.push(n);
    // text between brackets may be spread over elements: read whole blocks
    const blocks = new Set(out.map((n) => { let e = n.parentElement; while (e && getComputedStyle(e).display.startsWith('inline') && e.parentElement) e = e.parentElement; return e; }));
    const texts = [...blocks].map((b) => [...b.childNodes].filter((c) => c.nodeType === 3 || (c.nodeType === 1 && getComputedStyle(c).display.startsWith('inline') && !c.closest('[lang]:not(html)'))).map((c) => c.textContent).join(''));
    for (const el of document.querySelectorAll('[aria-label],[title],[placeholder],[alt]')) if (seen(el)) for (const a of ['aria-label', 'title', 'placeholder', 'alt']) if (el.getAttribute(a)) texts.push(`@${a} ${el.getAttribute(a)}`);
    return texts;
  });
  for (let t of found) {
    const attr = /^@[a-z-]+ /.exec(t)?.[0] ?? '';
    let r = t.slice(attr.length);
    for (let k = 0; k < 6; k++) r = r.replace(/⟦[^⟦⟧]*⟧/g, ' ');
    if (/[A-Za-z]{3}/.test(r.replace(SAME, ' ')) && !left.has(attr + r.trim())) left.set(attr + r.trim().slice(0, 140), where);
  }
};
const langs = real ? (process.argv.includes('--langs') ? process.argv[process.argv.indexOf('--langs') + 1].split(',') : ['ja', 'es', 'de', 'fr', 'pt', 'ko']) : ['de'];
const PAGES = ['', 'import', 'import?tab=sheet', 'import?tab=computer', 'import?tab=record', 'import?tab=write', 'import?tab=midi', 'library', 'settings', 'accuracy', 'credits', 'privacy', 'terms', 'copyright', 'mp3-to-midi', 'audio-to-guitar-tab', 'compare', 'nothing-here'];
try {
  await Promise.all(
    langs.map(async (l) => {
      const ctx = await browser.newContext({ viewport: { width: 402, height: 874 }, deviceScaleFactor: shots ? 2 : 1 });
      const page = await ctx.newPage();
      page.setDefaultTimeout(20000);
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      page.on('console', (m) => m.type() === 'error' && !/404|favicon|net::/.test(m.text()) && errors.push(m.text().slice(0, 200)));
      const wide = [];
      const visit = async (name) => {
        if (real) {
          const over = await page.evaluate(() => [...document.querySelectorAll('button,a,h1,h2,p,label,span')].filter((e) => e.checkVisibility() && !e.closest('.overflow-x-auto,.ui-segments,[class*=overflow-x],[class*=sr-only]') && e.getBoundingClientRect().right > innerWidth + 2 && e.getBoundingClientRect().left < innerWidth).slice(0, 4).map((e) => e.textContent.slice(0, 50)));
          if (over.length) wide.push([name, over]);
        } else await read(page, name);
        if (shots) await page.screenshot({ path: path.join(shots, `${l}-${name.replace(/\W+/g, '-') || 'home'}.png`) });
      };
      for (const p of PAGES) {
        await page.goto(`http://localhost:${port}/${l}/${p}`);
        await page.locator('main').first().waitFor();
        await page.waitForTimeout(500);
        await visit(p);
      }
      ok((await page.evaluate(() => document.documentElement.lang)) === l, `${l}: the page says its language`);
      // the Studio with the demo: every panel tab, the sheet, the export menu and its dialogs
      await page.setViewportSize({ width: 1280, height: 860 });
      await page.goto(`http://localhost:${port}/${l}/`);
      await page.evaluate(async () => void (await import('/src/state/importStore.ts')).useImport.getState().importDemo().then((id) => (window.__id = id)));
      await page.waitForFunction(() => window.__id, null, { timeout: 90000 });
      const id = await page.evaluate(() => window.__id);
      await page.goto(`http://localhost:${port}/${l}/studio/${id}`);
      await page.waitForFunction(() => window.__studio?.getState().song);
      await page.waitForTimeout(1000);
      await visit('studio');
      const tabs = page.locator('[role=tab]:visible');
      for (let i = 0; i < (await tabs.count()); i++) {
        await tabs.nth(i).click().catch(() => {});
        await page.waitForTimeout(250);
        await visit(`studio-tab-${i}`);
      }
      // each menu button, and what its entries open
      const menus = await page.locator('button[aria-haspopup]:visible').count();
      for (let i = 0; i < menus; i++) {
        await page.locator('button[aria-haspopup]:visible').nth(i).click({ timeout: 4000 }).catch(() => {});
        await page.waitForTimeout(250);
        await visit(`studio-menu-${i}`);
        await page.keyboard.press('Escape');
        await page.waitForTimeout(120);
      }
      await page.keyboard.press('Shift+?');
      await page.waitForTimeout(300);
      await visit('studio-help');
      // the manga reminder: Japanese and Korean, once
      if (real) {
        await page.setViewportSize({ width: 402, height: 874 });
        const note = page.getByRole('alertdialog', { name: /漫画|만화/ });
        await page.goto(`http://localhost:${port}/${l}/`);
        const came = await note.waitFor({ timeout: 11000 }).then(() => true, () => false);
        ok(came === (l === 'ja' || l === 'ko'), `${l}: the manga reminder ${came ? 'comes' : 'doesn’t come'}`);
        if (came) {
          await page.waitForTimeout(600); // faded in
          if (shots) await page.screenshot({ path: path.join(shots, `${l}-manga.png`) });
          await note.getByRole('button').last().click();
          await page.reload();
          ok(!(await note.waitFor({ timeout: 10000 }).then(() => true, () => false)), `${l}: closed, it doesn’t come back`);
        }
      }
      ok(errors.length === 0, `${l}: no errors`, errors.slice(0, 4));
      if (real) ok(wide.length === 0, `${l}: nothing is wider than the screen`, wide.slice(0, 8));
      await ctx.close();
    }),
  );
  if (!real) {
    ok(left.size === 0, 'every text is a message');
    for (const [t, w] of left) console.log(`   [${w}] ${t}`);
  }
} finally {
  await browser.close();
  await server.close();
}
process.exit(failed ? 1 : 0);
