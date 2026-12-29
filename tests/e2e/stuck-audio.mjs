/**
 * A phone whose audio is stuck (iPhone Safari after an import: the AudioContext says "running" but its clock
 * stands still): Play must still start the song (src/lib/audio/player.ts watchClock). Chromium, with the first
 * AudioContext's clock frozen on purpose.
 *
 *   npm run build && node tests/e2e/stuck-audio.mjs [--dist=dist] [--port=5193]
 */
import { preview } from 'vite';

const arg = (n, d) => process.argv.find((a) => a.startsWith(`--${n}=`))?.split('=')[1] ?? d;
const { chromium } = await import('playwright');
const port = Number(arg('port', '5193'));
const server = await preview({ build: { outDir: arg('dist', 'dist') }, preview: { port, strictPort: true }, logLevel: 'error' });
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
let failed = false;
const check = (ok, what, info) => {
  failed ||= !ok;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${what}${ok || info === undefined ? '' : ` ${JSON.stringify(info)}`}`);
};
try {
  const page = await (await browser.newContext({ viewport: { width: 402, height: 874 } })).newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => {
    const Real = window.AudioContext;
    window.madeContexts = 0;
    window.AudioContext = class extends Real {
      constructor(o) {
        super(o);
        if (window.madeContexts++ === 0) Object.defineProperty(this, 'currentTime', { get: () => 0 });
      }
    };
  });
  await page.goto(`http://localhost:${port}/`);
  await page.getByRole('button', { name: 'Play the demo' }).click();
  const pos = page.locator('[aria-label^="Song position"]');
  await pos.waitFor({ timeout: 60000 });
  await page.getByRole('button', { name: 'Play (Space)' }).click();
  await page.getByRole('button', { name: 'Pause (Space)' }).waitFor({ timeout: 30000 });
  await page.waitForTimeout(6000);
  const at = Number(await pos.getAttribute('aria-valuenow'));
  check(at >= 2, 'the song plays although the first audio context is stuck', { at, contexts: await page.evaluate(() => window.madeContexts) });
  check((await page.evaluate(() => window.madeContexts)) === 2, 'on one new audio context');
  check(!errors.length, 'no page errors', errors);
} finally {
  await browser.close();
  await server.close();
}
process.exit(failed ? 1 : 0);
