/**
 * Reading the tab a guitar video shows (src/lib/guitar/video), on pictures drawn here: finding the lines,
 * following pages, the playing line and a scrolling tab, putting pages together, and lining the tab up with
 * the sound (time, tuning, capo). The numbers themselves are read in guitarVideoDigits.test.ts.
 */
import { describe, expect, it } from 'vitest';
import type { Gray } from '../../src/lib/guitar/video/gray';
import { alike, boxBlur, marks, medianOf } from '../../src/lib/guitar/video/gray';
import { findStaves } from '../../src/lib/guitar/video/stave';
import { SP, cutStrip, half, rowOf } from '../../src/lib/guitar/video/strip';
import { PageReader } from '../../src/lib/guitar/video/pages';
import { ScrollReader } from '../../src/lib/guitar/video/scroll';
import { columnsOf, joinPages, overlaps, rising, samePage, timeAt, waysToJoin, type SheetPage } from '../../src/lib/guitar/video/join';
import { MUTED, peaks, CLASSES, type ReadNumber } from '../../src/lib/guitar/video/digits';
import { STANDARD, fitTab, type PitchStarts } from '../../src/lib/guitar/video/match';
import { fitIsGood, notesFromTab, tuningOf } from '../../src/lib/guitar/video/notes';
import { pitchStarts } from '../../src/lib/guitar/transcribe/starts';
import type { GuitarNote } from '../../src/lib/guitar/types';

/** a repeatable random number 0..1 */
const dice = (seed: number) => () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
};

interface Look {
  w?: number;
  h?: number;
  y0?: number;
  s?: number;
  lines?: number;
  back?: number;
  ink?: number;
  x1?: number;
  x2?: number;
  noise?: number;
  /** marks: [x, string, shape] */
  at?: [number, number, number][];
  /** an upright line at x */
  line?: number;
}

/** A frame with a tab: lines, block marks (each shape different) and maybe the playing line. */
function frame(o: Look = {}, seed = 1): Gray {
  const { w = 640, h = 360, y0 = 220, s = 16, lines = 6, back = 30, ink = 220, x1 = 0, x2 = w, noise = 2, at = [], line } = o;
  const r = dice(seed);
  const d = new Uint8Array(w * h);
  for (let i = 0; i < d.length; i++) d[i] = Math.max(0, Math.min(255, back + (r() - 0.5) * 2 * noise));
  const put = (x: number, y: number, v: number) => {
    if (x >= 0 && x < w && y >= 0 && y < h) d[Math.round(y) * w + Math.round(x)] = v;
  };
  for (let k = 0; k < lines; k++) for (let x = x1; x < x2; x++) put(x, y0 + k * s, back + (ink - back) * 0.5);
  for (const [x, k, shape] of at)
    for (let a = 0; a < 3; a++)
      for (let b = 0; b < 5; b++)
        for (let u = 0; u < 3; u++) for (let v = 0; v < 2; v++) put(x - 4 + a * 3 + u, y0 + k * s - 5 + b * 2 + v, (shape >> (a + 3 * b)) & 1 ? ink : back);
  if (line !== undefined) for (let y = y0 - 6; y < y0 + (lines - 1) * s + 6; y++) for (let u = 0; u < 2; u++) put(line + u, y, ink);
  return { w, h, data: d };
}

const SHAPES = [0b111101101101111, 0b010010010011010, 0b111001111100111, 0b111100110100111, 0b100100111101101, 0b111100111001111];

describe('finding the tab', { timeout: 30_000 }, () => {
  it('finds six even lines, light or dark, to a tenth of a pixel', () => {
    for (const look of [{}, { back: 240, ink: 40 }, { back: 90, ink: 130 }]) {
      const s = findStaves(frame(look));
      expect(s).toHaveLength(1);
      expect(s[0].n).toBe(6);
      expect(s[0].y0).toBeCloseTo(220, 0);
      expect(s[0].s).toBeCloseTo(16, 1);
      expect(s[0].light).toBe(!('back' in look) || look.back === 90);
    }
  });
  it('finds a tab that covers only a part of the picture', () => {
    const s = findStaves(frame({ x1: 130, x2: 470 }));
    expect(s).toHaveLength(1);
    expect(s[0].cols[0]).toBeGreaterThanOrEqual(3);
    expect(s[0].cols[1]).toBeLessThanOrEqual(15);
  });
  it('counts four and seven lines, and finds two rows', () => {
    expect(findStaves(frame({ lines: 7, y0: 200 }))[0]?.n).toBe(7);
    const two = frame({ y0: 40 });
    const b = frame({ y0: 220 });
    for (let i = 180 * 640; i < two.data.length; i++) two.data[i] = b.data[i];
    expect(findStaves(two).map((s) => Math.round(s.y0))).toEqual([40, 220]);
  });
  it('finds nothing in noise, a plain picture or the five lines of sheet music', () => {
    expect(findStaves(frame({ lines: 0, noise: 40 }))).toEqual([]);
    expect(findStaves(frame({ lines: 0, noise: 0 }))).toEqual([]);
    expect(findStaves(frame({ lines: 5 }))).toEqual([]);
  });
  it('cuts the tab out with its lines 20 px apart', () => {
    const g = frame({ s: 13, y0: 200 });
    const p = cutStrip(g, findStaves(g)[0]);
    expect(p.h).toBe(180);
    expect(p.w).toBe(Math.floor(640 / (13 / SP)));
    for (let k = 0; k < 6; k++) {
      const row = (y: number) => medianOf(Float32Array.from(p.data.subarray(y * p.w, (y + 1) * p.w)));
      expect(row(rowOf(k))).toBeGreaterThan(row(rowOf(k) + 10) + 30);
    }
  });
});

describe('small picture helpers', () => {
  it('median, blur, and how alike two pictures are', () => {
    expect(medianOf(Float32Array.from([3, 1, 2]))).toBe(2);
    expect(medianOf(Float32Array.from([4, 1, 2, 3]))).toBe(2.5);
    const flat: Gray = { w: 9, h: 7, data: new Uint8Array(63).fill(50) };
    expect([...boxBlur(flat, 2).data].every((v) => Math.abs(v - 50) < 1e-3)).toBe(true);
    const strip = (at: [number, number, number][]) => marks(half(cutStrip(frame({ at, noise: 1 }), { y0: 220, s: 16, n: 6 })));
    const a = strip([[100, 2, SHAPES[2]], [200, 3, SHAPES[3]]]);
    expect(alike([a], [a])).toBeCloseTo(1, 5);
    expect(alike([a], [strip([[100, 2, SHAPES[2]], [200, 3, SHAPES[3]]])])).toBeGreaterThan(0.95);
    expect(alike([a], [strip([[300, 1, SHAPES[2]], [450, 4, SHAPES[3]]])])).toBeLessThan(0.3);
    // the string lines alone are nothing to compare
    expect(alike([strip([])], [strip([])])).toBe(1);
  });
});

describe('pages', { timeout: 30_000 }, () => {
  const page = (k: number): [number, number, number][] => Array.from({ length: 8 }, (_, i) => [50 + i * 72, (i * (k + 2) + k) % 6, SHAPES[(i + k) % 6]]);
  it('knows when the page turns, and follows the playing line', () => {
    const r = new PageReader(10);
    // three pages of 4 s; the line glides over each
    for (let i = 0; i < 120; i++) r.push(frame({ at: page(Math.floor(i / 40)), line: 30 + ((i % 40) / 40) * 580 }, i + 1), i / 10);
    const p = r.finish(12);
    expect(p.map((x) => Math.round(x.t0))).toEqual([0, 4, 8]);
    for (const x of p) {
      expect(x.n).toBe(6);
      expect(x.line).not.toBeNull();
      const f = x.pic.w / 640;
      const at = timeAt(rising(x.line!));
      // the middle of the picture is passed in the middle of the page's time
      expect(Math.abs(at(320 * f) - (x.t0 + 2))).toBeLessThan(0.15);
    }
  });
  it('sees no line where there is none', () => {
    const r = new PageReader(10);
    for (let i = 0; i < 60; i++) r.push(frame({ at: page(Math.floor(i / 30)) }, i + 1), i / 10);
    const p = r.finish(6);
    expect(p).toHaveLength(2);
    expect(p.every((x) => x.line === null)).toBe(true);
  });
  it('a page that looks the same twice is played twice when the line starts over', () => {
    const r = new PageReader(10);
    for (let i = 0; i < 80; i++) r.push(frame({ at: page(0), line: 30 + ((i % 40) / 40) * 580 }, i + 1), i / 10);
    const p = r.finish(8);
    expect(p).toHaveLength(2);
    expect(p[1].t0).toBeCloseTo(4, 0);
  });
  it('ends a page when the tab goes away', () => {
    const r = new PageReader(10);
    for (let i = 0; i < 60; i++) r.push(i < 40 ? frame({ at: page(1) }, i + 1) : frame({ lines: 0 }, i + 1), i / 10);
    const p = r.finish(6);
    expect(p).toHaveLength(1);
    expect(p[0].t1).toBeCloseTo(4, 1);
  });
});

describe('a scrolling tab', { timeout: 30_000 }, () => {
  it('measures the pace and makes one long strip; a logo that stands still is gone', () => {
    const notes = Array.from({ length: 30 }, (_, i): [number, number, number] => [300 + i * 60, (i * 5) % 6, SHAPES[i % 6]]);
    const look = (t: number): Look => ({ at: [...notes.map(([x, k, s]): [number, number, number] => [Math.round(x - t * 100), k, s]), [600, 1, 0b111111111111111]] });
    const r = new ScrollReader(findStaves(frame(look(0)))[0]);
    for (let i = 0; i < 100; i++) r.push(frame(look(i / 10), i + 1), i / 10);
    const p = r.finish();
    expect(p?.kind).toBe('scroll');
    const e = p!.edge!;
    // 100 px a second, on a strip 20/16 as large
    expect((e[e.length - 1][1] - e[0][1]) / (e[e.length - 1][0] - e[0][0])).toBeGreaterThan(123);
    expect((e[e.length - 1][1] - e[0][1]) / (e[e.length - 1][0] - e[0][0])).toBeLessThan(127);
    // the numbers stand where they were drawn
    const bright = (x: number, k: number) => {
      let m = 0;
      for (let y = -8; y <= 8; y++) for (let u = -6; u <= 6; u++) m = Math.max(m, p!.pic.data[(rowOf(k) + y) * p!.pic.w + Math.round(x) + u]);
      return m;
    };
    for (const [x, k] of notes.slice(2, 14)) expect(bright(x * 1.25, k)).toBeGreaterThan(170);
  });
  it('the frames of a video are not evenly spaced', () => {
    const notes = Array.from({ length: 30 }, (_, i): [number, number, number] => [300 + i * 60, (i * 5) % 6, SHAPES[i % 6]]);
    const look = (t: number): Look => ({ at: notes.map(([x, k, s]): [number, number, number] => [Math.round(x - t * 100), k, s]) });
    const r = new ScrollReader(findStaves(frame(look(0)))[0]);
    // one or two tenths of a second apart
    let t = 0;
    for (let i = 0; i < 70; i++) {
      r.push(frame(look(t), i + 1), t);
      t = Math.round((t + (i % 3 === 0 ? 0.2 : 0.1)) * 10) / 10;
    }
    const e = r.finish()!.edge!;
    for (const [at, x] of e) expect(Math.abs(x - e[0][1] - (at - e[0][0]) * 125)).toBeLessThan(6);
  });
  it('a page that stands still is not scrolling', () => {
    const g = frame({ at: [[100, 2, SHAPES[1]]] });
    const r = new ScrollReader(findStaves(g)[0]);
    for (let i = 0; i < 60; i++) r.push(frame({ at: [[100, 2, SHAPES[1]]] }, i + 1), i / 10);
    expect(r.finish()).toBeNull();
  });
});

const num = (string: number, x: number, fret: number, tied = false): ReadNumber => ({ string, x, fret, sure: 0.95, tied });
const sheetPage = (t0: number, t1: number, numbers: ReadNumber[], line: [number, number][] | null = null): SheetPage => ({ t0, t1, n: 6, w: 800, line, numbers });

describe('putting pages together', () => {
  it('numbers above each other are one column', () => {
    const c = columnsOf([num(0, 100, 3), num(1, 103, 5), num(2, 140, 7)], 0, 1);
    expect(c.map((x) => x.notes.length)).toEqual([2, 1]);
  });
  it('finds where a page repeats the end of the one before, and the same page', () => {
    const a = [num(0, 100, 3), num(1, 300, 5), num(2, 500, 7), num(3, 700, 8)];
    const b = [num(2, 50, 7), num(3, 250, 8), num(4, 450, 10)];
    const [A, B] = [columnsOf(a, 0, 4), columnsOf(b, 4, 8)];
    expect(overlaps(A, B, 800)[0]).toBe(450);
    expect(samePage(A, B)).toBe(false);
    expect(samePage(A, A)).toBe(true);
    const pages = [sheetPage(0, 4, a), sheetPage(4, 8, b)];
    const ways = waysToJoin(pages);
    expect(ways[0]).toEqual([]);
    expect(ways[1][0]).toEqual({ page: 1, lies: [[0, 450]] });
    const laid = joinPages(pages, { line: false, at: [null, [0, 450]] });
    expect(laid.columns.map((c) => c.notes[0].fret)).toEqual([3, 5, 7, 8, 10]);
    expect(joinPages(pages, { line: false, at: [null, null] }).columns).toHaveLength(7);
  });
  it('a number half cut off at the end of a page counts as the next page shows it', () => {
    // the last "11" is cut in the middle: it reads as a sure 1; on the next page it stands in the open
    const a = [num(0, 100, 3), num(1, 300, 5), num(2, 500, 13), num(2, 700, 1)];
    const b = [num(2, 50, 13), num(2, 250, 11), num(4, 450, 10)];
    const how = { line: false, at: [null, [0, 450]] as (null | [number, number])[] };
    expect(joinPages([sheetPage(0, 4, a), sheetPage(4, 8, b)], how).columns.map((c) => c.notes[0].fret)).toEqual([3, 5, 13, 11, 10]);
  });
  it('rows of one screen follow each other, and the same screen twice is laid on itself', () => {
    const r1 = [num(0, 100, 3), num(0, 300, 5)];
    const r2 = [num(1, 100, 6), num(1, 300, 8)];
    const pages = [sheetPage(0, 4, r1), sheetPage(0, 4, r2), sheetPage(4, 8, r1), sheetPage(4, 8, r2)];
    const again = waysToJoin(pages).flat().find((w) => w.lies[0]?.[1] === 0)!;
    expect(again).toEqual({ page: 2, lies: [[0, 0], [1, 0]] });
    expect(joinPages(pages, { line: false, at: [null, null, ...again.lies] }).columns.map((c) => c.notes[0].fret)).toEqual([3, 5, 6, 8]);
  });
  it('times rise along the knots and go on past the ends', () => {
    expect(rising([[0, 10], [1, 5], [2, 20], [2, 30], [3, 40]])).toEqual([[0, 10], [2, 20], [3, 40]]);
    const t = timeAt([[1, 100], [2, 200], [4, 300]]);
    expect(t(150)).toBeCloseTo(1.5);
    expect(t(250)).toBeCloseTo(3);
    expect(t(50)).toBeLessThan(1);
    expect(t(400)).toBeGreaterThan(4);
  });
});

/** what the model would hear of these notes: [time, pitch] */
function heard(notes: [number, number][], seconds: number): PitchStarts {
  const hop = 256 / 22050;
  const frames = Math.ceil(seconds / hop);
  const data = new Float32Array(frames * 48);
  for (const [t, m] of notes) if (m >= 40 && m < 88) data[Math.round(t / hop) * 48 + m - 40] = 0.9;
  return { data, frames, bins: 48, low: 40, hop };
}

/** a tune with an uneven rhythm: [time, string 0.., fret] */
function tune(n: number, seed = 7): [number, number, number][] {
  const r = dice(seed);
  let t = 0.4;
  return Array.from({ length: n }, () => {
    const x: [number, number, number] = [t, Math.floor(r() * 6), Math.floor(r() * 12)];
    t += [0.2, 0.25, 0.4, 0.5][Math.floor(r() * 4)];
    return x;
  });
}

/** its pages, 8 columns each; `line`: the playing line runs `late` behind the sound */
function pagesOf(T: [number, number, number][], line: boolean, late = 0): SheetPage[] {
  const out: SheetPage[] = [];
  for (let i = 0; i < T.length; i += 8) {
    const part = T.slice(i, i + 8);
    const x = (k: number) => 40 + k * 90;
    out.push(
      sheetPage(
        i ? part[0][0] - 0.1 : 0,
        (T[i + 8]?.[0] ?? part[part.length - 1][0] + 1) - 0.1,
        part.map(([, s, f], k) => num(s, x(k), f)),
        line ? part.map(([t], k): [number, number] => [t + late, x(k)]) : null,
      ),
    );
  }
  return out;
}

describe('lining the tab up with the sound', () => {
  const T = tune(40);
  const end = T[T.length - 1][0] + 2;
  const off = (f: { times: number[] }) => Math.max(...f.times.map((t, i) => Math.abs(t - T[i][0])));
  it('takes the times from the sound when the playing line runs late', () => {
    const f = fitTab({ pages: pagesOf(T, true, 0.25) }, heard(T.map(([t, s, x]) => [t, STANDARD[s] + x]), end))!;
    expect(f.open).toEqual(STANDARD);
    expect(f.columns).toHaveLength(40);
    expect(off(f)).toBeLessThan(0.03);
    expect(f.score).toBeGreaterThan(0.8);
  });
  it('finds the times without a line, from the pages alone', () => {
    const f = fitTab({ pages: pagesOf(T, false) }, heard(T.map(([t, s, x]) => [t, STANDARD[s] + x]), end))!;
    expect(f.open).toEqual(STANDARD);
    expect(f.times.filter((t, i) => Math.abs(t - T[i][0]) < 0.05).length).toBeGreaterThanOrEqual(38);
  });
  it('hears half a step down, drop D and a capo', () => {
    for (const [open, tuning, capo] of [
      [[63, 58, 54, 49, 44, 39], [63, 58, 54, 49, 44, 39], 0],
      [[64, 59, 55, 50, 45, 38], [64, 59, 55, 50, 45, 38], 0],
      [[66, 61, 57, 52, 47, 42], STANDARD, 2],
    ] as [number[], number[], number][]) {
      const f = fitTab({ pages: pagesOf(T, true) }, heard(T.map(([t, s, x]) => [t, open[s] + x]), end))!;
      expect(f.open).toEqual(open);
      expect(tuningOf(f.open)).toEqual({ tuning, capo });
    }
  });
  it('keeps the tuning the user picked unless the sound clearly says otherwise', () => {
    const silence = heard([], end);
    const down = STANDARD.map((x) => x - 2);
    expect(fitTab({ pages: pagesOf(T, true) }, silence, down, true)!.open).toEqual(down);
    expect(fitIsGood(fitTab({ pages: pagesOf(T, true) }, silence)!)).toBe(false);
    expect(fitTab({ pages: pagesOf(T, true) }, heard(T.map(([t, s, x]) => [t, STANDARD[s] + x]), end), down, true)!.open).toEqual(STANDARD);
  });
  it('a riff that repeats page after page is not laid on itself; a page seen twice is', () => {
    const riff = tune(8, 3);
    const long = riff[7][0] + 0.4;
    const twice = [...riff, ...riff.map(([t, s, f]): [number, number, number] => [t + long, s, f])];
    const both = fitTab({ pages: pagesOf(twice, false) }, heard(twice.map(([t, s, f]) => [t, STANDARD[s] + f]), 2 * long + 1))!;
    expect(both.columns).toHaveLength(16);
    // the same page, lost for a moment in the middle: played once
    const p = pagesOf(riff, false)[0];
    const mid = (riff[3][0] + riff[4][0]) / 2;
    const once = fitTab({ pages: [{ ...p, t1: mid }, { ...p, t0: mid + 0.1 }] }, heard(riff.map(([t, s, f]) => [t, STANDARD[s] + f]), long + 1))!;
    expect(once.columns).toHaveLength(8);
  });
  it('a blurry number that could be two is the one that is heard', () => {
    const pages = pagesOf(T, true);
    // read as the wrong number, but the right one was close
    const n = pages[1].numbers[3];
    const right = n.fret;
    pages[1].numbers[3] = { ...n, fret: right + 2, sure: 0.55, or: [right, 0.4] };
    // read right, with a doubt the sound doesn't share
    const m = pages[2].numbers[2];
    pages[2].numbers[2] = { ...m, sure: 0.6, or: [m.fret + 3, 0.35] };
    const f = fitTab({ pages }, heard(T.map(([t, s, x]) => [t, STANDARD[s] + x]), end))!;
    expect(f.columns[11].notes[0].fret).toBe(right);
    expect(f.columns[18].notes[0].fret).toBe(m.fret);
  });
  it('a scrolling tab: finds where on the picture the notes sound', () => {
    const X = T.map(([t]) => 200 + t * 120);
    const sheet = { pages: [sheetPage(0, end, T.map(([, s, f], i) => num(s, X[i], f)))], scroll: { edge: Array.from({ length: Math.ceil(end * 10) }, (_, i): [number, number] => [i / 10, i * 12]), view: 640 } };
    const f = fitTab(sheet, heard(T.map(([t, s, x]) => [t, STANDARD[s] + x]), end))!;
    expect(off(f)).toBeLessThan(0.04);
  });
});

describe('from the tab to guitar notes', () => {
  const col = (x: number, notes: [number, number, boolean?][]) => ({ x, lo: 0, hi: 9, notes: notes.map(([string, fret, tied = false]) => ({ string, fret, sure: 0.9, tied })) });
  const model = (start: number, string: number, fret: number, dur = 0.7): GuitarNote => ({ id: 1, midi: STANDARD[string - 1] + fret, start, dur, vel: 0.6, string, fret, bend: { amount: 2, at: 0.2 } });
  it('string and fret from the picture, how it sounded from the model', () => {
    const fit = { columns: [col(0, [[1, 8]]), col(50, [[1, 8, true]]), col(100, [[2, MUTED], [3, 5]]), col(150, [[1, 10]])], times: [1, 2, 3, 4], heard: [1, 1, 1, 1], open: STANDARD };
    // the first note was heard too, a little later, for as long as the tie holds it, with a bend
    const sound = [[{ onset: 1.03, how: { db: -4, offset: 1.73, env: [0, -2] }, bend: { amount: 2, at: 0.2 }, matched: true as const }], [null], [null, null], [null]];
    const r = notesFromTab({ ...fit, sound }, [[0, 10]], [model(1.03, 3, 12), model(6, 1, 3), model(11, 1, 3), model(14, 1, 5)], 20);
    expect(r.matched).toBe(1);
    expect(r.notes.map((n) => [n.string, n.fret, Math.round(n.start * 100) / 100])).toEqual([[2, 8, 1.03], [4, 5, 3], [2, 10, 4], [1, 5, 14]]);
    // held over by the tie, with its bend; the muted string is left out, and what the model heard while the tab showed nothing (or had only just gone)
    expect(r.notes[0].dur).toBeGreaterThan(1.9);
    expect(r.notes[0].bend?.amount).toBe(2);
    expect(r.fromTab).toBe(3);
  });
  it('leaves out what is hard to read and never heard, not what is only one of the two', () => {
    const unsure = (x: number) => ({ x, lo: 0, hi: 9, notes: [{ string: 2, fret: 4, sure: 0.6, tied: false }] });
    const r = notesFromTab({ columns: [unsure(0), unsure(50), col(100, [[2, 7]])], times: [1, 2, 3], heard: [0, 0.6, 0], open: STANDARD }, [[0, 5]], [], 9);
    expect(r.notes.map((n) => n.start)).toEqual([2, 3]);
  });
  it('one string plays one note at a time', () => {
    const r = notesFromTab({ columns: [col(0, [[0, 3]]), col(50, [[0, 5]])], times: [1, 1.2], heard: [1, 1], open: STANDARD }, [[0, 5]], [model(1, 1, 3, 2)], 5);
    expect(r.notes[0].start + r.notes[0].dur).toBeLessThanOrEqual(1.2001);
  });
});

describe('numbers from the network’s answers', () => {
  it('one number per peak, the surest first', () => {
    const cols = 20;
    const P = new Float32Array(CLASSES * cols);
    for (let j = 0; j < cols; j++) P[j] = 1;
    const say = (j: number, cls: number, p: number) => {
      P[j] = 1 - p;
      P[(cls + 1) * cols + j] = p;
    };
    say(5, 12, 0.9);
    say(6, 12, 0.6);
    say(14, 0, 0.8);
    say(18, 3, 0.2);
    // an 8 or a 6
    P[9] = 0.05;
    P[(8 + 1) * cols + 9] = 0.55;
    P[(6 + 1) * cols + 9] = 0.4;
    expect(peaks(P, cols).find((x) => x.cls === 8)?.or?.[0]).toBe(6);
    expect(peaks(P, cols).map((x) => [Math.round(x.col), x.cls])).toEqual([[5, 12], [9, 8], [14, 0]]);
  });
});

describe('pitch starts for lining up', () => {
  it('from a model without a pitch output: the string that starts, at its fret', () => {
    const tab = new Float32Array(4 * 6 * 25);
    const onset = new Float32Array(4 * 6);
    for (let t = 0; t < 4; t++) for (let c = 0; c < 6; c++) tab[(t * 6 + c) * 25] = 1;
    // the A string (column 1: low E is column 0) starts on fret 3 in frame 1
    onset[1 * 6 + 1] = 0.9;
    tab[(1 * 6 + 1) * 25] = 0;
    tab[(1 * 6 + 1) * 25 + 4] = 1;
    const e = pitchStarts({ tab, onset, frames: 4, classes: 25 }, 1, 2);
    expect(e.low).toBe(38);
    expect(e.data[1 * e.bins + (48 - 40)]).toBeCloseTo(0.9);
    expect([...e.data].filter((v) => v > 0)).toHaveLength(1);
  });
});
