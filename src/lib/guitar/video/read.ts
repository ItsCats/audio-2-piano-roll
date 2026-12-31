/**
 * Reads the tab a guitar video shows: a few looks spread over the video say whether there is one and
 * whether it scrolls, then the whole video is gone through and the numbers are read. Pure: the frames and
 * the network call are passed in (worker.ts gives them in the browser, the tests in Node).
 */
import { alike, marks, medianOf, type Gray } from './gray';
import { findStaves, type Stave } from './stave';
import { cutStrip, half } from './strip';
import { PageReader } from './pages';
import { ScrollReader } from './scroll';
import { readNumbers, type RunDigits } from './digits';
import { pageOf, type Sheet, type SheetPage } from './join';

export interface FrameSource {
  /** seconds */
  duration: number;
  /** the frames at these times (rising), in order; a frame that can't be had is left out */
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

/** frames looked at per second */
export const FPS = 10;
const SPOTS = 12;
/** a tab has at least this many numbers; fewer is something else with six lines (the strings of a guitar) */
export const LEAST_NUMBERS = 8;

/** A few looks spread over the video. */
export async function scout(src: FrameSource): Promise<{ found: number; looks: number; moving: boolean; stave: Stave | null }> {
  const n = Math.max(3, Math.min(SPOTS, Math.floor(src.duration / 3)));
  const times: number[] = [];
  for (let i = 0; i < n; i++) {
    const t = ((i + 0.5) / n) * Math.max(0, src.duration - 0.4);
    times.push(t, t + 0.3);
  }
  let first: { g: Gray; t: number } | null = null;
  const staves: Stave[] = [];
  let moves = 0;
  let judged = 0;
  for await (const f of src.frames(times)) {
    if (!first || f.t - first.t > 0.6) {
      first = f;
      const s = findStaves(f.g)[0];
      if (s) staves.push(s);
      else first = { ...f, t: -10 };
      continue;
    }
    if (first.t < 0) {
      first = null;
      continue;
    }
    const s = staves[staves.length - 1];
    if (f.g.w === first.g.w && f.g.h === first.g.h) {
      judged++;
      const look = (g: Gray) => marks(half(cutStrip(g, s)));
      if (alike([look(first.g)], [look(f.g)]) < 0.6) moves++;
    }
    first = null;
  }
  const mid = (f: (s: Stave) => number) => medianOf(Float32Array.from(staves, f));
  const stave = staves.length ? { ...staves[0], y0: mid((s) => s.y0), s: mid((s) => s.s), n: Math.round(mid((s) => s.n)) } : null;
  return { found: staves.length, looks: n, moving: judged > 0 && moves >= 0.6 * judged, stave };
}

export async function readTab(src: FrameSource, run: RunDigits, onProgress: (f: number) => void = () => {}): Promise<TabRead | null> {
  const s = await scout(src);
  // (one look with six lines in a long video is chance)
  if (!s.stave || s.found < Math.max(1, Math.min(2, s.looks / 5))) return null;
  onProgress(0.05);
  const times = Array.from({ length: Math.max(1, Math.floor(src.duration * FPS)) }, (_, i) => i / FPS);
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
      const nums = await readNumbers(p.pic, p.n, run, (f) => onProgress(0.9 + 0.1 * f));
      if (nums.length < LEAST_NUMBERS) return null;
      return { sheet: { pages: [pageOf(p, nums)], scroll: { edge: p.edge ?? [], view: r.view } }, kind: 'scroll', pages: 1, numbers: nums.length, shown: [[p.t0, p.t1]] };
    }
  }
  const r = new PageReader(FPS);
  await go((g, t) => r.push(g, t));
  const pages = r.finish(src.duration);
  const kept: SheetPage[] = [];
  for (let i = 0; i < pages.length; i++) {
    const got = await readNumbers(pages[i].pic, pages[i].n, run);
    if (got.length) kept.push(pageOf(pages[i], got));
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
