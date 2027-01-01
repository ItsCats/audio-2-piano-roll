/**
 * A tab that scrolls sideways (the notes move through a fixed line): how far it moved between every two
 * frames, and one long strip of the whole song made of them. What stands still or moves slowly (a logo, a
 * picture of the neck, the video behind the tab) goes away in the median. Frames go in one by one; only a
 * moving window of strips is kept.
 */
import { medianOf, standOut, type Gray } from './gray';
import { findStaves, type Stave } from './stave';
import type { TabPage } from './pages';
import { HEAD, PAD, SP, cutTall, half, lowPart } from './strip';

/** frames before and after that a frame is compared with to see what moves */
const GAPS = [4, 7, 10, 14];
const BACK = GAPS[GAPS.length - 1];
/** the farthest the tab may move between two frames (half-size px) */
const FAR = 24;
/** frames apart for measuring the pace exactly (a part of a pixel off counts this many times less) */
const APART = 8;
/** samples per column of the long strip */
const SAMPLES = 11;
/** frames after which the strips are thinned out */
const THIN_AT = 200;

/** How far b moved to the left against a (half-size px, with parts; within `far` of `about`), and how well they match there. */
export function shiftOf(a: Gray, b: Gray, far = FAR, about = 0): [number, number] {
  const { w, h } = a;
  const c = new Float64Array(2 * far + 1);
  let aa = 0;
  let bb = 0;
  for (let i = 0; i < a.data.length; i++) {
    aa += a.data[i] * a.data[i];
    bb += b.data[i] * b.data[i];
  }
  for (let q = -far; q <= far; q++) {
    const d = q + about;
    let s = 0;
    const x1 = Math.max(0, -d);
    const x2 = Math.min(w, w - d);
    for (let y = 0; y < h; y++) {
      const o = y * w;
      for (let x = x1; x < x2; x++) s += a.data[o + x + d] * b.data[o + x];
    }
    c[q + far] = s;
  }
  let k = 1;
  for (let i = 1; i < 2 * far; i++) if (c[i] > c[k]) k = i;
  const den = c[k - 1] - 2 * c[k] + c[k + 1];
  return [about + k - far + (den < 0 ? (0.5 * (c[k - 1] - c[k + 1])) / den : 0), c[k] / Math.sqrt(aa * bb + 1e-9)];
}

interface Frame {
  t: number;
  strip: Gray;
  /** the stave's rows only, half size, sharpened */
  sharp: Gray;
}

export class ScrollReader {
  private stave: Stave | null = null;
  private frames: Frame[] = [];
  /** per frame: its time, its pace since the one before (px a second), how sure, and the exact pace over APART frames */
  private moves: { t: number; v: number; sure: number; mean: number | null }[] = [];
  private moving: { t: number; g: Gray }[] = [];
  /** strips that go into the long one, with their times */
  private kept: { t: number; strip: Gray | null }[] = [];
  /** only every so many strips is kept, once the pace is known: a column needs SAMPLES of them, not all */
  private every = 1;
  private lost = 0;
  /** the picture's width on the strip */
  view = 0;

  /** @param stave where the tab is (it stays there) */
  constructor(stave: Stave) {
    this.stave = stave;
  }

  push(g: Gray, t: number): void {
    if (!this.stave) return;
    // still there? looked at now and then
    if (this.frames.length && this.moves.length % 20 === 19) {
      const s = findStaves(g, { like: this.stave })[0];
      const ok = s && Math.abs(s.s - this.stave.s) < 0.06 * s.s && Math.abs(s.y0 - this.stave.y0) < 0.35 * s.s;
      this.lost = ok ? 0 : this.lost + 1;
      if (this.lost >= 2) {
        this.stave = null;
        return;
      }
    }
    const strip = cutTall(g, this.stave);
    this.view = strip.w;
    const small = half(lowPart(strip));
    const y1 = (PAD * SP) / 2 - 8;
    const y2 = small.h - y1;
    const rows: Gray = { w: small.w, h: y2 - y1, data: small.data.subarray(y1 * small.w, y2 * small.w) };
    this.frames.push({ t, strip, sharp: standOut(rows, 4) });
    if (this.frames.length > 2 * BACK + 1) this.frames.shift();
    if (this.frames.length === 2 * BACK + 1) this.judge(BACK);
    else if (this.frames.length > BACK && this.moves.length < this.frames.length - BACK) this.judge(this.frames.length - 1 - BACK);
    this.kept.push({ t, strip: this.kept.length % this.every ? null : strip });
    if (this.kept.length === THIN_AT) this.thin();
  }

  private thin(): void {
    const v = medianOf(Float32Array.from(this.moves.filter((x) => x.sure > 0.2 && x.v > 0), (x) => x.v));
    const step = (this.kept[this.kept.length - 1].t - this.kept[0].t) / (this.kept.length - 1);
    if (!(v > 0) || !(step > 0)) return;
    this.every = Math.max(1, Math.min(12, Math.floor(this.view / (v * step) / (1.5 * SAMPLES))));
    this.kept.forEach((k, i) => {
      if (i % this.every) k.strip = null;
    });
  }

  /** how frame i of the window moved against the one before */
  private judge(i: number): void {
    const f = this.frames;
    const near: Gray[] = [];
    for (const d of GAPS) {
      if (f[i - d]) near.push(f[i - d].sharp);
      if (f[i + d]) near.push(f[i + d].sharp);
    }
    const { w, h, data } = f[i].sharp;
    const out = new Float32Array(w * h);
    const v = new Float32Array(near.length);
    if (near.length > 2)
      for (let j = 0; j < out.length; j++) {
        const p = data[j];
        // (nothing here in this frame: nothing moves here)
        if (p < 3 && p > -3) continue;
        for (let k = 0; k < near.length; k++) v[k] = near[k].data[j];
        out[j] = Math.max(-40, Math.min(40, p - medianOf(v)));
      }
    const now: Gray = { w, h, data: out };
    const m = this.moves;
    const { t } = f[i];
    const last = this.moving[this.moving.length - 1];
    const [d, sure] = last ? shiftOf(last.g, now) : [0, 0];
    // (frames are not evenly spaced in time: a pace, not a distance)
    m.push({ t, v: last ? (2 * d) / (t - last.t) : 0, sure, mean: null });
    // once more against a frame farther back, near where the pace says it should be
    if (this.moving.length === APART) {
      const from = this.moving[0];
      const about = Math.round((medianOf(Float32Array.from(m.slice(-APART), (x) => x.v)) * (t - from.t)) / 2);
      if (about > 1 && about < 0.6 * w) {
        const [far, s2] = shiftOf(from.g, now, 4, about);
        if (s2 > 0.25 && Math.abs(far - about) < 3.5) m[m.length - 1].mean = (2 * far) / (t - from.t);
      }
      this.moving.shift();
    }
    this.moving.push({ t, g: now });
  }

  /** The long strip, or null when the tab doesn't scroll after all. */
  finish(): TabPage | null {
    // the last frames have no frames after them
    for (let i = Math.max(1, this.frames.length - BACK); i < this.frames.length; i++) if (this.moves.length < this.kept.length) this.judge(i);
    const m = this.moves;
    const n = Math.min(m.length, this.kept.length);
    if (n < 15) return null;
    const step = medianOf(Float32Array.from(m.slice(1, n), (x, i) => x.t - m[i].t));
    const moved = m.slice(1, n).filter((x) => Math.abs(x.v * step) > 1 && x.sure > 0.2);
    if (moved.length < 0.4 * n) return null;
    const pace = medianOf(Float32Array.from(moved, (x) => x.v));
    const good = (v: number) => Math.abs(v - pace) < Math.max(1 / step, 0.35 * Math.abs(pace));
    if (m.slice(1, n).filter((x) => good(x.v)).length < 0.5 * n || pace <= 0) return null;
    // the pace at every frame: the means over the stretches that cover it; without any, like its neighbours
    const pace1 = new Float32Array(n);
    for (let i = 1; i < n; i++) {
      const over: number[] = [];
      for (let k = i; k < Math.min(n, i + APART); k++) if (m[k].mean !== null && good(m[k].mean!)) over.push(m[k].mean!);
      pace1[i] = over.length ? medianOf(Float32Array.from(over)) : NaN;
    }
    const all = pace1.filter((x) => x > 0);
    const usual = all.length ? medianOf(all.slice()) : pace;
    // where the picture's left edge is on the long strip
    const edge = new Float32Array(n);
    for (let i = 1; i < n; i++) {
      let v = pace1[i];
      if (!(v > 0)) {
        const near = pace1.slice(Math.max(1, i - 12), i + 13).filter((x) => x > 0);
        v = near.length ? medianOf(near) : usual;
      }
      edge[i] = edge[i - 1] + v * (m[i].t - m[i - 1].t);
    }
    const { w, h } = this.kept[0].strip!;
    // the frames whose strips were kept
    const have = Array.from({ length: n }, (_, i) => i).filter((i) => this.kept[i].strip);
    const W = Math.ceil(edge[n - 1]) + w;
    const out = new Float32Array(W * h).fill(0);
    const v = new Float32Array(SAMPLES);
    let a = 0;
    let b = 0;
    for (let x = 0; x < W; x++) {
      // the frames that show this column (not at the very ends of the picture, which often fade)
      while (b < have.length && edge[have[b]] <= x) b++;
      while (a < b && edge[have[a]] + w - 1.01 <= x) a++;
      const cnt = b - a;
      if (cnt <= 0) continue;
      const use = Math.min(SAMPLES, cnt);
      for (let y = 0; y < h; y++) {
        for (let k = 0; k < use; k++) {
          const i = have[a + Math.floor(((k + 0.5) * cnt) / use)];
          const fx = x - edge[i];
          const c = Math.floor(fx);
          const o = y * w + c;
          const { data } = this.kept[i].strip!;
          v[k] = data[o] + (data[o + 1] - data[o]) * (fx - c);
        }
        out[y * W + x] = medianOf(v, use);
      }
    }
    const tall: Gray = { w: W, h, data: out };
    return { kind: 'scroll', t0: this.kept[0].t, t1: this.kept[n - 1].t, n: h / SP - 2 * PAD - HEAD + 1, tall, pic: lowPart(tall), line: null, edge: Array.from(edge, (e, i): [number, number] => [this.kept[i].t, e]) };
  }
}
