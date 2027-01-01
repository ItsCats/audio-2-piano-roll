/**
 * The pages of a tab as one long tab, x running through the whole song from left to right. In some videos a
 * new page starts with the end of the old one: those pages are laid over each other. A page that was lost
 * for a moment counts once. But a riff that repeats looks just the same, so the tab can be put together
 * either way (JoinHow) and the sound decides (match.ts).
 */
import type { ReadNumber } from './digits';
import type { NumberMarks } from './marks';
import type { TabPage } from './pages';

/** What was read on one page (its picture is no longer needed). */
export interface SheetPage {
  t0: number;
  t1: number;
  /** strings */
  n: number;
  /** the strip's width */
  w: number;
  line: [number, number][] | null;
  numbers: ReadNumber[];
}

/** Everything read from the video. */
export interface Sheet {
  pages: SheetPage[];
  /** one scrolling strip: when its x was at the picture's left edge, and the picture's width on it */
  scroll?: { edge: [number, number][]; view: number };
}

/** [the page it lies on, px to the right of it (0: the same page again)] */
export type Lie = readonly [number, number];

export interface JoinHow {
  /** per page: which earlier page it lies on, and how far to the right of it (px); null: right after the page before */
  at: readonly (Lie | null)[];
  /** use the playing line */
  line: boolean;
  /** where the music is when a page turns: at its first note, or (what it repeats was already played) at its first new one */
  turn?: 'first' | 'new';
  /** the music starts this long after the first page shows (s; default 0) */
  wait?: number;
}

export const pageOf = (p: TabPage, numbers: ReadNumber[]): SheetPage => ({ t0: p.t0, t1: p.t1, n: p.n, w: p.pic.w, line: p.line, numbers });

export interface ColumnNote extends NumberMarks {
  /** 0: the top line */
  string: number;
  fret: number;
  sure: number;
  tied: boolean;
  or?: [number, number];
}

/** notes that start together */
export interface Column {
  x: number;
  notes: ColumnNote[];
  /** when it was on the screen */
  lo: number;
  hi: number;
}

export interface LongTab {
  columns: Column[];
  /** places where the time is known: [time, x], both rising: along the playing line, or where pages turn */
  knots: [number, number][];
  /** share of the columns whose page had a playing line */
  lined: number;
  strings: number;
  /** scrolling: when the strip's x was at the left edge; the notes sound some way to the right of it */
  edge?: [number, number][];
  /** scrolling: the picture's width on the strip */
  view?: number;
}

/** numbers closer than this belong to one column (px; the lines are 20 apart) */
const TOGETHER = 7;

export function columnsOf(numbers: readonly ReadNumber[], lo: number, hi: number): Column[] {
  const out: Column[] = [];
  for (const n of [...numbers].sort((a, b) => a.x - b.x)) {
    const c = out[out.length - 1];
    const { x: _x, ...note } = n;
    void _x;
    if (c && n.x - c.x <= TOGETHER && !c.notes.some((k) => k.string === n.string)) c.notes.push(note);
    else out.push({ x: n.x, notes: [note], lo, hi });
  }
  return out;
}

const share = (a: Column, b: Column) => a.notes.some((p) => b.notes.some((q) => p.string === q.string && p.fret === q.fret));

/** The same page again? */
export function samePage(a: readonly Column[], b: readonly Column[]): boolean {
  const same = a.filter((p) => b.some((q) => Math.abs(p.x - q.x) <= 8 && share(p, q))).length;
  return same >= 0.8 * Math.max(a.length, b.length);
}

/** Every way page b can lie on the end of page a (px to the right), the best first, at most four. */
export function overlaps(a: readonly Column[], b: readonly Column[], widthA: number): number[] {
  const out: { sc: number; d: number }[] = [];
  for (const p of a)
    for (const q of b.slice(0, 8)) {
      const d = p.x - q.x;
      if (d < 40 || !share(p, q)) continue;
      let ok = 0;
      let bad = 0;
      for (const r of a) {
        if (r.x - d < b[0].x - 8) continue;
        const near = b.find((s) => Math.abs(s.x - (r.x - d)) <= 6);
        if (near && share(near, r)) ok++;
        else if (r.x < widthA - 25) bad++;
      }
      const sc = ok - 2 * bad;
      if (sc >= 1 && !out.some((o) => Math.abs(o.d - d) < 12)) out.push({ sc, d });
    }
  return out
    .sort((p, q) => q.sc - p.sc || q.d - p.d)
    .slice(0, 4)
    .map((o) => o.d);
}

/**
 * Every way a page (or a whole screen with several rows) may lie on the one before: the pages it moves, and
 * where they go. The same screen again comes first.
 */
export function waysToJoin(pages: readonly SheetPage[]): { page: number; lies: (Lie | null)[] }[][] {
  const cols = pages.map((p) => columnsOf(p.numbers, p.t0, p.t1));
  // rows that were on the screen together
  const screens: number[][] = [];
  pages.forEach((p, i) => {
    const s = screens[screens.length - 1];
    if (s && pages[s[0]].t0 === p.t0) s.push(i);
    else screens.push([i]);
  });
  return screens.map((s, k) => {
    const b = screens[k - 1];
    if (!b || pages[s[0]].t0 - pages[b[0]].t1 >= 0.8) return [];
    const out: { page: number; lies: (Lie | null)[] }[] = [];
    if (b.length === s.length && s.every((p, i) => cols[p].length && cols[b[i]].length && samePage(cols[b[i]], cols[p]))) out.push({ page: s[0], lies: s.map((_, i) => [b[i], 0] as const) });
    const last = b[b.length - 1];
    if (cols[last].length && cols[s[0]].length) for (const d of overlaps(cols[last], cols[s[0]], pages[last].w)) out.push({ page: s[0], lies: [[last, d], ...s.slice(1).map(() => null)] });
    // nothing shared
    if (out.length) out.push({ page: s[0], lies: s.map(() => null) });
    return out;
  });
}

/** All pages in one; rows of one page follow each other from top to bottom. */
export function joinPages(pages: readonly SheetPage[], how: JoinHow): LongTab {
  const columns: Column[] = [];
  const knots: [number, number][] = [];
  const strings = Math.max(6, ...pages.map((p) => p.n));
  let prev: { t0: number; t1: number } | null = null;
  const placed: number[] = [];
  // the last column of a page is often half cut off by the edge of the picture: how it reads on the next page counts
  const atEdge = new Set<Column>();
  let end = 0;
  let lined = 0;
  let total = 0;
  pages.forEach((p, i) => {
    const cols = columnsOf(p.numbers, p.t0, p.t1);
    const lie = how.at[i] ?? null;
    const d = lie ? lie[1] : null;
    const at: number = lie ? placed[lie[0]] + lie[1] : end;
    placed[i] = at;
    if (!cols.length) return;
    const seen = columns.length ? columns[columns.length - 1].x : -Infinity;
    end = Math.max(end, at + p.w);
    const sameTime = prev !== null && prev.t0 === p.t0;
    for (const c of cols) {
      const x = c.x + at;
      const old = d !== null ? columns.find((k) => Math.abs(k.x - x) <= 7) : undefined;
      const edge = c === cols[cols.length - 1];
      if (!old) {
        const added = { ...c, x };
        columns.push(added);
        if (edge) atEdge.add(added);
        continue;
      }
      const cut = atEdge.has(old) && !edge;
      old.hi = Math.max(old.hi, p.t1);
      for (const n of c.notes) {
        const k = old.notes.findIndex((q) => q.string === n.string);
        if (k < 0) old.notes.push(n);
        else {
          // (a bow or an arrow may be cut off on one of the two pages)
          const [keep, other] = cut || old.notes[k].sure < n.sure ? [n, old.notes[k]] : [old.notes[k], n];
          old.notes[k] = { ...(other.from ? { from: other.from } : {}), ...(other.bend ? { bend: other.bend } : {}), ...(other.vibrato ? { vibrato: true as const } : {}), ...keep };
        }
      }
      if (!edge) atEdge.delete(old);
    }
    columns.sort((a, b) => a.x - b.x);
    total += cols.length;
    if (p.line && how.line) {
      lined += cols.length;
      for (const [t, x] of p.line) knots.push([t, x + at]);
    } else if (!sameTime && d !== 0) {
      const start = how.turn === 'new' ? cols.find((c) => c.x + at > seen + 7) : cols[0];
      if (start) knots.push([p.t0 + (columns.length === cols.length && !knots.length ? (how.wait ?? 0) : 0), start.x + at - 12]);
    }
    prev = { t0: p.t0, t1: p.t1 };
  });
  const last = prev as { t1: number } | null;
  if (last && columns.length && !(how.line && pages[pages.length - 1].line)) knots.push([last.t1, columns[columns.length - 1].x + 60]);
  return { columns, knots: rising(knots), lined: total ? lined / total : 0, strings };
}

/** Knots in order of x whose times rise too (those that don't fit are left out). */
export function rising(knots: readonly [number, number][]): [number, number][] {
  const s = [...knots].sort((a, b) => a[0] - b[0]);
  const out: [number, number][] = [];
  for (const k of s) if (!out.length || (k[1] > out[out.length - 1][1] + 0.2 && k[0] > out[out.length - 1][0])) out.push(k);
  return out;
}

/** The time at x along the knots; past the ends at the pace there. */
export function timeAt(knots: readonly [number, number][]): (x: number) => number {
  const n = knots.length;
  if (n < 2) return () => knots[0]?.[0] ?? 0;
  const e = Math.min(6, n - 1);
  const pace = (a: [number, number], b: [number, number]) => Math.max(20, (b[1] - a[1]) / (b[0] - a[0] + 1e-9));
  const va = pace(knots[0], knots[e]);
  const vb = pace(knots[n - 1 - e], knots[n - 1]);
  return (x) => {
    if (x <= knots[0][1]) return knots[0][0] - (knots[0][1] - x) / va;
    if (x >= knots[n - 1][1]) return knots[n - 1][0] + (x - knots[n - 1][1]) / vb;
    let a = 0;
    let b = n - 1;
    while (b - a > 1) {
      const m = (a + b) >> 1;
      if (knots[m][1] <= x) a = m;
      else b = m;
    }
    return knots[a][0] + ((knots[b][0] - knots[a][0]) * (x - knots[a][1])) / (knots[b][1] - knots[a][1]);
  };
}

/** A scrolling tab: one strip, its times known but for where on the picture the notes sound. */
export function scrollTab(p: SheetPage, scroll: { edge: [number, number][]; view: number }): LongTab {
  return { columns: columnsOf(p.numbers, p.t0, p.t1), knots: [], lined: 1, strings: Math.max(6, p.n), ...scroll };
}
