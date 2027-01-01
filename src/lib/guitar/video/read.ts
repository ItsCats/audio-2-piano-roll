/**
 * Reads the tab a guitar video shows: a few looks spread over the video say whether there is one and
 * whether it scrolls, then the whole video is gone through and the numbers are read. Pure: the frames and
 * the network call are passed in (worker.ts gives them in the browser, the tests in Node).
 */
import { alike, marks, medianOf, type Gray } from './gray';
import { findStaves, type Stave } from './stave';
import { cutStrip, half } from './strip';
import { PageReader, type TabPage } from './pages';
import { ScrollReader } from './scroll';
import { readNumbers, type ReadNumber, type RunDigits } from './digits';
import { findMarks, giveMarks, type RunMarks } from './marks';
import { pageOf, type Sheet, type SheetPage } from './join';

export interface FrameSource {
  /** seconds */
  duration: number;
  /**
   * the frames shown at these times (rising), in order, each with the time it began; a frame that can't be had, or
   * is still the one before, is left out
   */
  frames(times: readonly number[]): AsyncIterable<{ t: number; g: Gray }>;
}

export interface TabRead {
  sheet: Sheet;
  kind: 'page' | 'scroll';
  /** pages, or 1 */
  pages: number;
  numbers: number;
  /** when a tab was on the screen */
  shown: [number, number][];
}

/** frames looked at per second, and in a long video (which would take a phone minutes) */
export const FPS = 10;
export const FPS_LONG = 7;
/** seconds */
const LONG = 150;
const SPOTS = 12;
/** a tab has at least this many numbers; fewer is something else with six lines (the strings of a guitar) */
export const LEAST_NUMBERS = 8;

export interface Scouted {
  /** looks that had such a stave, of how many */
  found: number;
  looks: number;
  /** the tab moves on all the time */
  moving: boolean;
  stave: Stave;
}

/**
 * A few looks spread over the video. A picture can have several groups of lines (a tab, the strings of a guitar):
 * the group with the most numbers on it is the tab. Null: none has any.
 */
export async function scout(src: FrameSource, run: RunDigits): Promise<Scouted | null> {
  const n = Math.max(3, Math.min(SPOTS, Math.floor(src.duration / 3)));
  const times: number[] = [];
  for (let i = 0; i < n; i++) {
    const t = ((i + 0.5) / n) * Math.max(0, src.duration - 0.4);
    times.push(t, t + 0.3);
  }
  /** groups of staves with one line distance: where they were seen, and a moment later */
  const groups: { s: number; light: boolean; seen: { stave: Stave; a: Gray; b: Gray | null }[] }[] = [];
  let last: { t: number; g: Gray; staves: Stave[] } | null = null;
  for await (const f of src.frames(times)) {
    if (last && f.t - last.t < 0.6) {
      for (const k of groups) for (const x of k.seen) if (x.a === last.g && f.g.w === last.g.w && f.g.h === last.g.h) x.b = f.g;
      last = null;
      continue;
    }
    last = { t: f.t, g: f.g, staves: findStaves(f.g, { any: true }) };
    for (const stave of last.staves) {
      let k = groups.find((q) => q.light === stave.light && Math.abs(q.s - stave.s) < 0.07 * stave.s);
      if (!k) groups.push((k = { s: stave.s, light: stave.light, seen: [] }));
      k.seen.push({ stave, a: f.g, b: null });
    }
  }
  let best: { numbers: number; k: (typeof groups)[number] } | null = null;
  for (const k of groups) {
    const looks = new Set(k.seen.map((x) => x.a)).size;
    // (one look with six lines in a long video is chance)
    if (looks < Math.max(1, Math.min(2, n / 5))) continue;
    let numbers = 0;
    const some = k.seen.length > 4 ? k.seen.filter((_, i) => i % Math.ceil(k.seen.length / 4) === 0) : k.seen;
    for (const x of some) numbers += (await readNumbers(cutStrip(x.a, x.stave), Math.min(8, x.stave.n), run)).filter((q) => q.sure > 0.8).length;
    numbers *= k.seen.length / some.length;
    if (numbers >= 3 && (!best || numbers > best.numbers)) best = { numbers, k };
  }
  if (!best) return null;
  const { seen } = best.k;
  const look = (g: Gray, s: Stave) => marks(half(cutStrip(g, s)));
  const pairs = seen.filter((x) => x.b);
  const moves = pairs.filter((x) => alike([look(x.a, x.stave)], [look(x.b!, x.stave)]) < 0.6).length;
  const mid = (f: (s: Stave) => number) => medianOf(Float32Array.from(seen, (x) => f(x.stave)));
  return {
    found: new Set(seen.map((x) => x.a)).size,
    looks: n,
    moving: pairs.length > 0 && moves >= 0.6 * pairs.length,
    stave: { ...seen[0].stave, y0: mid((s) => s.y0), s: mid((s) => s.s), n: Math.round(mid((s) => s.n)) },
  };
}

/** The numbers of a page with their marks (without them when the marks can't be read). */
async function withMarks(p: TabPage, numbers: ReadNumber[], run: RunMarks | null): Promise<ReadNumber[]> {
  if (!run || !numbers.length) return numbers;
  return giveMarks(numbers, await findMarks(p.tall, p.n, run));
}

/** `runMarks`: null leaves the marks out. */
export async function readTab(src: FrameSource, run: RunDigits, onProgress: (f: number) => void = () => {}, runMarks: RunMarks | null = null): Promise<TabRead | null> {
  const s = await scout(src, run);
  if (!s) return null;
  onProgress(0.05);
  const fps = src.duration > LONG ? FPS_LONG : FPS;
  const times = Array.from({ length: Math.max(1, Math.floor(src.duration * fps)) }, (_, i) => i / fps);
  const go = async (push: (g: Gray, t: number) => void) => {
    let i = 0;
    for await (const f of src.frames(times)) {
      push(f.g, f.t);
      if (++i % 5 === 0) onProgress(0.05 + (0.85 * i) / times.length);
    }
  };
  if (s.moving) {
    const r = new ScrollReader(s.stave);
    await go((g, t) => r.push(g, t));
    const p = r.finish();
    if (p) {
      const read = await readNumbers(p.pic, p.n, run, (f) => onProgress(0.9 + 0.05 * f));
      if (read.length < LEAST_NUMBERS) return null;
      const nums = await withMarks(p, read, runMarks);
      return { sheet: { pages: [pageOf(p, nums)], scroll: { edge: p.edge ?? [], view: r.view } }, kind: 'scroll', pages: 1, numbers: nums.length, shown: [[p.t0, p.t1]] };
    }
  }
  const r = new PageReader(fps, s.stave);
  await go((g, t) => r.push(g, t));
  const pages = r.finish(src.duration);
  const kept: SheetPage[] = [];
  for (let i = 0; i < pages.length; i++) {
    const got = await readNumbers(pages[i].pic, pages[i].n, run);
    if (got.length) kept.push(pageOf(pages[i], await withMarks(pages[i], got, runMarks)));
    onProgress(0.9 + (0.1 * (i + 1)) / pages.length);
  }
  const count = kept.reduce((a, p) => a + p.numbers.length, 0);
  if (count < LEAST_NUMBERS) return null;
  const shown: [number, number][] = [];
  for (const p of kept) {
    const l = shown[shown.length - 1];
    if (l && p.t0 - l[1] < 1) l[1] = Math.max(l[1], p.t1);
    else shown.push([p.t0, p.t1]);
  }
  return { sheet: { pages: kept }, kind: 'page', pages: kept.length, numbers: count, shown };
}
