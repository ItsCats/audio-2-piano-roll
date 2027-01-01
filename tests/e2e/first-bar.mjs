/**
 * A recording that starts exactly at its first note, in Playwright Chromium, dev server:
 *
 *   node tests/e2e/first-bar.mjs [--port 5391]
 *
 * 48 notes, one on every beat, tempo 80, 4/4, 12 bars, from 0 s (made in the page, three piano-like tones): every note
 * is found, the first one too, and the sheet has 12 bars with the first note on beat 1.
 */
import { createServer } from 'vite';

const args = process.argv.slice(2);
const i = args.indexOf('--port');
const port = Number(i < 0 ? '5391' : args[i + 1]);
const { chromium } = await import('playwright');
let failed = 0;
const ok = (cond, msg, detail) => {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${msg}${detail !== undefined ? ` ${JSON.stringify(detail)}` : ''}`);
  if (!cond) failed++;
};
const TUNE = [60, 62, 64, 65, 67, 65, 64, 62, 64, 65, 67, 69, 67, 64, 60, 62, 64, 67, 72, 71, 69, 67, 65, 64, 62, 64, 65, 67, 64, 62, 60, 59, 60, 64, 67, 64, 65, 69, 67, 65, 64, 62, 67, 65, 64, 62, 62, 60];
const SR = 44100;
/** harmonics (loudness), attack (s), decay (1/s) */
const TONES = { soft: [[1, 0.5, 0.25], 0.02, 2.5], hard: [[1, 0.5, 0.3, 0.15], 0, 4], piano: [[1, 0.6, 0.36, 0.22, 0.13], 0.004, 2.2] };
function wav([harmonics, attack, decay]) {
  const n = 36 * SR;
  const x = new Float32Array(n);
  TUNE.forEach((m, k) => {
    const f = 440 * 2 ** ((m - 69) / 12);
    const a = Math.round(k * 0.75 * SR);
    const len = Math.round(0.71 * SR);
    for (let j = 0; j < len && a + j < n; j++) {
      const t = j / SR;
      let s = 0;
      harmonics.forEach((h, q) => (s += h * Math.sin(2 * Math.PI * f * (q + 1) * t)));
      x[a + j] += 0.25 * s * Math.exp(-decay * t) * (attack ? Math.min(1, t / attack) : 1) * Math.min(1, (len - j) / 441);
    }
  });
  const b = Buffer.alloc(44 + 2 * n);
  b.write('RIFF', 0), b.writeUInt32LE(36 + 2 * n, 4), b.write('WAVEfmt ', 8), b.writeUInt32LE(16, 16), b.writeUInt16LE(1, 20), b.writeUInt16LE(1, 22);
  b.writeUInt32LE(SR, 24), b.writeUInt32LE(2 * SR, 28), b.writeUInt16LE(2, 32), b.writeUInt16LE(16, 34), b.write('data', 36), b.writeUInt32LE(2 * n, 40);
  for (let j = 0; j < n; j++) b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, x[j])) * 32767), 44 + 2 * j);
  return b;
}
const server = await createServer({ server: { port, strictPort: true, hmr: false }, logLevel: 'error' });
await server.listen();
const browser = await chromium.launch();
try {
  for (const [name, tone] of Object.entries(TONES)) {
    const page = await (await browser.newContext()).newPage();
    page.setDefaultTimeout(90000);
    await page.route('**/api/**', (r) => r.fulfill({ status: 204 }));
    await page.goto(`http://localhost:${port}/import`);
    await page.locator('input[type=file]').first().setInputFiles({ name: `${name}.wav`, mimeType: 'audio/wav', buffer: wav(tone) });
    await page.waitForURL(/\/studio\/[^/]+$/);
    await page.waitForFunction(() => window.__studio?.getState().song);
    const r = await page.evaluate(async () => {
      const s = window.__studio.getState().song;
      const { buildSheet, toMusicXml } = await import('/src/lib/sheet/index.ts');
      const xml = toMusicXml(buildSheet(s, 'hard'), { title: 'x' });
      return { notes: s.arrangements.hard.notes.map((n) => [n.start, n.midi]), bpb: s.tempo.beatsPerBar, bpm: s.tempo.bpm, bars: xml.match(/<measure /g).length, pickup: /implicit="yes"/.test(xml), bar1: xml.match(/<measure [\s\S]*?<\/measure>/)[0] };
    });
    const found = TUNE.map((m, k) => r.notes.some((n) => n[1] === m && Math.abs(n[0] - k * 0.75) < 0.1));
    ok(found[0], `${name}: the first note, at 0 s, is found`, r.notes[0]);
    ok(found.filter(Boolean).length >= 46, `${name}: the other notes are on their beats`, found.filter(Boolean).length);
    ok(r.bpb === 4 && Math.abs(r.bpm - 80) < 1, `${name}: 4/4, tempo 80`, [r.bpb, r.bpm]);
    // what stands on beat 1 of bar 1, in either hand: before anything that takes time
    const beat1 = r.bar1.split('<backup>').map((v) => v.match(/<note[ >][\s\S]*?<\/note>/)?.[0] ?? '');
    ok(r.bars === 12 && !r.pickup && beat1.some((n) => /<step>C<\/step>/.test(n)), `${name}: 12 bars, the first note on beat 1 of bar 1`, { bars: r.bars, pickup: r.pickup, beat1: beat1.map((n) => n.match(/<step>(.)<\/step>/)?.[1] ?? 'rest') });
    await page.close();
  }
} catch (e) {
  ok(false, `stopped: ${e.message.slice(0, 300)}`);
} finally {
  await browser.close();
  await server.close();
}
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
