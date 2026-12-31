/** Small gray pictures and the few operations the tab reader needs. Pure: no DOM. */

export interface Gray {
  w: number;
  h: number;
  /** row by row, 0..255 */
  data: Float32Array | Uint8Array;
}

/** The median of the first `n` values of `a` (which is reordered). Quickselect: much faster than sorting. */
export function medianOf(a: Float32Array, n = a.length): number {
  if (!n) return 0;
  const k = n >> 1;
  let lo = 0;
  let hi = n - 1;
  while (lo < hi) {
    // the middle of three as the pivot
    const m = (lo + hi) >> 1;
    const x = a[lo];
    const y = a[m];
    const z = a[hi];
    const p = x < y ? (y < z ? y : x < z ? z : x) : x < z ? x : y < z ? z : y;
    let i = lo;
    let j = hi;
    while (i <= j) {
      while (a[i] < p) i++;
      while (a[j] > p) j--;
      if (i <= j) {
        const t = a[i];
        a[i++] = a[j];
        a[j--] = t;
      }
    }
    if (k <= j) hi = j;
    else if (k >= i) lo = i;
    else break;
  }
  if (n % 2) return a[k];
  // everything before k is at most a[k]: the largest of it is the other middle value
  let below = -Infinity;
  for (let i = 0; i < k; i++) if (a[i] > below) below = a[i];
  return (below + a[k]) / 2;
}

/** Mean over a (2r+1)² square around every pixel, the border repeated. */
export function boxBlur(src: Gray, rx: number, ry = rx): Gray {
  const { w, h } = src;
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  const nx = 2 * rx + 1;
  const ny = 2 * ry + 1;
  for (let y = 0; y < h; y++) {
    const o = y * w;
    let s = 0;
    for (let k = -rx; k <= rx; k++) s += src.data[o + Math.max(0, Math.min(w - 1, k))];
    for (let x = 0; x < w; x++) {
      tmp[o + x] = s / nx;
      s += src.data[o + Math.min(w - 1, x + rx + 1)] - src.data[o + Math.max(0, x - rx)];
    }
  }
  const col = new Float64Array(w);
  for (let k = -ry; k <= ry; k++) {
    const o = Math.max(0, Math.min(h - 1, k)) * w;
    for (let x = 0; x < w; x++) col[x] += tmp[o + x];
  }
  for (let y = 0; y < h; y++) {
    const o = y * w;
    const a = Math.min(h - 1, y + ry + 1) * w;
    const b = Math.max(0, y - ry) * w;
    for (let x = 0; x < w; x++) {
      out[o + x] = col[x] / ny;
      col[x] += tmp[a + x] - tmp[b + x];
    }
  }
  return { w, h, data: out };
}

/** What stands out from its surroundings (the picture less its blur). */
export function standOut(src: Gray, r = 7): Gray {
  const b = boxBlur(src, r);
  const d = b.data as Float32Array;
  for (let i = 0; i < d.length; i++) d[i] = src.data[i] - d[i];
  return b;
}

/**
 * Only the marks on a half-size strip (numbers, bows, letters): without the string lines, upright lines
 * (bars, the playing line) and faint things (the video behind a see-through tab).
 */
export function marks(small: Gray): Gray {
  const g = standOut(small, 4);
  const { w, h } = g;
  const d = g.data as Float32Array;
  const row = new Float32Array(w);
  for (let y = 0; y < h; y++) {
    row.set(d.subarray(y * w, (y + 1) * w));
    const m = medianOf(row);
    for (let x = 0; x < w; x++) d[y * w + x] -= m;
  }
  const col = new Float32Array(h);
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) col[y] = d[y * w + x];
    const m = medianOf(col);
    for (let y = 0; y < h; y++) d[y * w + x] -= m;
  }
  // the strongest pixels say what counts as faint
  const count = new Uint32Array(512);
  for (let i = 0; i < d.length; i++) count[Math.min(511, Math.round(Math.abs(d[i])))]++;
  let strong = 511;
  for (let left = d.length * 0.004 - count[511]; strong > 0 && left > 0; left -= count[strong]) strong--;
  const least = Math.max(4, 0.35 * strong);
  for (let i = 0; i < d.length; i++) if (d[i] < least && d[i] > -least) d[i] = 0;
  return g;
}

/** The pixel-by-pixel median of pictures of one size. */
export function medianPicture(p: readonly Gray[]): Gray {
  const { w, h } = p[0];
  const out = new Float32Array(w * h);
  const v = new Float32Array(p.length);
  for (let i = 0; i < out.length; i++) {
    for (let k = 0; k < p.length; k++) v[k] = p[k].data[i];
    out[i] = medianOf(v);
  }
  return { w, h, data: out };
}

/**
 * How alike two pictures are, in shape and in strength (-1..1; two empty ones are the same). Each may come in
 * several pieces of the same sizes (rows of tab), which count together.
 */
export function alike(as: readonly Gray[], bs: readonly Gray[]): number {
  let ab = 0;
  let aa = 0;
  let bb = 0;
  let n = 0;
  as.forEach((a, k) => {
    const b = bs[k];
    for (let i = 0; i < a.data.length; i++) {
      ab += a.data[i] * b.data[i];
      aa += a.data[i] * a.data[i];
      bb += b.data[i] * b.data[i];
    }
    n += a.data.length;
  });
  // (next to nothing on either: nothing to compare)
  if (aa < 0.1 * n && bb < 0.1 * n) return 1;
  return (2 * ab) / (aa + bb);
}
