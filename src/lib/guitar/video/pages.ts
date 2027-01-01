/**
 * Follows a tab that is shown page by page: when the page turns, what the page looks like without anything
 * that moves over it (the median of its frames), and where the playing line was, if there is one. Frames go
 * in one by one; only the current page's strips are kept.
 */
import { alike, boxBlur, marks, medianOf, medianPicture, type Gray } from './gray';
import { findAgain, findStaves, type Stave } from './stave';
import { HEAD, PAD, SP, cutTall, half, lowPart } from './strip';

export interface TabPage {
  kind: 'page' | 'scroll';
  /** when it was on the screen (s of the video) */
  t0: number;
  t1: number;
  /** strings */
  n: number;
  /** the clean strip: string i (0: top) on row rowOf(i) */
  pic: Gray;
  /** the same with more room on top (strip.ts HEAD), for the marks over the tab */
  tall: Gray;
  /** the playing line: [time, x on the strip], rising; null: none seen */
  line: [number, number][] | null;
  /** scrolling: the strip's x at the left edge of the picture, over time */
  edge?: [number, number][];
}

/** frames kept of a page for its clean picture */
const KEEP = 15;
/** strips kept of a page for the playing line; a longer page keeps every 2nd, 4th… */
const LINE_FRAMES = 160;
/** the shortest page (frames): less is a page turning */
const LEAST = 4;
/** the same page: this alike to the frame before, and to the one a second ago */
const SAME = 0.7;
const SAME_AGO = 0.55;

const bytes = (g: Gray): Gray => ({ w: g.w, h: g.h, data: Uint8Array.from(g.data, (v) => (v < 0 ? 0 : v > 255 ? 255 : v + 0.5)) });

interface Row {
  stave: Stave;
  /** a few whole strips (tall ones), spread over the page */
  whole: Gray[];
  /** half-size strips and their times */
  small: Gray[];
}

export class PageReader {
  readonly pages: TabPage[] = [];
  private rows: Row[] | null = null;
  private times: number[] = [];
  private last: Gray[] = [];
  private ago: Gray[][] = [];
  private frames = 0;
  private every = 1;
  private t0 = 0;
  private tick = 0;
  /** where the tab was last */
  private place: Stave[] = [];

  /**
   * @param fps frames per second that are pushed
   * @param like what the tab's lines look like (the picture may show other lines too)
   */
  constructor(
    private fps = 10,
    private like: Pick<Stave, 's' | 'light'> | null = null,
  ) {}

  push(g: Gray, t: number): void {
    if (!this.rows) {
      if (this.tick++ % 2 === 0) this.start(g, t);
      return;
    }
    const strips = this.rows.map((r) => cutTall(g, r.stave));
    const small = strips.map((s) => half(lowPart(s)));
    const now = small.map(marks);
    const same = alike(now, this.last);
    const back = this.ago.length >= this.fps ? this.ago[0] : null;
    if (same < SAME || (back && alike(now, back) < SAME_AGO)) {
      this.close(t);
      this.start(g, t);
      return;
    }
    // the first look may have been at a page still fading in
    if (this.frames === 5) {
      const again = findAgain(g, this.place, { like: this.like });
      const a = again[0];
      const b = this.rows[0].stave;
      if (a && (again.length !== this.rows.length || Math.abs(a.s - b.s) > 0.04 * b.s || Math.abs(a.y0 - b.y0) > 0.2 * b.s)) {
        const { t0 } = this;
        this.start(g, t, again);
        this.t0 = t0;
        return;
      }
    }
    this.add(strips, small, now, t);
  }

  /** The end of the video. */
  finish(t: number): TabPage[] {
    this.close(t);
    return this.pages;
  }

  private start(g: Gray, t: number, found = findAgain(g, this.place, { like: this.like })): void {
    if (!found.length) {
      this.rows = null;
      return;
    }
    this.place = found;
    this.rows = found.map((stave) => ({ stave, whole: [], small: [] }));
    this.times = [];
    this.ago = [];
    this.frames = 0;
    this.every = 1;
    this.t0 = t;
    const strips = found.map((s) => cutTall(g, s));
    const small = strips.map((s) => half(lowPart(s)));
    this.add(strips, small, small.map(marks), t);
  }

  private add(strips: Gray[], small: Gray[], now: Gray[], t: number): void {
    const rows = this.rows!;
    if (this.frames % this.every === 0) {
      rows.forEach((r, i) => r.small.push(bytes(small[i])));
      this.times.push(t);
      if (this.times.length > LINE_FRAMES) {
        const odd = <T>(a: T[]) => a.filter((_, i) => i % 2 === 0);
        for (const r of rows) r.small = odd(r.small);
        this.times = odd(this.times);
        this.every *= 2;
      }
    }
    // whole strips: a spread of frames that grows with the page
    rows.forEach((r, i) => {
      if (this.frames >= 1 && this.frames % (2 * this.every) === 1) r.whole.push(strips[i]);
      if (r.whole.length > 2 * KEEP) r.whole = r.whole.filter((_, k) => k % 2 === 0);
    });
    this.last = now;
    this.ago.push(now);
    if (this.ago.length > this.fps) this.ago.shift();
    this.frames++;
  }

  private close(t: number): void {
    const rows = this.rows;
    this.rows = null;
    if (!rows || this.frames < LEAST) return;
    const read = rows.map((r) => {
      const k = r.whole.length > KEEP ? r.whole.filter((_, i) => i % Math.ceil(r.whole.length / KEEP) === 0) : r.whole;
      let tall = medianPicture(k);
      const pic = lowPart(tall);
      const lines = sweep(r.small, this.times, half(pic));
      // the clean picture says exactly where the lines are, and how many
      let n = r.stave.n;
      const again = findStaves(pic).find((s) => Math.abs(s.s - SP) < 0.25 * SP);
      if (again) {
        const f = again.s / SP;
        const pageW = pic.w;
        tall = cutTall(tall, { ...again, y0: again.y0 + HEAD * SP });
        n = again.n;
        for (const line of lines) for (const p of line) p[1] = Math.min(pageW, p[1]) / f;
      }
      return { n, tall, lines };
    });
    const { t0 } = this;
    if (read.length === 1 && read[0].lines.length > 1) {
      // the line passed more than once: a page each time
      const { n, tall, lines } = read[0];
      lines.forEach((line, i) => this.pages.push({ kind: 'page', t0: i ? line[0][0] : t0, t1: lines[i + 1]?.[0][0] ?? t, n, tall, pic: lowPart(tall), line }));
      return;
    }
    // with several rows the line is in one after the other; seen in two at a time, it is something else
    const one = read.map((x) => (read.length === 1 || x.lines.length === 1 ? (x.lines[0] ?? null) : null));
    const ends = one.filter((l) => l !== null).map((l) => [l[0][0], l[l.length - 1][0]]);
    const inTurn = ends.every((e, i) => !i || e[0] > ends[i - 1][1] - 0.5);
    read.forEach(({ n, tall }, i) => this.pages.push({ kind: 'page', t0, t1: t, n, tall, pic: lowPart(tall), line: inTurn ? one[i] : null }));
  }
}

/** columns the playing line may glide from one kept frame to the next (half-size px); farther is a leap to the next note, which costs LEAP */
const REACH = 40;
const LEAP = 1.5;
/** what a frame costs in which the line isn't seen (in spreads of the picture's noise): it can't be away for long */
const ABSENT = 1.6;
/** gray levels */
const FAINT = 0.7;
/** the least of the page's width a line has to cross */
const ACROSS = 0.35;

/**
 * The playing line: a thin upright line over the whole stave that only moves right, at any pace (it may
 * jump from note to note). `small` are half-size strips, `clean` the half-size page. Returns [time, x of
 * the whole-size strip] where it was clearly seen. More than one list: the line started over from the left,
 * so the page was played more than once (or two pages in a row look the same).
 */
export function sweep(small: readonly Gray[], times: readonly number[], clean: Gray): [number, number][][] {
  const F = small.length;
  if (F < 6) return [];
  const { w, h } = clean;
  const y1 = Math.max(0, (PAD * SP) / 2 - 5);
  const y2 = Math.min(h, h - (PAD * SP) / 2 + 5);
  const rows: number[] = [];
  for (let y = y1; y < y2; y += 2) rows.push(y);
  const R = rows.length;
  // what is not on the clean page, sharpened sideways
  const change = new Float32Array(F);
  const diff: Gray[] = [];
  for (let i = 0; i < F; i++) {
    const d = new Float32Array(R * w);
    rows.forEach((y, k) => {
      for (let x = 0; x < w; x++) d[k * w + x] = small[i].data[y * w + x] - clean.data[y * w + x];
    });
    const g: Gray = { w, h: R, data: d };
    const b = boxBlur(g, 5, 0).data;
    let e = 0;
    for (let j = 0; j < d.length; j++) {
      d[j] -= b[j];
      e += Math.abs(d[j]);
    }
    change[i] = e / d.length;
    diff.push(g);
  }
  // not while the page before is still fading out
  const calm = 2.2 * medianOf(Float32Array.from(change)) + 0.3;
  const lo = Math.floor(R / 5);
  const hi = Math.max(lo + 1, Math.floor(R / 2));
  let best: { sure: number; runs: Run[] } | null = null;
  const v = new Float32Array(R);
  for (const sign of [1, -1]) {
    // per frame and column: how much most rows agree that a line is here
    const C: Float32Array[] = [];
    for (let i = 0; i < F; i++) {
      const c = new Float32Array(w);
      if (change[i] < calm) {
        const d = diff[i].data;
        for (let x = 0; x < w; x++) {
          for (let k = 0; k < R; k++) v[k] = Math.max(-20, Math.min(20, sign * d[k * w + x]));
          v.sort();
          let s = 0;
          for (let k = lo; k < hi; k++) s += v[k];
          c[x] = s / (hi - lo);
        }
        const mid = medianOf(Float32Array.from(c));
        for (let x = w - 1; x > 0; x--) c[x] = (c[x] + c[x - 1]) / 2 - mid;
        c[0] -= mid;
      }
      C.push(c);
    }
    // (what is there all the time doesn't move)
    const still = new Float32Array(F);
    for (let x = 0; x < w; x++) {
      for (let i = 0; i < F; i++) still[i] = C[i][x];
      const mid = medianOf(Float32Array.from(still));
      for (let i = 0; i < F; i++) if (change[i] < calm) C[i][x] -= mid;
    }
    let sq = 0;
    for (const c of C) for (let x = 0; x < w; x++) sq += c[x] * c[x];
    // (never less than FAINT: on a still page the noise is next to nothing, and still isn't a line)
    const sd = Math.max(FAINT, Math.sqrt(sq / (F * w)));
    const first = bestRun(C, sd, change, calm, 0, F, w);
    if (!first || (best && best.sure >= first.sure)) continue;
    // before it and after it: did the line pass here another time?
    const runs = [first];
    const more = (a: number, b: number) => {
      if (b - a < 8) return;
      const q = bestRun(C, sd, change, calm, a, b, w);
      if (!q || q.sure < 0.6 * first.sure || q.path.length < 8) return;
      runs.push(q);
      more(a, q.path[0][0]);
      more(q.path[q.path.length - 1][0] + 1, b);
    };
    more(0, first.path[0][0]);
    more(first.path[first.path.length - 1][0] + 1, F);
    best = { sure: first.sure, runs };
  }
  return (best?.runs ?? []).sort((a, b) => a.path[0][0] - b.path[0][0]).map((q) => q.seen.map(([i, x]): [number, number] => [times[i], 2 * x]));
}

interface Run {
  sure: number;
  /** [frame, column] */
  path: [number, number][];
  /** where it was clearly there */
  seen: [number, number][];
}

/** The best path that only goes right within frames a..b; it may begin and end anywhere. */
function bestRun(C: readonly Float32Array[], sd: number, change: Float32Array, calm: number, a: number, b: number, w: number): Run | null {
  const from: Int16Array[] = [];
  let V = new Float32Array(w);
  let top = { s: 0, i: a, x: 0 };
  for (let i = a; i < b; i++) {
    const U = new Float32Array(w);
    const back = new Int16Array(w).fill(-1);
    const quiet = change[i] >= calm;
    let far = 0;
    let farX = -1;
    for (let x = 0; x < w; x++) {
      let m = 0;
      for (let d = 0; d < REACH && d <= x; d++)
        if (V[x - d] > m) {
          m = V[x - d];
          back[x] = d;
        }
      const y = x - REACH;
      if (y >= 0 && V[y] > far) {
        far = V[y];
        farX = y;
      }
      if (farX >= 0 && far - LEAP > m) {
        m = far - LEAP;
        back[x] = x - farX;
      }
      U[x] = m + (quiet ? 0 : Math.min(8, C[i][x] / sd) - ABSENT);
      if (U[x] > top.s) top = { s: U[x], i, x };
    }
    from.push(back);
    V = U;
  }
  const path: [number, number][] = [];
  for (let i = top.i, x = top.x; i >= a; i--) {
    path.push([i, x]);
    const d = from[i - a][x];
    if (d < 0) break;
    x -= d;
  }
  path.reverse();
  if (path.length < 6) return null;
  const hgt = Float32Array.from(path, ([i, x]) => C[i][x] / sd);
  const sure = medianOf(Float32Array.from(hgt));
  const span = path[path.length - 1][1] - path[0][1];
  // it has to travel, and in more than two or three leaps: that is something else on the page
  const stepMax = Math.max((4 * span) / path.length, 0.3 * span);
  let even = 0;
  for (let k = 1; k < path.length; k++) even += Math.min(stepMax, path[k][1] - path[k - 1][1]);
  if (sure < 2 || span < ACROSS * w || even < 0.6 * span) return null;
  const seen = path.filter((_, k) => hgt[k] > Math.max(1, 0.3 * sure));
  return seen.length >= 5 ? { sure, path, seen } : null;
}
