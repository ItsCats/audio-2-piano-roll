// The segmentation skips repeat runs of windows of one flat value (blank paper): the network runs once
// per value, and the page's classes stay exactly what running every window gives.
import { describe, expect, it } from 'vitest';
import { segment, type HomrInfer } from '../../../src/lib/omr/homr/pipeline';
import { argmaxClasses, extractPatch, masksFromClasses, PatchMerger, patchOrigins, WIN } from '../../../src/lib/omr/homr/preprocess';
import type { Img } from '../../../src/lib/omr/homr/cv';

const PLANE = WIN * WIN;

/** a stand-in network: per pixel, logits favor a class from the pixel's value and its place in the window */
function fakeInfer() {
  const runs: number[] = [];
  const infer = {
    async segment(windows: Float32Array, n: number) {
      runs.push(n);
      expect(windows.length).toBe(n * 3 * PLANE);
      const out = new Float32Array(n * 6 * PLANE);
      for (let k = 0; k < n; k++) {
        for (let i = 0; i < PLANE; i++) {
          const c = (windows[k * 3 * PLANE + i] + (i % 7)) % 6;
          out[k * 6 * PLANE + c * PLANE + i] = 1;
        }
      }
      return out;
    },
    transcribe: async () => [],
  } as unknown as HomrInfer;
  return { infer, runs };
}

function page(): Img {
  const w = 900;
  const h = 700;
  const d = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) d.fill(y < 350 ? 200 : 230, y * w, (y + 1) * w); // two kinds of blank paper
  for (const [x, y] of [[10, 10], [500, 100], [850, 650]]) d[y * w + x] = 3; // a few marks
  return { w, h, c: 1, d };
}

describe('homr reader: blank windows', () => {
  it('runs the network once per flat value and gives the same classes', async () => {
    const pre = page();
    const origins = patchOrigins(pre.w, pre.h);
    // every window through the stand-in network
    const merger = new PatchMerger(pre.w, pre.h);
    const win = new Float32Array(3 * PLANE);
    const cls = new Uint8Array(PLANE);
    const { infer: every } = fakeInfer();
    for (const [x, y] of origins) {
      extractPatch(pre, x, y, win);
      argmaxClasses(await every.segment(win, 1), 0, cls);
      merger.add(x, y, cls);
    }
    const want = masksFromClasses(merger.classes(), pre.w, pre.h);

    for (const segBatch of [1, 2, 3]) {
      const { infer, runs } = fakeInfer();
      const got = await segment(pre, infer, { segBatch });
      expect(got).toEqual(want);
      const ran = runs.reduce((a, b) => a + b, 0);
      // windows with a mark (3) + one per flat value (2) + windows mixing both papers (y 320 band)
      expect(ran).toBeLessThan(origins.length);
      expect(ran).toBeGreaterThanOrEqual(5);
    }
  });
});
