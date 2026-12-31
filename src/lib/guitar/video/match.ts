/**
 * Lines the tab up with the sound: when every column of the tab is played, and in which tuning. The guitar
 * model says how strongly each pitch starts at each moment; the gap between the picture and the sound wanders
 * slowly (a video's playing line runs like a machine, the player doesn't), so the best path of gaps is found,
 * one per column. The tuning is heard, not read: the tab is tried in every tuning and the one that fits stays.
 */
import { medianOf } from './gray';
import type { NoteSound } from './sound';
import { MUTED } from './digits';
import { joinPages, rising, scrollTab, timeAt, waysToJoin, type Column, type JoinHow, type Lie, type LongTab, type Sheet } from './join';

export interface PitchStarts {
  /** [frames × bins], 0..1: this pitch starts here */
  data: Float32Array;
  frames: number;
  bins: number;
  /** the first bin's pitch (MIDI), in the recording's own pitch */
  low: number;
  /** seconds per frame, in the recording's own time */
  hop: number;
}

export interface TabFit {
  /** the open strings, string 1 (the top line) first, with nothing of a capo taken off */
  open: number[];
  /** the tab put together the way that fits the sound best */
  columns: Column[];
  /** the time of every column */
  times: number[];
  /** how strongly each column's notes were heard there (0..1) */
  heard: number[];
  /** the mean of it, in this tuning and in the best other one (not an octave away) */
  score: number;
  other: number;
  /** how each note sounds (sound.ts), per column and note */
  sound?: (NoteSound | null)[][];
}

export const STANDARD = [64, 59, 55, 50, 45, 40];
/** a note heard an octave off counts this much */
const OCTAVE = 0.55;

/** The starts, spread a little in time (a start a frame or two off still counts). */
export function spread(e: PitchStarts, by = 2): PitchStarts {
  const { data, frames, bins } = e;
  const out = Float32Array.from(data);
  for (let d = 1; d <= by; d++) {
    const w = 1 - 0.25 * d;
    for (let t = 0; t < frames; t++)
      for (let b = 0; b < bins; b++) {
        const o = t * bins + b;
        if (t >= d) out[o] = Math.max(out[o], w * data[o - d * bins]);
        if (t + d < frames) out[o] = Math.max(out[o], w * data[o + d * bins]);
      }
  }
  return { ...e, data: out };
}

/** how strongly the column's notes start at frame f */
function heardAt(e: PitchStarts, c: Column, open: readonly number[], f: number): number {
  if (f < 0 || f >= e.frames) return -0.5;
  let s = 0;
  let n = 0;
  for (const k of c.notes) {
    if (k.fret === MUTED || k.string >= open.length) continue;
    const b = open[k.string] + k.fret - e.low;
    const o = f * e.bins;
    let v = b >= 0 && b < e.bins ? e.data[o + b] : 0;
    if (b - 12 >= 0 && b - 12 < e.bins) v = Math.max(v, OCTAVE * e.data[o + b - 12]);
    if (b + 12 >= 0 && b + 12 < e.bins) v = Math.max(v, OCTAVE * e.data[o + b + 12]);
    s += v;
    n++;
  }
  return n ? s / n : 0;
}

export interface FollowOptions {
  /** the farthest the sound may be from the first guess (s) */
  reach: number;
  /** how far the gap may wander in a second (s) at the price `price` */
  drift: number;
  price: number;
  /** time between two gaps that are tried (s) */
  step?: number;
  /** keep each column near the time it was on the screen */
  screen?: boolean;
}

/** The best path of gaps: a time for every column (rising), and its mean score. */
export function follow(e: PitchStarts, cols: readonly Column[], prior: readonly number[], open: readonly number[], o: FollowOptions): { times: number[]; score: number } {
  const step = o.step ?? e.hop;
  const B: number[] = [];
  for (let b = -o.reach; b <= o.reach + 1e-9; b += step) B.push(b);
  const nb = B.length;
  let V = new Float64Array(nb);
  const from: Int16Array[] = [];
  cols.forEach((c, i) => {
    const U = new Float64Array(nb);
    const back = new Int16Array(nb);
    const g = i ? Math.max(0, prior[i] - prior[i - 1]) : 0;
    const k = (o.price * step) / (o.drift * Math.sqrt(Math.max(0.12, Math.min(3, g))));
    // columns keep their order: at least 30 ms on, and longer when a string is picked again
    const apart = i && c.notes.some((a) => cols[i - 1].notes.some((b) => b.string === a.string)) ? 0.085 : 0.03;
    const lead = i ? Math.floor((g - apart) / step) : 0;
    let m = -Infinity;
    let mi = 0;
    // the best earlier gap up to `lead` steps to the right, at the price of the distance: once from the
    // left (running), once from the right (within the allowed lead)
    for (let j = 0; j < nb; j++) {
      const t = prior[i] + B[j];
      let s = heardAt(e, c, open, Math.round(t / e.hop));
      if (o.screen) s -= 0.5 * (Math.max(0, c.lo - 0.4 - t) + Math.max(0, t - c.hi - 0.4));
      if (!i) {
        U[j] = s - (0.02 * Math.abs(B[j])) / o.reach;
        continue;
      }
      m -= k;
      const here = j + Math.min(0, lead);
      if (here >= 0 && lead < 0) {
        // the columns are too close on the first guess: the gap has to grow
        const v = V[here] + lead * k;
        if (m < v) {
          m = v;
          mi = here;
        }
      } else if (lead >= 0 && V[j] > m) {
        m = V[j];
        mi = j;
      }
      let best = m;
      let bi = mi;
      for (let q = j + 1; q <= Math.min(nb - 1, j + lead); q++) {
        const v = V[q] - (q - j) * k;
        if (v > best) {
          best = v;
          bi = q;
        }
      }
      U[j] = best + s;
      back[j] = bi;
    }
    from.push(back);
    V = U;
  });
  let j = 0;
  for (let q = 1; q < nb; q++) if (V[q] > V[j]) j = q;
  const score = cols.length ? V[j] / cols.length : 0;
  const times = new Array<number>(cols.length);
  for (let i = cols.length - 1; i >= 0; i--) {
    times[i] = prior[i] + B[j];
    j = from[i][j];
  }
  return { times, score };
}

/** The first guess and how freely the sound may differ from it. */
function firstGuess(tab: LongTab, e: PitchStarts, open: readonly number[]): { prior: number[]; opts: FollowOptions } {
  const cols = tab.columns;
  if (!tab.edge) {
    const at = timeAt(tab.knots);
    const prior = cols.map((c) => at(c.x));
    return tab.lined > 0.6 ? { prior, opts: { reach: 0.8, drift: 0.1, price: 0.06 } } : { prior, opts: { reach: 2.2, drift: 0.2, price: 0.06, screen: true } };
  }
  // scrolling: the notes sound at a fixed place on the picture; the place that fits the sound best
  const edge = rising(tab.edge);
  const at = timeAt(edge);
  let best = { s: -Infinity, x: 0 };
  const view = tab.view ?? 300;
  for (let x = 0; x < view; x += 2) {
    let s = 0;
    for (const c of cols) s += Math.max(0, heardAt(e, c, open, Math.round(at(c.x - x) / e.hop)));
    // (without a clear answer: left of the middle, where most have it)
    s = s / cols.length - 0.02 * Math.abs(x / view - 0.33);
    if (s > best.s) best = { s, x };
  }
  return { prior: cols.map((c) => at(c.x - best.x)), opts: { reach: 0.5, drift: 0.05, price: 0.08 } };
}

interface Way {
  tab: LongTab;
  how: JoinHow | null;
}

/** half steps the lowest string is often dropped */
const DROPS = [0, -2];
/** a column heard at least this well is worth having; one heard less speaks against the way the tab was put together */
const WORTH = 0.35;

/**
 * Times and tuning of the whole tab. `open`: the open strings as set on the Import page (capo added).
 * `picked`: the user chose them, so they stay unless the sound clearly says otherwise.
 */
export function fitTab(sheet: Sheet, starts: PitchStarts, open: readonly number[] = STANDARD, picked = false): TabFit | null {
  const e = spread(starts);
  const some = sheet.pages.some((p) => p.line);
  const joins = sheet.scroll ? [] : waysToJoin(sheet.pages);
  const ways: Way[] = [];
  if (sheet.scroll) ways.push({ tab: scrollTab(sheet.pages[0], sheet.scroll), how: null });
  else
    for (const line of some ? [true, false] : [false])
      for (const lay of [0, 1, 2]) {
        // every page lies on the one before where it can; none does; only the same page again
        const at: (Lie | null)[] = sheet.pages.map(() => null);
        for (const o of joins) if (o.length && (lay === 0 || (lay === 2 && o[0].lies[0]?.[1] === 0))) o[0].lies.forEach((l, i) => (at[o[0].page + i] = l));
        if (ways.some((w) => w.how!.line === line && w.how!.at.join('|') === at.join('|'))) continue;
        for (const turn of at.some((l) => l && l[1] > 0) ? (['first', 'new'] as const) : (['first'] as const)) {
          const how: JoinHow = { line, at, turn };
          ways.push({ how, tab: joinPages(sheet.pages, how) });
        }
      }
  const usable = (t: LongTab) => t.columns.length >= 3 && (!!t.edge || t.knots.length >= 2);
  const good = ways.filter((w) => usable(w.tab));
  if (!good.length) return null;
  const strings = Math.max(open.length, ...good.map((w) => w.tab.strings));
  const base = [...open];
  // more strings than the tuning names: fourths below
  while (base.length < strings) base.push(base[base.length - 1] - 5);
  // the tuning is tried on a part of the song (the densest 300 columns), coarsely
  const part = busiest(good[0].tab, 300);
  const lows = part.columns.reduce((a, c) => a + c.notes.filter((n) => n.string === base.length - 1 && n.fret !== MUTED).length, 0);
  const tries: { open: number[]; k: number; s: number }[] = [];
  for (let k = -7; k <= 9; k++)
    for (const drop of lows >= 3 ? DROPS : [0]) {
      const o = base.map((x, i) => x + k + (i === base.length - 1 ? drop : 0));
      const { prior, opts } = firstGuess(part, e, o);
      const { score } = follow(e, part.columns, prior, o, { ...opts, step: e.hop * 3 });
      tries.push({ open: o, k, s: score + (k === 0 && !drop ? 0.02 : 0) });
    }
  tries.sort((a, b) => b.s - a.s);
  const best = tries[0];
  // (an octave away, or only the low string another: not a rival)
  const other = tries.find((t) => t.k !== best.k && Math.abs(t.k - best.k) !== 12)?.s ?? 0;
  const run = ({ tab, how }: Way, tuned: number[]) => {
    const { prior, opts } = firstGuess(tab, e, tuned);
    const r = follow(e, tab.columns, prior, tuned, opts);
    const heard = tab.columns.map((c, i) => Math.max(0, heardAt(e, c, tuned, Math.round(r.times[i] / e.hop))));
    return { tab, how, times: r.times, heard, worth: heard.reduce((a, h) => a + h - WORTH, 0) };
  };
  // the sound can't tell the tunings apart: the one from the Import page
  const mine = tries.find((t) => t.open.every((x, i) => x === base[i]))!.s;
  let tuned = best.s < 1.2 * Math.max(0.03, other) || (picked && best.s < 1.5 * Math.max(0.05, mine)) ? base : best.open;
  const pick = () => good.map((t) => run(t, tuned)).reduce((a, b) => (b.worth > a.worth + 0.02 * a.tab.columns.length ? b : a));
  let r = pick();
  // page by page: does it lie on the one before in another way? The sound says
  const settle = () => {
    for (const o of joins)
      for (const { page, lies } of o) {
        const how: JoinHow | null = r.how;
        if (!how || lies.every((l, i) => String(how.at[page + i]) === String(l))) continue;
        const next: JoinHow = { ...how, at: how.at.map((x, k) => (k >= page && k < page + lies.length ? lies[k - page] : x)) };
        const tab = joinPages(sheet.pages, next);
        if (!usable(tab)) continue;
        const q = run({ tab, how: next }, tuned);
        if (q.worth > r.worth + 0.15) r = q;
      }
  };
  settle();
  // without a line: the first page is often there before the music starts
  const wait = () => {
    const how: JoinHow | null = r.how;
    const first = sheet.pages[0];
    if (!how || (how.line && first.line)) return;
    for (let w = 0.7; w < 0.8 * (first.t1 - first.t0); w += 0.7) {
      const next: JoinHow = { ...how, wait: w };
      const q = run({ tab: joinPages(sheet.pages, next), how: next }, tuned);
      if (q.worth > r.worth + 0.15) r = q;
    }
  };
  wait();
  // single strings in another pitch (open tunings): what each string's notes sound like at these times
  const moved = picked && tuned === base ? base : tuned.map((x, s) => x + stringOffset(e, r.tab.columns, r.times, tuned, s));
  if (moved.some((x, i) => x !== tuned[i])) {
    const was = tuned;
    tuned = moved;
    const q = run(r, tuned);
    if (q.worth > r.worth) {
      r = q;
      settle();
    } else tuned = was;
  }
  const columns = settleDoubts(e, r.tab.columns, r.times, tuned);
  return { open: tuned, columns, times: evenOut(r.times, r.heard, columns), heard: r.heard, score: r.heard.reduce((a, b) => a + b, 0) / r.heard.length, other };
}

/** a column heard at least this well keeps its time */
const SURE = 0.3;
/** and one heard less than this was not heard */
const UNHEARD = 0.1;

/** Columns nobody heard (muted strings, notes lost in the mix) go between their heard neighbours, spaced as on the picture. */
function evenOut(times: readonly number[], heard: readonly number[], cols: readonly Column[]): number[] {
  const out = [...times];
  let a = heard.findIndex((h) => h >= SURE);
  for (let b = a + 1; a >= 0 && b < out.length; b++) {
    if (heard[b] < SURE) continue;
    const w = cols[b].x - cols[a].x;
    for (let i = a + 1; i < b && w > 0; i++) if (heard[i] < UNHEARD) out[i] = times[a] + ((times[b] - times[a]) * (cols[i].x - cols[a].x)) / w;
    a = b;
  }
  // (in order: a note that was moved may have passed one that wasn't)
  for (let i = 1; i < out.length; i++) out[i] = Math.max(out[i], out[i - 1]);
  return out;
}

/** how much the sound counts against the picture when a number could be two */
const EAR = 0.8;

/** A number that could be two: the one that is heard there, unless the picture is much surer of the other. */
function settleDoubts(e: PitchStarts, cols: readonly Column[], times: readonly number[], open: readonly number[]): Column[] {
  const near = (i: number, pitch: number) => {
    const f = Math.round(times[i] / e.hop);
    const b = pitch - e.low;
    let v = 0;
    if (b >= 0 && b < e.bins) for (let d = -4; d <= 4; d++) if (f + d >= 0 && f + d < e.frames) v = Math.max(v, e.data[(f + d) * e.bins + b]);
    return v;
  };
  return cols.map((c, i) => ({
    ...c,
    notes: c.notes.map((n) => {
      if (!n.or || n.string >= open.length || n.fret === MUTED || n.or[0] === MUTED) return n;
      const [fret, sure] = n.or;
      const other = open[n.string] + fret;
      // (a pitch another string plays here proves nothing)
      if (c.notes.some((m) => m !== n && m.fret !== MUTED && m.string < open.length && open[m.string] + m.fret === other)) return n;
      return sure + EAR * near(i, other) > n.sure + EAR * near(i, open[n.string] + n.fret) + 0.05 ? { ...n, fret, sure: n.sure, or: [n.fret, n.sure] as [number, number] } : n;
    }),
  }));
}

/** The part of the tab with the most columns in a row, at most `n`. */
function busiest(tab: LongTab, n: number): LongTab {
  const c = tab.columns;
  if (c.length <= n) return tab;
  let at = 0;
  let least = Infinity;
  for (let i = 0; i + n <= c.length; i += 10) {
    const d = c[i + n - 1].x - c[i].x;
    if (d < least) {
      least = d;
      at = i;
    }
  }
  return { ...tab, columns: c.slice(at, at + n) };
}

/**
 * Half steps string s is off the tuning (0: it fits, or too few notes to say). A pitch another string plays at
 * the same time proves nothing.
 */
function stringOffset(e: PitchStarts, cols: readonly Column[], times: readonly number[], open: readonly number[], s: number): number {
  const at: { f: number; fret: number; mates: number[] }[] = [];
  cols.forEach((c, i) => {
    for (const n of c.notes)
      if (n.string === s && n.fret !== MUTED && !n.tied) at.push({ f: Math.round(times[i] / e.hop), fret: n.fret, mates: c.notes.filter((m) => m !== n && m.fret !== MUTED && m.string < open.length).map((m) => open[m.string] + m.fret) });
  });
  const fit = (o: number): [number, number] => {
    let sum = 0;
    let n = 0;
    for (const { f, fret, mates } of at) {
      const p = open[s] + o + fret;
      if (mates.some((m) => m === p || Math.abs(m - p) === 12)) continue;
      const b = p - e.low;
      let v = 0;
      if (b >= 0 && b < e.bins) for (let d = -6; d <= 6; d++) if (f + d >= 0 && f + d < e.frames) v = Math.max(v, e.data[(f + d) * e.bins + b]);
      sum += v;
      n++;
    }
    return [n ? sum / n : 0, n];
  };
  const [now, count] = fit(0);
  if (count < 6) return 0;
  let best = 0;
  let top = now;
  for (let o = -5; o <= 4; o++) {
    const [v, n] = fit(o);
    if (n >= 6 && v > top) {
      top = v;
      best = o;
    }
  }
  return best !== 0 && now < 0.35 && top > now + 0.25 ? best : 0;
}

/** The typical time between two columns (s). */
export const usualStep = (times: readonly number[]): number => (times.length < 2 ? 0.25 : medianOf(Float32Array.from(times.slice(1), (t, i) => t - times[i])));
