// dilate / erode (cv.ts) against the definition: per pixel the max / min over the kernel's set
// entries inside the image (OpenCV's default border never counts), for rectangles and ellipses.
import { describe, expect, it } from 'vitest';
import { dilate, erode, img, rectKernel, structuringElement, type Img, type Kernel } from '../../../src/lib/omr/homr/cv';

function reference(src: Img, k: Kernel, max: boolean): Uint8Array {
  const { w, h } = src;
  const ax = Math.trunc(k.w / 2);
  const ay = Math.trunc(k.h / 2);
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let v = max ? 0 : 255;
      for (let i = 0; i < k.h; i++) {
        for (let j = 0; j < k.w; j++) {
          const yy = y + i - ay;
          const xx = x + j - ax;
          if (!k.m[i * k.w + j] || yy < 0 || yy >= h || xx < 0 || xx >= w) continue;
          const p = src.d[yy * w + xx];
          v = max ? Math.max(v, p) : Math.min(v, p);
        }
      }
      out[y * w + x] = v;
    }
  }
  return out;
}

describe('homr reader: dilate / erode', () => {
  it('match the definition', () => {
    let seed = 7;
    const rnd = () => (seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296;
    const kernels = [rectKernel(7, 7), rectKernel(9, 9), rectKernel(3, 5), rectKernel(1, 1), rectKernel(2, 4), structuringElement('ellipse', 1, 2), structuringElement('ellipse', 1, 5), structuringElement('ellipse', 5, 35), structuringElement('ellipse', 7, 9)];
    for (const [w, h] of [[1, 1], [3, 2], [37, 23], [90, 70], [1, 40], [130, 3]]) {
      for (const binary of [true, false]) {
        const a = img(w, h);
        for (let i = 0; i < a.d.length; i++) a.d[i] = binary ? (rnd() < 0.1 ? 1 : 0) : Math.floor(rnd() * 256);
        for (const k of kernels) {
          expect(dilate(a, k).d).toEqual(reference(a, k, true));
          expect(erode(a, k).d).toEqual(reference(a, k, false));
        }
      }
    }
  });
});
