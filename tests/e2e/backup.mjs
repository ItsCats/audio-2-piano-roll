/**
 * My Library → Back up (components/library/BackupDialog.tsx) in Playwright Chromium (dev server): a library with a large
 * recording is saved to a file and brought back in another browser, and a second time it changes nothing.
 *
 *   node tests/e2e/backup.mjs [--shots DIR] [--mb 150]
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServer } from 'vite';
const opt = (n, d) => (process.argv.includes(`--${n}`) ? process.argv[process.argv.indexOf(`--${n}`) + 1] : d);
const shots = opt('shots', null);
const mb = Number(opt('mb', '150'));
const { chromium } = await import('playwright');
const port = 5372;
const url = `http://localhost:${port}`;
const server = await createServer({ server: { port, strictPort: true, hmr: false }, logLevel: 'error' });
await server.listen();
const browser = await chromium.launch();
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'p2v-backup-'));
let failed = 0;
const ok = (c, msg, d) => {
  console.log(`${c ? 'PASS' : 'FAIL'} ${msg}${!c && d !== undefined ? ` ${JSON.stringify(d)}` : ''}`);
  if (!c) failed++;
};
const errors = [];
const open = async (lang = '') => {
  const ctx = await browser.newContext({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 2, acceptDownloads: true });
  const page = await ctx.newPage();
  page.setDefaultTimeout(60_000);
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${url}${lang}/library`);
  await page.getByRole('heading', { level: 1 }).waitFor();
  return { ctx, page };
};
const shot = async (page, name) => {
  if (!shots) return;
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(shots, name) });
};
/** size, first and last bytes of a stored recording, and the song's notes */
const facts = (page) =>
  page.evaluate(async () => {
    const db = await import('/src/lib/storage/db.ts');
    const out = {};
    for (const s of await db.listSummaries()) {
      const x = await db.getStoredSong(s.id);
      const b = x.audio?.blob;
      const hash = b && [...new Uint8Array(await crypto.subtle.digest('SHA-256', await b.slice(Math.max(0, b.size - 5e6)).arrayBuffer()))].slice(0, 8).join();
      out[s.id] = [x.song.title, x.song.arrangements.hard.notes.length, x.song.favorite ?? false, b?.size ?? 0, x.audio?.name ?? '', hash ?? ''];
    }
    return out;
  });
try {
  const a = await open();
  await a.page.evaluate(async (mb) => {
    const id = await (await import('/src/state/importStore.ts')).useImport.getState().importDemo();
    const db = await import('/src/lib/storage/db.ts');
    const demo = await db.getSong(id);
    const parts = Array.from({ length: mb }, () => crypto.getRandomValues(new Uint8Array(65536))).map((x) => new Blob(Array(16).fill(x)));
    await db.saveSong({ ...demo, id: 'big-1', title: 'A Long Concert', hasAudio: true, favorite: true, source: { kind: 'audio', fileName: 'concert.wav' } });
    await db.saveAudio('big-1', new Blob(parts, { type: 'audio/wav' }), 'concert.wav');
    for (let i = 0; i < 3; i++) await db.saveSong({ ...demo, id: `s-${i}`, title: `Song / ${i}`, source: { kind: 'midi', fileName: 'a.mid' } });
  }, mb);
  await a.page.reload();
  const before = await facts(a.page);
  await shot(a.page, 'backup-library.png');
  await a.page.getByRole('button', { name: 'Back up' }).click();
  const save = a.page.getByRole('button', { name: 'Save backup' });
  await a.page.getByText(`Include the original recordings (${mb} MB)`).waitFor();
  await shot(a.page, 'backup-dialog.png');
  const t0 = Date.now();
  const [dl] = await Promise.all([a.page.waitForEvent('download'), save.click()]);
  const file = path.join(dir, dl.suggestedFilename());
  await dl.saveAs(file);
  await a.page.getByText('Your backup with 5 songs is ready.').waitFor();
  await shot(a.page, 'backup-saved.png');
  ok(/^Piano2Vision-backup-\d{4}-\d\d-\d\d\.p2v$/.test(dl.suggestedFilename()), `saved in ${((Date.now() - t0) / 1000).toFixed(1)} s, ${(fs.statSync(file).size / 2 ** 20).toFixed(0)} MB`);
  const listing = execFileSync('python3', ['-I', '-c', 'import sys,zipfile;z=zipfile.ZipFile(sys.argv[1]);print(z.testzip());print("\\n".join(z.namelist()))', file]).toString().trim().split('\n');
  ok(listing[0] === 'None' && listing.includes('backup.json') && listing.some((n) => /A Long Concert\/recording\.wav$/.test(n)), 'another program opens it as a ZIP and finds no errors', listing);
  await a.ctx.close();

  const b = await open();
  ok(Object.keys(await facts(b.page)).length === 0, 'another browser: an empty library');
  await b.page.getByRole('button', { name: 'Back up' }).click();
  ok(await b.page.getByRole('button', { name: 'Save backup' }).isDisabled(), 'nothing to save yet');
  await b.page.getByTestId('backup-file').setInputFiles(file);
  await b.page.getByText('Added 5 songs.').waitFor();
  await shot(b.page, 'backup-added.png');
  const after = await facts(b.page);
  ok(JSON.stringify(Object.entries(after).sort()) === JSON.stringify(Object.entries(before).sort()), 'every song, note and recording is back', { before, after });
  await b.page.getByTestId('backup-file').setInputFiles(file);
  await b.page.getByText('5 songs were already here and stayed as they are.').waitFor();
  ok(true, 'the same file again changes nothing');
  await b.page.getByTestId('backup-file').setInputFiles({ name: 'x.p2v', mimeType: 'application/octet-stream', buffer: Buffer.from('not a backup') });
  await b.page.getByRole('alert').filter({ hasText: 'This isn’t a Piano2Vision backup.' }).waitFor();
  ok(true, 'another kind of file is refused');
  await b.page.getByRole('button', { name: 'Close' }).first().click();
  await b.page.getByText('A Long Concert').first().click();
  await b.page.waitForURL(/\/studio\/big-1/);
  await b.page.waitForTimeout(1500);
  ok(!(await b.page.getByText(/not found|deleted/i).count()), 'a song brought back opens in the Studio');
  await b.ctx.close();

  const k = await open('/ko');
  await k.page.getByRole('button', { name: '백업', exact: true }).click();
  await k.page.getByTestId('backup-file').setInputFiles({ name: 'x.p2v', mimeType: 'application/octet-stream', buffer: Buffer.from('not a backup') });
  ok(/Piano2Vision 백업 파일이 아닙니다/.test(await k.page.getByRole('alert').innerText()), 'Korean, messages too');
  await shot(k.page, 'backup-ko.png');
  await k.ctx.close();
  ok(!errors.length, 'no page errors', errors);
} finally {
  await browser.close();
  await server.close();
  fs.rmSync(dir, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
