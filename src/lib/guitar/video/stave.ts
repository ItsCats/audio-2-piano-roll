/**
 * Finds tab staves in one video frame: evenly spaced thin lines, dark or light, in any colors. The frame is
 * judged in 20 blocks across: in a block that has the stave, every line stands out from the rows just above
 * and below it and the spaces between the lines are empty. So a tab over only part of the picture, a pale
 * line, a see-through tab over the video and several rows of tab are all found.
 */
import { medianOf, type Gray } from './gray';

export interface Stave {
  /** the top line's row (px, with parts) and the distance between lines */
  y0: number;
  s: number;
  /** lines (6: guitar) */
  n: number;
  /** 0..1 */
  score: number;
  /** first and last block (of BLOCKS) that has it */
  cols: [number, number];
  light: boolean;
}

export const BLOCKS = 20;
const SMALLEST = 7;

/** per row and block: how much the block's typical pixel stands out from the rows just above and below (dark lines, light lines) */
export function lineBlocks(g: Gray): [Float32Array, Float32Array] {
  const { w, h, data } = g;
  const bw = Math.floor(w / BLOCKS);
  // every 2nd pixel is enough for the median of a wide block
  const step = bw >= 32 ? 2 : 1;
  const n = Math.floor(bw / step);
  const dark = new Float32Array(h * BLOCKS);
  const light = new Float32Array(h * BLOCKS);
  const a = new Float32Array(n);
  const b = new Float32Array(n);
  for (let y = 5; y < h - 5; y++) {
    for (let k = 0; k < BLOCKS; k++) {
      let dk = 0;
      let lt = 0;
      for (let d = 2; d <= 4; d++) {
        const o = y * w + k * bw;
        const u = o - d * w;
        const v = o + d * w;
        let pa = 0;
        let pb = 0;
        for (let i = 0; i < n; i++) {
          const x = i * step;
          const p = data[o + x];
          const up = data[u + x] - p;
          const dn = data[v + x] - p;
          a[i] = Math.min(up, dn);
          b[i] = Math.min(-up, -dn);
          if (a[i] > 0) pa++;
          if (b[i] > 0) pb++;
        }
        // (the median can only be over 0 when half of them are)
        if (pa * 2 >= n) dk = Math.max(dk, medianOf(a));
        if (pb * 2 >= n) lt = Math.max(lt, medianOf(b));
      }
      dark[y * BLOCKS + k] = Math.min(40, dk);
      light[y * BLOCKS + k] = Math.min(40, lt);
    }
  }
  return [dark, light];
}

const at = (B: Float32Array, y: number, k: number) => Math.max(B[(y - 1) * BLOCKS + k], B[y * BLOCKS + k], B[(y + 1) * BLOCKS + k]);

/** per block, 0..1: all lines are there and the spaces between them are empty; and their mean */
function judge(B: Float32Array, h: number, y0: number, s: number, n: number, out: Float32Array): number {
  out.fill(0);
  if (Math.round(y0) < 3 || Math.round(y0 + (n - 1) * s) >= h - 3) return 0;
  const v = new Float32Array(n);
  let sum = 0;
  for (let k = 0; k < BLOCKS; k++) {
    for (let i = 0; i < n; i++) v[i] = at(B, Math.round(y0 + i * s), k);
    const med = medianOf(Float32Array.from(v));
    if (med <= 1.2) continue;
    const t = 0.3 * med;
    let on = 0;
    let least = 1;
    let off = 0;
    for (let i = 0; i < n; i++) {
      const q = Math.min(1, v[i] / t);
      on += q;
      least = Math.min(least, q);
      if (i < n - 1) off += Math.min(1, B[Math.round(y0 + (i + 0.5) * s) * BLOCKS + k] / t);
    }
    if (least <= 0.25) continue;
    out[k] = Math.max(0, Math.min(1, (1.5 * on) / n - 0.5 - off / (n - 1)));
    sum += out[k];
  }
  return sum / BLOCKS;
}

/** the centre of every line, then the straight row of lines through them */
function settle(T: Float32Array, y0: number, s: number, n: number): [number, number] {
  const ys: number[] = [];
  for (let i = 0; i < n; i++) {
    const c0 = Math.round(y0 + i * s);
    let c = c0;
    for (let y = Math.max(1, c0 - 3); y <= Math.min(T.length - 2, c0 + 3); y++) if (T[y] > T[c]) c = y;
    const a = T[c - 1] ?? 0;
    const b = T[c + 1] ?? 0;
    ys.push(c + (b - a) / (a + T[c] + b + 1e-6));
  }
  const line = (use: number[]): [number, number] => {
    const mi = use.reduce((p, i) => p + i, 0) / use.length;
    const my = use.reduce((p, i) => p + ys[i], 0) / use.length;
    let a = 0;
    let b = 0;
    for (const i of use) {
      a += (i - mi) * (ys[i] - my);
      b += (i - mi) * (i - mi);
    }
    const k = a / b;
    return [my - k * mi, k];
  };
  const all = ys.map((_, i) => i);
  const f = line(all);
  const off = all.map((i) => Math.abs(ys[i] - f[0] - i * f[1]));
  const lim = Math.max(0.8, 2.5 * medianOf(Float32Array.from(off)));
  const good = all.filter((i) => off[i] <= lim);
  return good.length >= 3 ? line(good) : f;
}

/** As findStaves, looking first where the staves were before (much less to go through). */
export function findAgain(g: Gray, before: readonly Stave[], opts: FindOptions = {}): Stave[] {
  if (!before.length) return findStaves(g, opts);
  const s = Math.max(...before.map((o) => o.s));
  const a = Math.max(0, Math.floor(Math.min(...before.map((o) => o.y0)) - 5 * s));
  const b = Math.min(g.h, Math.ceil(Math.max(...before.map((o) => o.y0 + (o.n - 1) * o.s)) + 5 * s));
  if (b - a > 0.8 * g.h) return findStaves(g, opts);
  const found = findStaves({ w: g.w, h: b - a, data: g.data.subarray(a * g.w, b * g.w) }, opts).map((o) => ({ ...o, y0: o.y0 + a }));
  return found.length >= before.length ? found : findStaves(g, opts);
}

export interface FindOptions {
  /** only staves like this one (its line distance, dark or light) */
  like?: Pick<Stave, 's' | 'light'> | null;
  /** staves of any line distance in one frame (a tab, and the strings of a guitar) */
  any?: boolean;
}

/** the least score of a stave */
const WANT = 0.25;
const MANY = 4;

/** Every stave of the frame, top to bottom (all with the same line distance). */
export function findStaves(g: Gray, { like = null, any = false }: FindOptions = {}): Stave[] {
  const h = g.h;
  const maps = lineBlocks(g);
  const v = new Float32Array(BLOCKS);
  const cand: { sc: number; y0: number; s: number; q: 0 | 1 }[] = [];
  const row = new Float32Array(BLOCKS);
  for (const q of [0, 1] as const) {
    if (like && like.light !== (q === 1)) continue;
    const B = maps[q];
    // a row's strength: its stronger half of blocks
    const T = new Float32Array(h);
    for (let y = 0; y < h; y++) {
      row.set(B.subarray(y * BLOCKS, (y + 1) * BLOCKS));
      row.sort();
      let s = 0;
      for (let k = BLOCKS / 2; k < BLOCKS; k++) s += row[k];
      T[y] = s / (BLOCKS / 2);
    }
    let P: number[] = [];
    for (let y = 4; y < h - 4; y++) if (T[y] > 0.8 && T[y] >= T[y - 1] && T[y] > T[y + 1]) P.push(y);
    P = P.sort((a, b) => T[b] - T[a]).slice(0, 70).sort((a, b) => a - b);
    const seen = new Set<number>();
    for (let i = 0; i < P.length; i++)
      for (let j = i + 1; j < P.length; j++)
        for (let gap = 5; gap >= 1; gap--) {
          const s = (P[j] - P[i]) / gap;
          if (s < SMALLEST || s > h / 6 || (like && Math.abs(s - like.s) > 0.12 * like.s)) continue;
          for (let o = 0; o < 6 - gap; o++) {
            const y0 = P[i] - o * s;
            const key = Math.round(y0) * 4096 + Math.round(s * 4);
            if (seen.has(key) || y0 < 3 || y0 + 5 * s >= h - 3) continue;
            seen.add(key);
            const sc = judge(B, h, y0, s, 6, v);
            if (sc > WANT * 0.6) cand.push({ sc: sc * (1 + 0.001 * gap), y0, s, q });
          }
        }
  }
  cand.sort((a, b) => b.sc - a.sc);
  const out: Stave[] = [];
  for (const c of cand) {
    if (c.sc < WANT && (any || !out.length)) break;
    if (!any && out.length && (out[0].light !== (c.q === 1) || Math.abs(c.s - out[0].s) > 0.05 * c.s || c.sc < 0.55 * out[0].score)) continue;
    if (out.some((o) => c.y0 < o.y0 + 5.8 * o.s && c.y0 + 5.8 * c.s > o.y0)) continue;
    const B = maps[c.q];
    const T = new Float32Array(h);
    for (let y = 0; y < h; y++) for (let k = 0; k < BLOCKS; k++) T[y] += B[y * BLOCKS + k];
    const [y0, s] = settle(T, c.y0, c.s, 6);
    const score = judge(B, h, y0, s, 6, v);
    let a = -1;
    let b = -1;
    for (let k = 0; k < BLOCKS; k++)
      if (v[k] > 0.4) {
        if (a < 0) a = k;
        b = k;
      }
    if (a < 0) continue;
    out.push({ y0, s, n: 6, score, cols: [a, b], light: c.q === 1 });
    if (out.length >= MANY) break;
  }
  for (const o of out) countLines(o, maps[o.light ? 1 : 0], h);
  return out.sort((a, b) => a.y0 - b.y0);
}

/** One line more, or fewer? Judged on the blocks that have the stave. */
function countLines(o: Stave, B: Float32Array, h: number): void {
  const nb = o.cols[1] - o.cols[0] + 1;
  const v = new Float32Array(nb);
  const line = (i: number) => {
    const y = Math.round(o.y0 + i * o.s);
    if (y < 3 || y >= h - 3) return 0;
    for (let k = 0; k < nb; k++) v[k] = at(B, y, o.cols[0] + k);
    return medianOf(v);
  };
  const space = (i: number) => {
    const y = Math.max(0, Math.min(h - 1, Math.round(o.y0 + (i + 0.5) * o.s)));
    for (let k = 0; k < nb; k++) v[k] = B[y * BLOCKS + o.cols[0] + k];
    return medianOf(v);
  };
  const ref = medianOf(Float32Array.from([0, 1, 2, 3, 4, 5].map(line)));
  let hi = 6;
  while (hi < 9 && line(hi) > 0.45 * ref && space(hi - 1) < 0.3 * ref) hi++;
  let lo = 0;
  while (lo > -3 && line(lo - 1) > 0.45 * ref && space(lo - 1) < 0.3 * ref) lo--;
  o.y0 += lo * o.s;
  o.n = hi - lo;
}
