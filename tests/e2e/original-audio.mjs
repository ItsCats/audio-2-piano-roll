/**
 * The song's own recording in the Guitar view, in Playwright Chromium (dev server):
 *
 *   node tests/e2e/original-audio.mjs [--port 5396]
 *
 * A song with a steady tone as its recording plays while the page is made to freeze (0.4 s of busy work every
 * 0.7 s, as a phone drawing the guitar might). What comes out of the recording's channel is recorded and must
 * have no gap: at normal speed, at half speed (same pitch) and over a loop. The recording must also be in step
 * with the notes, and not be decoded at all while it is turned off.
 */
import { createServer } from 'vite';

const i = process.argv.indexOf('--port');
const port = i < 0 ? 5396 : Number(process.argv[i + 1]);
const { chromium } = await import('playwright');
let failed = 0;
const ok = (cond, msg, detail) => {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${msg}${detail !== undefined ? ` ${JSON.stringify(detail)}` : ''}`);
  if (!cond) failed++;
};
const server = await createServer({ server: { port, strictPort: true, hmr: false }, logLevel: 'error' });
await server.listen();
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'], ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`http://localhost:${port}/studio`);
  await page.getByRole('button', { name: 'Demo' }).first().click();
  await page.waitForURL(/\/studio\/[^/]+$/, { timeout: 90000 });
  await page.waitForFunction(() => window.__studio?.getState().song);
  // the demo gets a guitar part and a recording: a 300 Hz tone, 40 s, with a click at 5 s
  await page.evaluate(async () => {
    const s = window.__studio.getState().song;
    const sr = 44100;
    const n = sr * 40;
    const b = new DataView(new ArrayBuffer(44 + n * 2));
    const w = (o, t) => [...t].forEach((c, k) => b.setUint8(o + k, c.charCodeAt(0)));
    w(0, 'RIFF'); b.setUint32(4, 36 + n * 2, true); w(8, 'WAVEfmt '); b.setUint32(16, 16, true); b.setUint16(20, 1, true); b.setUint16(22, 1, true);
    b.setUint32(24, sr, true); b.setUint32(28, sr * 2, true); b.setUint16(32, 2, true); b.setUint16(34, 16, true); w(36, 'data'); b.setUint32(40, n * 2, true);
    for (let k = 0; k < n; k++) b.setInt16(44 + k * 2, (Math.abs(k / sr - 5) < 0.002 ? 0.95 : 0.3 * Math.sin((2 * Math.PI * 300 * k) / sr)) * 32767, true);
    const blob = new Blob([b.buffer], { type: 'audio/wav' });
    const notes = Array.from({ length: 60 }, (_, k) => ({ id: k + 1, midi: 62, start: k * 0.5, dur: 0.2, vel: 0.8, string: 2, fret: 3 }));
    const part = { v: 1, id: 'g', name: 'Guitar', tuning: [64, 59, 55, 50, 45, 40], capo: 0, source: { kind: 'transcribed', input: 'guitar', model: 'normal', modelId: 'm' }, estimated: true, notes };
    await new Promise((res, rej) => {
      const r = indexedDB.open('pianovision');
      r.onsuccess = () => {
        const t = r.result.transaction(['songs', 'audio'], 'readwrite');
        t.objectStore('songs').put({ ...s, hasAudio: true, duration: 40, guitar: { v: 1, parts: [part] } });
        t.objectStore('audio').put({ blob, name: 'tone.wav', type: 'audio/wav' }, s.id);
        t.oncomplete = res;
        t.onerror = () => rej(t.error);
      };
    });
    localStorage.setItem('piano2vision-guitar', JSON.stringify({ view: true, source: 'guitar' }));
  });
  await page.reload();
  await page.getByTestId('guitar-view').waitFor({ timeout: 60000 });
  await page.waitForTimeout(1500);
  ok(await page.evaluate(() => !window.__pv.getPlayer().track && !window.__pv.getPlayer().originalLoading), 'turned off: the recording is not decoded');
  // a tab from before notes were measured: its recording is listened to when the guitar sound is used (the tone
  // never stops, so each note rings until the next one on its string)
  await page.waitForFunction(() => window.__studio.getState().song.guitar.parts[0].notes[3].how, null, { timeout: 30000 }).catch(() => {});
  const heard = await page.evaluate(() => window.__studio.getState().song.guitar.parts[0].notes);
  ok(heard.length === 60 && heard.slice(0, 59).every((n) => n.how?.env?.length >= 7 && Math.abs(n.dur - 0.5) < 0.03 && n.midi === 62 && n.string === 2), 'an older tab is listened to again: lengths and fades from the recording', heard[3]);
  await page.getByTestId('guitar-source').getByRole('radio', { name: 'Original' }).click();
  await page.waitForFunction(() => !!window.__pv.getPlayer().track, null, { timeout: 20000 });

  /** Plays from `from` for `seconds` with a page that keeps freezing; the recording's channel, as heard. */
  const play = (from, seconds, opts) =>
    page.evaluate(
      async ({ from, seconds, opts }) => {
        const p = window.__pv.getPlayer();
        const ctx = p.ctx;
        if (!ctx.__tap) {
          const url = URL.createObjectURL(new Blob(["registerProcessor('tap',class extends AudioWorkletProcessor{process(i){const c=i[0][0];this.port.postMessage([currentTime,c?c.slice():new Float32Array(128)]);return true}})"], { type: 'text/javascript' }));
          await ctx.audioWorklet.addModule(url);
          ctx.__tap = true;
        }
        const tap = new AudioWorkletNode(ctx, 'tap');
        const got = [];
        tap.port.onmessage = (e) => got.push(e.data);
        p.originalGain.connect(tap);
        tap.connect(ctx.destination);
        p.setOptions({ rate: 1, loop: null, ...opts });
        p.seek(from);
        await p.play();
        const a = p.anchors[0];
        const freeze = setInterval(() => {
          const t = performance.now();
          while (performance.now() - t < 400);
        }, 700);
        await new Promise((r) => setTimeout(r, seconds * 1000));
        clearInterval(freeze);
        p.pause();
        await new Promise((r) => setTimeout(r, 300));
        p.originalGain.disconnect(tap);
        const t0 = got[0][0];
        const sr = ctx.sampleRate;
        // (each block where its own time says. An overloaded machine's audio thread skips some: those are NaN, not
        // silence, and reported as `skipped`)
        const x = new Float32Array(Math.round((got.at(-1)[0] - t0) * sr) + 128).fill(NaN);
        const skipped = Math.round(x.length / 128) - got.length;
        for (const [at, d] of got) x.set(d, Math.round((at - t0) * sr));
        const i0 = Math.round((a.ctxTime + 0.05 - t0) * sr);
        const i1 = Math.min(x.length, i0 + Math.round((seconds - 0.4) * sr));
        // a gap: 4 ms in a row with nothing in them; the pitch from zero crossings; the click's place
        let gaps = 0;
        let zero = 0;
        let cross = 0;
        let peak = i0;
        for (let k = i0; k < i1; k++) {
          zero = Math.abs(x[k]) < 0.004 ? zero + 1 : 0;
          if (zero === Math.round(0.004 * sr)) gaps++;
          if (x[k - 1] <= 0 && x[k] > 0) cross++;
          if (x[k] > x[peak]) peak = k;
        }
        return { gaps, hz: Math.round(cross / ((i1 - i0) / sr)), clickAt: +(t0 + peak / sr - a.ctxTime).toFixed(3), blocks: got.length, skipped };
      },
      { from, seconds, opts },
    );
  const normal = await play(2, 7, {});
  // too many skipped would leave nothing to judge
  const judged = (r) => r.skipped < r.blocks * 0.05;
  ok(judged(normal) && normal.gaps === 0 && Math.abs(normal.hz - 300) <= 3, 'normal speed, page freezing: no gap', normal);
  ok(Math.abs(normal.clickAt - 3) < 0.01, 'in step with the notes: the click at 5 s comes 3 s after starting at 2 s', normal.clickAt);
  const half = await play(8, 6, { rate: 0.5 });
  ok(judged(half) && half.gaps === 0 && Math.abs(half.hz - 300) <= 4, 'half speed, page freezing: no gap, same pitch', half);
  const loop = await play(10, 6, { loop: { start: 10, end: 11.3 } });
  ok(judged(loop) && loop.gaps === 0 && Math.abs(loop.hz - 300) <= 4, 'looping 1.3 s, page freezing: no gap', loop);
  ok(errors.length === 0, 'no page errors', errors);
} finally {
  await browser.close();
  await server.close();
}
process.exit(failed ? 1 : 0);
