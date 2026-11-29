/**
 * Guitar tab files in Playwright Chromium (dev server):
 *
 *   node tests/e2e/guitar-tab.mjs [--port 5394] [--shots DIR]
 *
 *  - a Guitar Pro file (.gp, written here by alphaTab's own exporter from a small made-up tab: a lead
 *    guitar in drop D with a capo, and a bass; a repeat) dropped on the Import page's "MIDI / Sheet
 *    music" tab opens in the Guitar view with the file's own strings and frets, its tuning and capo,
 *    and a part picker for the second track;
 *  - "Guitar tab (MusicXML)" in the Export menu saves the tab, which reads back with the same notes;
 *  - the same on an iPhone 14 (portrait): no sideways scroll.
 * Screenshots go to --shots (default: the OS temp folder), never into the repo.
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
const shots = opt('shots', fs.mkdtempSync(path.join(os.tmpdir(), 'p2v-tab-')));
fs.mkdirSync(shots, { recursive: true });
const { chromium, devices } = await import('playwright');
let failed = 0;
const ok = (cond, msg, detail) => {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${msg}${detail !== undefined ? ` ${JSON.stringify(detail)}` : ''}`);
  if (!cond) failed++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const server = await createServer({ server: { port, strictPort: true, fs: { allow: [process.cwd(), fs.realpathSync('node_modules')] } }, logLevel: 'error' });
await server.listen();
const base = `http://localhost:${port}`;
const at = await server.ssrLoadModule('@coderline/alphatab/core');
const TEX = `\\title "Tab test" \\tempo 100 .
\\track "Lead" \\staff {tabs} \\tuning (E4 B3 G3 D3 A2 D2) \\capo 2 .
\\ro :4 0.6 2.5 2.4 (3.2 0.1) | \\rc 2 5.1 7.2 0.1 4.3 | :2 (0.6 0.5 0.4) 7.1 |
\\track "Bass" \\staff {tabs} \\tuning (G2 D2 A1 E1) .
\\ro :2 0.4 2.3 | \\rc 2 :1 3.2 | :1 0.3 |`;
const score = at.importer.ScoreLoader.loadAlphaTex(TEX);
const gp = Buffer.from(new at.exporter.Gp7Exporter().export(score, new at.Settings()));
const file = { name: 'Tab test.gp', mimeType: 'application/octet-stream', buffer: gp };
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});

try {
  for (const [dev, opts] of [['desktop', { viewport: { width: 1440, height: 900 }, acceptDownloads: true }], ['iphone14', { ...devices['iPhone 14'], acceptDownloads: true }]]) {
    const ctx = await browser.newContext(opts);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${base}/import?tab=midi`);
    await page.getByText('Drop a MIDI, sheet-music or guitar tab file').waitFor({ timeout: 30000 });
    ok((await page.getByText('Guitar Pro (.gp, .gpx, .gp5)').count()) > 0, `${dev}: the Import page says Guitar Pro files open here`);
    await page.locator('input[type="file"]').first().setInputFiles(file);
    await page.waitForURL(/\/studio\/[^/]+$/, { timeout: 90000 });
    await page.getByTestId('guitar-view').waitFor({ timeout: 30000 });
    const song = await page.evaluate(() => {
      const s = window.__studio.getState().song;
      return { title: s.title, parts: s.guitar.parts.map((p) => ({ name: p.name, tuning: p.tuning, capo: p.capo, source: p.source, notes: p.notes.map((n) => `${n.string}:${n.fret}`) })), piano: s.arrangements.hard.notes.length };
    });
    ok(song.parts.length === 2 && song.parts[0].name === 'Lead' && song.parts[1].name === 'Bass', `${dev}: a guitar part per track`, song.parts.map((p) => p.name));
    const lead = song.parts[0];
    ok(lead.source.kind === 'tab-file' && lead.source.format === 'gp' && lead.capo === 2 && lead.tuning.join() === '64,59,55,50,45,38', `${dev}: the file's tuning (drop D) and capo`, { tuning: lead.tuning, capo: lead.capo });
    // (a chord lists its high string first)
    ok(lead.notes.slice(0, 5).join(' ') === '6:0 5:2 4:2 1:0 2:3', `${dev}: the file's own strings and frets, in order`, lead.notes.slice(0, 5));
    // the two bars with the repeat play twice, then the last bar: 9 + 9 + 4
    ok(lead.notes.length === 22, `${dev}: the repeat is played`, lead.notes.length);
    await page.evaluate(() => window.__pv.getPlayer().seek(0.05));
    await sleep(500);
    const words = await page.getByTestId('guitar-now').textContent();
    ok(/^Now: .*/.test(words ?? ''), `${dev}: the Guitar view says what is played`, words);
    // the Guitar tab: where the part came from, its tuning, the part picker
    if (dev === 'desktop') {
      await page.locator('aside [role="tab"]', { hasText: 'Guitar' }).click();
      const src = await page.getByTestId('guitar-part-source').textContent();
      ok(/Guitar Pro file/.test(src ?? ''), `${dev}: the Guitar tab says the tab is from the file`, src);
      const tuning = await page.getByTestId('guitar-tuning').textContent();
      ok(tuning === 'Drop D tuning (D A D G B E), capo on fret 2.', `${dev}: the Guitar tab shows the tuning and capo`, tuning);
      await page.screenshot({ path: path.join(shots, `${dev}-tab-lead.png`) });
      await page.getByLabel('Part').selectOption({ label: 'Bass' });
      await sleep(500);
      const active = await page.evaluate(() => window.__studio.getState().song.guitar.active);
      const bassId = await page.evaluate(() => window.__studio.getState().song.guitar.parts[1].id);
      ok(active === bassId, `${dev}: the part picker shows the bass`);
      const bassTuning = await page.getByTestId('guitar-tuning').textContent();
      ok(bassTuning === 'Standard bass tuning (E A D G), no capo.', `${dev}: the bass's own tuning`, bassTuning);
      await page.evaluate(() => window.__pv.getPlayer().seek(0.05));
      await sleep(400);
      await page.screenshot({ path: path.join(shots, `${dev}-tab-bass.png`) });
      await page.getByLabel('Part').selectOption({ label: 'Lead' });
      await sleep(300);
    } else {
      const scroll = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
      ok(scroll[0] <= scroll[1], `${dev}: no sideways page scroll`, scroll);
      await page.screenshot({ path: path.join(shots, `${dev}-tab.png`) });
    }
    // export the tab
    await page.getByRole('button', { name: 'Export', exact: true }).first().click();
    const item = page.getByText('Guitar tab (MusicXML)');
    ok(await item.isVisible(), `${dev}: the Export menu has "Guitar tab (MusicXML)"`);
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 20000 }), item.click()]);
    const saved = path.join(shots, `${dev}-${dl.suggestedFilename()}`);
    await dl.saveAs(saved);
    const xml = fs.readFileSync(saved, 'utf8');
    ok(dl.suggestedFilename() === 'Tab test (guitar tab).musicxml' && xml.includes('<sign>TAB</sign>') && xml.includes('<capo>2</capo>'), `${dev}: the tab file is saved, with a tab staff and the capo`, dl.suggestedFilename());
    const back = await page.evaluate(async (text) => {
      const { importMusicXml } = await import('/src/lib/score/index.ts');
      const p = importMusicXml(text, { fileName: 'x.musicxml' });
      return p.guitar?.[0]?.notes.map((n) => `${n.string}:${n.fret}`) ?? [];
    }, xml);
    ok([...back].sort().join(' ') === [...lead.notes].sort().join(' '), `${dev}: the saved tab reads back with the same strings and frets`, { back: back.length, lead: lead.notes.length });
    ok(errors.length === 0, `${dev}: no page errors`, errors);
    await ctx.close();
  }
} catch (e) {
  console.log('FAIL', e.stack || e.message);
  failed++;
} finally {
  await browser.close();
  await server.close();
}
console.log(`screenshots: ${shots}`);
process.exit(failed ? 1 : 0);
