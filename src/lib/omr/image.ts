/**
 * Small grayscale image toolkit for sheet-music reading (src/lib/omr). Pure TypeScript, no DOM, so it
 * runs in the OMR worker and in Node tests. Gray images are 8-bit, white paper = 255, ink near 0.
 *
 * The operations mirror the OpenCV calls of the research prototype (resize INTER_AREA, warpPerspective,
 * morphological close/open, adaptive mean threshold, Otsu) closely enough for staff finding; they are not
 * bit-exact.
 */
import { homography } from '../geom/homography';

export interface Gray {
  w: number;
  h: number;
  /** row-major, w * h bytes */
  d: Uint8Array;
}

/** A page outline: top-left, top-right, bottom-right, bottom-left corners in image pixels. */
export type Quad = [[number, number], [number, number], [number, number], [number, number]];

export function gray(w: number, h: number, fill = 255): Gray {
  const d = new Uint8Array(w * h);
  if (fill) d.fill(fill);
  return { w, h, d };
}

/** RGBA (canvas ImageData layout) → gray, ITU-R BT.601 weights like OpenCV's BGR2GRAY. */
export function grayFromRGBA(rgba: Uint8Array | Uint8ClampedArray, w: number, h: number): Gray {
  const d = new Uint8Array(w * h);
  for (let i = 0, j = 0; i < d.length; i++, j += 4) {
    // alpha-composite onto white (transparent PDF backgrounds)
    const a = rgba[j + 3];
    const v = 0.299 * rgba[j] + 0.587 * rgba[j + 1] + 0.114 * rgba[j + 2];
    d[i] = a === 255 ? Math.round(v) : Math.round((v * a + 255 * (255 - a)) / 255);
  }
  return { w, h, d };
}

// ------------------------------------------------------------------ resampling

/**
 * One axis of an area-averaging resample (each output sample is the mean of the input interval it
 * covers; enlarging falls back to linear interpolation).
 */
function resampleAxis(src: Float32Array, n: number, stride: number, count: number, lineStride: number, m: number, out: Float32Array, outStride: number, outLineStride: number) {
  const scale = n / m;
  if (scale <= 1) {
    for (let l = 0; l < count; l++) {
      const s0 = l * lineStride;
      const o0 = l * outLineStride;
      for (let i = 0; i < m; i++) {
        const x = Math.max(0, Math.min(n - 1, (i + 0.5) * scale - 0.5));
        const xi = Math.floor(x);
        const f = x - xi;
        const a = src[s0 + xi * stride];
        const b = src[s0 + Math.min(n - 1, xi + 1) * stride];
        out[o0 + i * outStride] = a + (b - a) * f;
      }
    }
    return;
  }
  for (let l = 0; l < count; l++) {
    const s0 = l * lineStride;
    const o0 = l * outLineStride;
    for (let i = 0; i < m; i++) {
      const a = i * scale;
      const b = a + scale;
      let sum = 0;
      let k = Math.floor(a);
      const kb = Math.min(n, Math.ceil(b));
      for (; k < kb; k++) {
        const lo = Math.max(a, k);
        const hi = Math.min(b, k + 1);
        sum += src[s0 + k * stride] * (hi - lo);
      }
      out[o0 + i * outStride] = sum / scale;
    }
  }
}

/** Resize to nw x nh: area averaging when shrinking (like INTER_AREA), linear when enlarging. */
export function resize(img: Gray, nw: number, nh: number): Gray {
  nw = Math.max(1, Math.round(nw));
  nh = Math.max(1, Math.round(nh));
  if (nw === img.w && nh === img.h) return { w: nw, h: nh, d: img.d.slice() };
  const src = new Float32Array(img.d);
  // horizontal: h rows of w → nw
  const tmp = new Float32Array(nw * img.h);
  resampleAxis(src, img.w, 1, img.h, img.w, nw, tmp, 1, nw);
  // vertical: nw columns of h → nh
  const out = new Float32Array(nw * nh);
  resampleAxis(tmp, img.h, nw, nw, 1, nh, out, nw, 1);
  const d = new Uint8Array(nw * nh);
  for (let i = 0; i < d.length; i++) d[i] = out[i] < 0 ? 0 : out[i] > 255 ? 255 : Math.round(out[i]);
  return { w: nw, h: nh, d };
}

// ------------------------------------------------------------------ geometry

/** 3x3 homography (row-major): shared with the hands video (lib/geom/homography.ts). */
export { homography };

// ------------------------------------------------------------------ filters

/** Running max (dilate) or min (erode) over a window of `k` samples along one axis (van Herk / Gil-Werman). */
function runningExtreme(src: Uint8Array, n: number, stride: number, count: number, lineStride: number, k: number, max: boolean, out: Uint8Array) {
  const r = k >> 1;
  const len = n + 2 * r;
  const pad = max ? 0 : 255;
  const buf = new Uint8Array(len);
  const g = new Uint8Array(len);
  const hBuf = new Uint8Array(len);
  const op = max ? (a: number, b: number) => (a > b ? a : b) : (a: number, b: number) => (a < b ? a : b);
  for (let l = 0; l < count; l++) {
    const s0 = l * lineStride;
    buf.fill(pad);
    for (let i = 0; i < n; i++) buf[i + r] = src[s0 + i * stride];
    for (let i = 0; i < len; i++) g[i] = i % k === 0 ? buf[i] : op(g[i - 1], buf[i]);
    for (let i = len - 1; i >= 0; i--) hBuf[i] = i === len - 1 || (i + 1) % k === 0 ? buf[i] : op(hBuf[i + 1], buf[i]);
    for (let i = 0; i < n; i++) {
      // window [i, i + k - 1] in padded coordinates
      const a = hBuf[i];
      const b = g[Math.min(len - 1, i + k - 1)];
      out[s0 + i * stride] = op(a, b);
    }
  }
}

/** Grayscale dilation (max) or erosion (min) with a kw x kh rectangle. */
export function rectFilter(img: Gray, kw: number, kh: number, max: boolean): Gray {
  let d = img.d;
  if (kw > 1) {
    const o = new Uint8Array(d.length);
    runningExtreme(d, img.w, 1, img.h, img.w, kw, max, o);
    d = o;
  }
  if (kh > 1) {
    const o = new Uint8Array(d.length);
    runningExtreme(d, img.h, img.w, img.w, 1, kh, max, o);
    d = o;
  }
  return { w: img.w, h: img.h, d: d === img.d ? d.slice() : d };
}

/** Morphological closing (max then min): removes dark details smaller than the kernel. */
export function close(img: Gray, kw: number, kh = kw): Gray {
  return rectFilter(rectFilter(img, kw, kh, true), kw, kh, false);
}

/** Box blur of radius r along both axes (running sums, clamped edges), float output. */
function boxBlurF(src: Float32Array, w: number, h: number, r: number): Float32Array {
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  const win = 2 * r + 1;
  for (let y = 0; y < h; y++) {
    const o = y * w;
    let s = 0;
    for (let i = -r; i <= r; i++) s += src[o + Math.min(w - 1, Math.max(0, i))];
    for (let x = 0; x < w; x++) {
      tmp[o + x] = s / win;
      s += src[o + Math.min(w - 1, x + r + 1)] - src[o + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < w; x++) {
    let s = 0;
    for (let i = -r; i <= r; i++) s += tmp[Math.min(h - 1, Math.max(0, i)) * w + x];
    for (let y = 0; y < h; y++) {
      out[y * w + x] = s / win;
      s += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
    }
  }
  return out;
}

/** Approximate Gaussian blur (three box blurs), float output. */
export function gaussianF(img: Gray | { w: number; h: number; d: Float32Array }, sigma: number): Float32Array {
  let f = img.d instanceof Float32Array ? img.d : new Float32Array(img.d);
  if (sigma <= 0.3) return f.slice();
  // box radius for 3 passes with the same variance: sigma^2 = 3 * ((2r+1)^2 - 1) / 12
  const r = Math.max(1, Math.round((Math.sqrt(4 * sigma * sigma + 1) - 1) / 2));
  for (let i = 0; i < 3; i++) f = boxBlurF(f, img.w, img.h, r);
  return f;
}

/** Otsu's threshold of an 8-bit image. */
export function otsu(d: Uint8Array): number {
  const hist = new Float64Array(256);
  for (let i = 0; i < d.length; i++) hist[d[i]]++;
  const total = d.length;
  let sum = 0;
  for (let v = 0; v < 256; v++) sum += v * hist[v];
  let sumB = 0;
  let wB = 0;
  let best = 0;
  let thr = 127;
  for (let v = 0; v < 256; v++) {
    wB += hist[v];
    if (!wB) continue;
    const wF = total - wB;
    if (!wF) break;
    sumB += v * hist[v];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > best) {
      best = between;
      thr = v;
    }
  }
  return thr;
}

/** Float image → clamped 8-bit gray. */
export function toGray(f: Float32Array, w: number, h: number): Gray {
  const d = new Uint8Array(w * h);
  for (let i = 0; i < d.length; i++) d[i] = f[i] < 0 ? 0 : f[i] > 255 ? 255 : Math.round(f[i]);
  return { w, h, d };
}
