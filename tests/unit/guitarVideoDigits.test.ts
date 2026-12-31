/**
 * The number reader of the tab-in-a-video import (public/models/guitar/tab-digits.onnx, run here with
 * onnxruntime-web in Node) on tab strips drawn in three fonts it never practiced on, dark on light and light
 * on dark: every number, on its string and in its place.
 */
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as ort from 'onnxruntime-web';
import { describe, expect, it } from 'vitest';
import { band, readNumbers, type RunDigits } from '../../src/lib/guitar/video/digits';

const FILE = join(process.cwd(), 'public/models/guitar/tab-digits.onnx');
const { strips } = JSON.parse(gunzipSync(readFileSync(join(process.cwd(), 'tests/unit/__golden__/tab-strips.json.gz'))).toString()) as { strips: { w: number; h: number; gray: string; numbers: [number, number, number][] }[] };

describe('reading the numbers of a tab', () => {
  it('the page asks for this very file', () => {
    const sha = createHash('sha256').update(readFileSync(FILE)).digest('hex').slice(0, 8);
    expect(readFileSync(join(process.cwd(), 'src/lib/guitar/video/index.ts'), 'utf8')).toContain(`tab-digits.onnx?v=${sha}`);
  });
  it('every number in fonts it never saw', { timeout: 60_000 }, async () => {
    ort.env.wasm.numThreads = 1;
    const s = await ort.InferenceSession.create(new Uint8Array(readFileSync(FILE)), { executionProviders: ['wasm'] });
    const run: RunDigits = async (x, n, w) => (await s.run({ strip: new ort.Tensor('float32', x, [n, 1, 40, w]) })).numbers.data as Float32Array;
    let right = 0;
    let all = 0;
    let read = 0;
    for (const t of strips) {
      const got = await readNumbers({ w: t.w, h: t.h, data: new Uint8Array(Buffer.from(t.gray, 'base64')) }, 6, run);
      read += got.length;
      all += t.numbers.length;
      right += t.numbers.filter(([k, x, f]) => got.some((g) => g.string === k && g.fret === f && Math.abs(g.x - x) <= 6)).length;
    }
    expect(all).toBeGreaterThan(50);
    expect(right / all).toBeGreaterThanOrEqual(0.97);
    expect(read).toBeLessThanOrEqual(all + 1);
  });
  it('a long strip is read in overlapping parts without losing or doubling a number', { timeout: 60_000 }, async () => {
    // a "network" that says fret 7 wherever the middle row is bright
    const w = 2500;
    const data = new Uint8Array(w * 180);
    const at = [10, 500, 958, 1000, 1024, 1900, 2490];
    for (const x of at) for (let y = 90; y < 110; y++) for (let u = -3; u <= 3; u++) data[y * w + x + u] = 255;
    const run: RunDigits = async (x, n, width) => {
      const c = width / 4;
      const out = new Float32Array(n * 28 * c);
      for (let i = 0; i < n; i++) for (let j = 0; j < c; j++) out[(i * 28 + (x[(i * 40 + 20) * width + j * 4 + 2] > 1.2 ? 8 : 0)) * c + j] = 12;
      return out;
    };
    const got = (await readNumbers({ w, h: 180, data }, 6, run)).filter((g) => g.string === 3);
    expect(got.map((g) => g.fret)).toEqual(at.map(() => 7));
    got.forEach((g, i) => expect(Math.abs(g.x - at[i])).toBeLessThanOrEqual(5));
    expect(band({ w, h: 180, data }, 0)).toHaveLength(40 * w);
  });
});
