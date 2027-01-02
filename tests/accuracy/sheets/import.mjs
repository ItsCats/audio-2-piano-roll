/**
 * Every recording through the app's real import (production build, Piano solo with its default model): WORK/audio/ID.mp3 →
 * WORK/songs/ID.json (notes, beats, key as the app stores them). Songs already there are kept.
 *
 *   node tests/accuracy/sheets/import.mjs WORK DIST [--out songs] [--port 5480] [ids…]
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i < 0 ? def : args.splice(i, 2)[1];
};
const [out, port] = [opt('out', 'songs'), opt('port', '5480')];
const [work, dist, ...only] = args;
const folder = path.join(work, out);
fs.mkdirSync(folder, { recursive: true });
const ids = (only.length ? only : fs.readdirSync(path.join(work, 'audio')).map((f) => f.replace(/\.mp3$/, ''))).filter((id) => !fs.existsSync(path.join(folder, `${id}.json`)));
const server = spawn('python3', [path.join(root, 'tests/e2e/isolation.server.py'), path.resolve(dist), path.join(root, 'netlify.toml'), port], { stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 900));
const browser = await chromium.launch();
try {
  for (const id of ids) {
    const t0 = Date.now();
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'en-US' });
    const page = await ctx.newPage();
    try {
      await page.goto(`http://127.0.0.1:${port}/import?tab=audio`);
      await page.getByText('Piano solo', { exact: true }).first().click();
      await page.locator('input[type=file]:not([data-testid])').first().setInputFiles(path.join(work, 'audio', `${id}.mp3`));
      await page.waitForURL(/\/studio\/[^/]+$/, { timeout: 15 * 60_000 });
      await page.waitForTimeout(700);
      const song = await page.evaluate(
        () =>
          new Promise((resolve) => {
            const q = indexedDB.open('pianovision');
            q.onsuccess = () => {
              q.result.transaction('songs').objectStore('songs').getAll().onsuccess = (e) => {
                const s = e.target.result.at(-1);
                resolve({ duration: s.duration, key: s.key, tempo: s.tempo, base: s.base, hard: s.arrangements.hard.notes });
              };
            };
          }),
      );
      fs.writeFileSync(path.join(folder, `${id}.json`), JSON.stringify(song));
      console.log(`${id}: ${Math.round((Date.now() - t0) / 1000)} s, ${song.tempo.beatsPerBar}/${song.tempo.beatUnit ?? 4} at ${song.tempo.bpm}, ${song.key.name}`);
    } catch (err) {
      console.log(`${id}: FAILED ${err.message.split('\n')[0]}`);
    }
    await ctx.close();
  }
} finally {
  await browser.close();
  server.kill();
}
