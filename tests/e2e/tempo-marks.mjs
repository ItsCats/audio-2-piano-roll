/**
 * Tempo changes read from page pictures, in Playwright Chromium (dev server): made-up pieces with known metronome marks
 * (tempo-marks.ts) as a clean page, a small blurry screenshot and a tilted photo. Every mark has to be found on its bar,
 * nothing else may be, and the import screen's Tempo box has to get the first one.
 *
 *   node tests/e2e/tempo-marks.mjs [--from 1] [--to 2] [--kinds clean,small,photo] [--threads 3] [--port 5444]
 *
 * About 15 s per page. Measured 2027-01-02 on pieces 1–20 (54 pages; 13–18 without the clean one): 148 of 148 marks, none wrong.
 */
import { createServer } from 'vite';

const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i < 0 ? def : args[i + 1];
};
const [from, to, threads, port] = [+opt('from', '1'), +opt('to', '2'), +opt('threads', '3'), +opt('port', '5444')];
const kinds = opt('kinds', 'clean,small,photo').split(',');
const { chromium } = await import('playwright');
const server = await createServer({ server: { port, strictPort: true, hmr: false }, logLevel: 'error' });
await server.listen();
const browser = await chromium.launch();
let failed = 0;
const sum = { marks: 0, right: 0, wrong: 0, starts: 0, pages: 0 };
try {
  const page = await browser.newPage();
  page.on('pageerror', (e) => (failed++, console.log('page error', e.message)));
  await page.goto(`http://localhost:${port}/tests/e2e/tempo-marks.html?coi=1`);
  await page.waitForFunction(() => document.getElementById('log')?.textContent === 'ready', null, { timeout: 120_000 });
  for (let seed = from; seed <= to; seed++)
    for (const kind of kinds) {
      const r = await page.evaluate(([s, k, t]) => window.readPage(s, k, t), [seed, kind, threads]);
      const right = r.marks.filter(([bar, bpm]) => r.found.some((f) => f[0] === bar && f[1] === bpm)).length;
      const wrong = r.found.length - right;
      const start = r.start === r.marks[0][1];
      sum.pages++;
      sum.marks += r.marks.length;
      sum.right += right;
      sum.wrong += wrong;
      sum.starts += start ? 1 : 0;
      const ok = right === r.marks.length && !wrong && start;
      if (!ok) failed++;
      console.log(`${ok ? 'PASS' : 'FAIL'} piece ${seed} ${kind}: ${right} of ${r.marks.length} marks on ${r.bars} bars${ok ? '' : ` ${JSON.stringify(r)}`}`);
    }
} finally {
  await browser.close();
  await server.close();
}
console.log(`${failed ? 'FAILED' : 'ALL PASSED'}: ${sum.right} of ${sum.marks} marks right, ${sum.wrong} wrong, ${sum.starts} of ${sum.pages} starting tempos`);
process.exit(failed ? 1 : 0);
