/** The tab cut out of a frame and scaled so its lines are SP pixels apart: every video looks the same from here on. */
import { boxBlur, type Gray } from './gray';
import type { Stave } from './stave';

/** pixels between two lines of a strip */
export const SP = 20;
/** strings of room above the top line and below the bottom line */
export const PAD = 2;
/** the row of string i (0: the top line) */
export const rowOf = (i: number) => (PAD + i) * SP;

/** strings of room over the tall strip's usual room: bends, waves and letters stand over the tab */
export const HEAD = 4;

/** As cutStrip, with HEAD more strings of room on top. */
export const cutTall = (g: Gray, t: Pick<Stave, 'y0' | 's' | 'n'>): Gray => cutStrip(g, { y0: t.y0 - HEAD * t.s, s: t.s, n: t.n + HEAD });

/** The usual strip out of a tall one (the same pixels). */
export const lowPart = (tall: Gray): Gray => ({ w: tall.w, h: tall.h - HEAD * SP, data: tall.data.subarray(HEAD * SP * tall.w) });

export function cutStrip(g: Gray, t: Pick<Stave, 'y0' | 's' | 'n'>): Gray {
  const f = t.s / SP;
  const w = Math.max(8, Math.floor(g.w / f));
  const h = (t.n - 1 + 2 * PAD) * SP;
  const top = t.y0 - PAD * t.s;
  // shrinking: averaged first, so thin strokes don't fall between the pixels (only the rows needed)
  const r = Math.max(0, Math.floor((Math.round(f) - 1) / 2));
  const y1 = Math.max(0, Math.floor(top) - 2 - r);
  const y2 = Math.min(g.h, Math.ceil(top + h * f) + 3 + r);
  const part: Gray = { w: g.w, h: Math.max(1, y2 - y1), data: g.data.subarray(y1 * g.w, Math.max(y1 + 1, y2) * g.w) };
  const src = r > 0 ? boxBlur(part, r) : part;
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const fy = Math.max(0, Math.min(part.h - 1, y * f + top - y1));
    const a = Math.min(part.h - 1, Math.floor(fy));
    const b = Math.min(part.h - 1, a + 1);
    const ky = fy - a;
    for (let x = 0; x < w; x++) {
      const fx = Math.min(g.w - 1, x * f);
      const c = Math.floor(fx);
      const d = Math.min(g.w - 1, c + 1);
      const kx = fx - c;
      const p = src.data[a * g.w + c] * (1 - kx) + src.data[a * g.w + d] * kx;
      const q = src.data[b * g.w + c] * (1 - kx) + src.data[b * g.w + d] * kx;
      out[y * w + x] = p * (1 - ky) + q * ky + 0.5;
    }
  }
  return { w, h, data: out };
}

/** Half the size (for comparing and following, where the detail isn't needed). */
export function half(g: Gray): Gray {
  const w = g.w >> 1;
  const h = g.h >> 1;
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const o = 2 * y * g.w + 2 * x;
      out[y * w + x] = (g.data[o] + g.data[o + 1] + g.data[o + g.w] + g.data[o + g.w + 1]) / 4;
    }
  return { w, h, data: out };
}
