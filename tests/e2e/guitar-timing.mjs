/**
 * In-browser guitar transcription time for a 30 s clip, per model slot ("Normal", "High accuracy") and
 * WASM thread count, in headless Chromium (dev server, cross-origin isolated page so threads work):
 *
 *   node tests/e2e/guitar-timing.mjs [--port 5394] [--runs 2]
 *
 * The clip is the synthetic riff (tests/guitar/clip.ts) played twice and a bit, made here. Each slot is
 * timed on a fresh page (first run: model download from the local server, sha256 check, compile) and
 * again on the same page (model cached, worker warm). Prints a table; the numbers go into
 * src/lib/guitar/transcribe/slots.ts GUITAR_SECONDS_PER_MINUTE and docs/TRANSCRIPTION.md.
 */
import fs from 'node:fs';
import { createServer } from 'vite';

const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i < 0 ? def : args[i + 1];
};
const port = Number(opt('port', '5394'));
const runs = Number(opt('runs', '2'));
const { chromium } = await import('playwright');
const server = await createServer({ server: { port, strictPort: true, fs: { allow: [process.cwd(), fs.realpathSync('node_modules')] } }, logLevel: 'error' });
await server.listen();
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const rows = [];
try {
  for (const slot of ['normal', 'high']) {
    for (const threads of [1, 3]) {
      const ctx = await browser.newContext();
      const page = await ctx.newPage();
      await page.goto(`http://localhost:${port}/import`);
      const iso = await page.evaluate(() => crossOriginIsolated);
      for (let k = 0; k < runs; k++) {
        const r = await page.evaluate(
          async ({ slot, threads }) => {
            const clip = await import('/tests/guitar/clip.ts');
            const pluck = await import('/src/lib/guitar/pluck.ts');
            const g = await import('/src/lib/guitar/transcribe/index.ts');
            const notes = [];
            for (let rep = 0; rep < 3; rep++) for (const n of clip.CLIP_NOTES) if (n.start + rep * 14 < 30) notes.push({ ...n, start: n.start + rep * 14 });
            const audio = pluck.renderNotes(notes, 22050, 30, { seed: 3 }).map((v) => v * 0.45);
            const t0 = performance.now();
            const res = await g.runGuitarModel(audio, slot, undefined, undefined, { threads, release: false });
            return { ms: Math.round(performance.now() - t0), notes: res.notes.length, stats: res.stats, modelId: res.modelId };
          },
          { slot, threads },
        );
        rows.push({ slot, threads, isolated: iso, run: k === 0 ? 'first (download + compile)' : 'again (cached)', ...r });
        console.log(
          `${slot.padEnd(6)} threads ${threads} (${r.stats.threads} used) ${k === 0 ? 'first' : 'again'}: ${(r.ms / 1000).toFixed(2)} s for 30 s ` +
            `(load ${Math.round(r.stats.loadMs)} ms, compile ${Math.round(r.stats.createMs)} ms, spectrogram ${Math.round(r.stats.featureMs)} ms, ` +
            `model ${Math.round(r.stats.inferMs)} ms in ${r.stats.windows} windows, notes ${Math.round(r.stats.decodeMs)} ms) → ${(r.ms / 500).toFixed(1)} s per audio minute; ${r.notes} notes, ${r.modelId}`,
        );
      }
      await ctx.close();
    }
  }
} finally {
  await browser.close();
  await server.close();
}
console.log(JSON.stringify(rows));
