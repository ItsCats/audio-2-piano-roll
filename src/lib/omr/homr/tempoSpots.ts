// SPDX-License-Identifier: AGPL-3.0-or-later
// Part of the homr sheet-music reader (see README.md here); written for Piano2Vision, 2027. Not in homr.
/**
 * Tempo changes on a page. homr reads the notes only, so this adds what is needed to put a printed "♩ = 85" on
 * its bar: where the lines of music (systems) and their bar lines are, with the bars that were read on each, and
 * the spots above the staffs that look like "= number" as small pictures, for the OCR (../tempoSpots.ts). PDFs with
 * text don't need those pictures, only the places.
 */
import type { Img } from './cv';
import { median, type MultiStaff, type Staff } from './model';
import type { PagePlaces, SystemPlace, TempoSpot } from './protocol';
import type { El } from './xml';

/** The bars (their index on the page) each system starts with, from the written score's line breaks. */
export function systemStarts(xml: El): number[] {
  const measures = xml.find('part')?.findall('measure') ?? [];
  const starts = [0];
  measures.forEach((m, i) => {
    if (m.findall('print').some((p) => p.get('new-system') === 'yes')) starts.push(i);
  });
  return starts;
}

/** The value paper has in a part of the picture: the most common one. */
function paperOf(g: Img, x0: number, y0: number, x1: number, y1: number): number {
  const hist = new Int32Array(256);
  for (let y = y0; y < y1; y++) for (let x = x0, i = y * g.w + x0; x < x1; x++, i++) hist[g.d[i]]++;
  let paper = 0;
  for (let v = 1; v < 256; v++) if (hist[v] > hist[paper]) paper = v;
  return paper;
}

/** How much of the way from y0 down to y1 is dark at x (a tilt of a pixel or two is fine). */
function darkDown(g: Img, x: number, y0: number, y1: number, limit: number): number {
  const a = Math.max(0, Math.round(y0));
  const b = Math.min(g.h - 1, Math.round(y1));
  if (b <= a) return 0;
  let dark = 0;
  for (let y = a; y <= b; y++) {
    const i = y * g.w + x;
    if (g.d[i] < limit || (x > 0 && g.d[i - 1] < limit) || (x + 1 < g.w && g.d[i + 1] < limit)) dark++;
  }
  return dark / (b - a + 1);
}

/** The staff's lines at x. homr has no points for some stretches of a staff: then between the nearest ones. */
function linesAt(staff: Staff, x: number): number[] {
  const g = staff.grid;
  let i = g.findIndex((p) => p.x >= x);
  if (i < 0) i = g.length;
  const a = g[Math.max(0, i - 1)];
  const b = g[Math.min(g.length - 1, i)];
  const t = b.x > a.x ? Math.max(0, Math.min(1, (x - a.x) / (b.x - a.x))) : 0;
  return a.y.map((y, k) => y + t * ((b.y[k] ?? y) - y));
}

/** Whether a bar line runs through the staff at x: on a grand staff above all through the gap between the hands, where no stem goes. */
function barLineAt(g: Img, staff: Staff, x: number, limit: number): boolean {
  const ys = linesAt(staff, x);
  const u = (ys[4] - ys[0]) / 4;
  const last = ys.length - 1;
  if (ys.length !== 10) return darkDown(g, x, ys[0], ys[last], limit) >= 0.94;
  // (the staff's lines are known to about a third of a space)
  return darkDown(g, x, ys[4] + 0.3 * u, ys[5] - 0.3 * u, limit) >= 0.94 && darkDown(g, x, ys[0] + 0.3 * u, ys[4], limit) >= 0.85 && darkDown(g, x, ys[5], ys[last] - 0.3 * u, limit) >= 0.85;
}

/**
 * The bar lines of a system: dark from the top line to the bottom line of every staff (on a grand staff through the
 * gap between the hands too, where no stem goes). homr doesn't keep where they are.
 */
function barLines(g: Img, staffs: Staff[], left: number, right: number, unit: number): number[] {
  const top = Math.max(0, Math.round(Math.min(...staffs.map((s) => s.minY))));
  const bottom = Math.min(g.h, Math.round(Math.max(...staffs.map((s) => s.maxY))));
  const x0 = Math.max(0, Math.round(left));
  const x1 = Math.min(g.w, Math.round(right) + 1);
  const limit = 0.8 * paperOf(g, x0, top, x1, bottom);
  const out: number[] = [];
  let run: number[] = [];
  const close = () => {
    // (wider than a thick bar line: a black block, not one)
    if (run.length && run.length <= 1.2 * unit) {
      const x = (run[0] + run[run.length - 1]) / 2;
      // the edges of the system are not inside it; a double bar line counts once
      if (x > left + 3 * unit && x < right - 1.5 * unit && (!out.length || x - out[out.length - 1] > 1.5 * unit)) out.push(x);
    }
    run = [];
  };
  for (let x = x0; x < x1; x++) {
    if (staffs.every((s) => barLineAt(g, s, x, limit))) run.push(x);
    else close();
  }
  close();
  return out;
}

/** Where the systems are and which bars they hold; null when the score's line breaks don't match the page's systems. */
export function systemPlaces(g: Img, multi: MultiStaff[], xml: El): SystemPlace[] | null {
  const starts = systemStarts(xml);
  const total = xml.find('part')?.findall('measure').length ?? 0;
  if (starts.length !== multi.length || !total) return null;
  return multi.map((m, i) => {
    const staffs = [...m.staffs].sort((a, b) => a.minY - b.minY);
    // (a grand staff's own average counts the gap between the hands too)
    const unit = median(staffs[0].grid.map((p) => (p.y[4] - p.y[0]) / 4));
    const left = Math.min(...staffs.map((s) => s.minX));
    const right = Math.max(...staffs.map((s) => s.maxX));
    const bars = barLines(g, staffs, left, right, unit);
    return { top: staffs[0].minY, bottom: staffs[staffs.length - 1].maxY, left, right, unit, bars, first: starts[i], count: (starts[i + 1] ?? total) - starts[i] };
  });
}

interface Blob {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** dark pixels */
  n: number;
}
const wOf = (b: Blob) => b.x1 - b.x0 + 1;
const hOf = (b: Blob) => b.y1 - b.y0 + 1;

/** The connected dark shapes of a part of the page (page coordinates). */
function blobs(g: Img, x0: number, y0: number, x1: number, y1: number): Blob[] {
  const w = x1 - x0;
  const h = y1 - y0;
  if (w <= 0 || h <= 0) return [];
  // ink: clearly darker than the paper there
  const limit = 0.7 * paperOf(g, x0, y0, x1, y1);
  const seen = new Uint8Array(w * h);
  const out: Blob[] = [];
  const stack: number[] = [];
  for (let s = 0; s < seen.length; s++) {
    if (seen[s] || g.d[(y0 + ((s / w) | 0)) * g.w + x0 + (s % w)] >= limit) continue;
    const b: Blob = { x0: w, y0: h, x1: 0, y1: 0, n: 0 };
    seen[s] = 1;
    stack.push(s);
    while (stack.length) {
      const p = stack.pop()!;
      const px = p % w;
      const py = (p / w) | 0;
      b.n++;
      if (px < b.x0) b.x0 = px;
      if (px > b.x1) b.x1 = px;
      if (py < b.y0) b.y0 = py;
      if (py > b.y1) b.y1 = py;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const qx = px + dx;
          const qy = py + dy;
          if (qx < 0 || qy < 0 || qx >= w || qy >= h) continue;
          const q = qy * w + qx;
          if (seen[q] || g.d[(y0 + qy) * g.w + x0 + qx] >= limit) continue;
          seen[q] = 1;
          stack.push(q);
        }
    }
    out.push({ x0: b.x0 + x0, y0: b.y0 + y0, x1: b.x1 + x0, y1: b.y1 + y0, n: b.n });
  }
  return out;
}

/** How far above the staff a mark is looked for, and how wide a number can be, in staff spaces. */
const REACH = 16;

/**
 * The spots above the systems that look like a metronome mark: an equals sign (two short level strokes, one right
 * under the other) with a note on its left and two or three figures on its right. `reach`: how far above a staff, in
 * staff spaces.
 */
export function tempoSpots(g: Img, places: SystemPlace[], reach = REACH): TempoSpot[] {
  const all: TempoSpot[] = [];
  places.forEach((p, system) => {
    const out: TempoSpot[] = [];
    const u = p.unit;
    const above = places[system - 1];
    const y0 = Math.max(0, Math.round(Math.max(above ? above.bottom + 0.5 * u : 0, p.top - reach * u)));
    const y1 = Math.min(g.h, Math.round(p.top));
    const shapes = blobs(g, Math.max(0, Math.round(p.left - 4 * u)), y0, Math.min(g.w, Math.round(p.right + 2 * u)), y1);
    const strokes = shapes.filter((b) => wOf(b) >= 0.45 * u && wOf(b) <= 2.6 * u && hOf(b) <= 0.45 * u && wOf(b) >= 2.2 * hOf(b) && b.n >= 0.6 * wOf(b) * hOf(b)).sort((a, b) => a.y0 - b.y0);
    strokes.forEach((a, i) => {
      const b = strokes.slice(i + 1).find((s) => {
        const gap = s.y0 - a.y1 - 1;
        return Math.abs(s.x0 - a.x0) <= 0.3 * u && Math.abs(s.x1 - a.x1) <= 0.3 * u && gap >= 1 && gap <= 1.1 * u && s.y0 > a.y1;
      });
      if (!b) return;
      const eq = { x0: Math.min(a.x0, b.x0), x1: Math.max(a.x1, b.x1), y: (a.y0 + b.y1) / 2 };
      const level = shapes.filter((c) => c !== a && c !== b && c.y0 < eq.y && c.y1 > eq.y && hOf(c) <= 5 * u);
      // the figures right of it, one after the other
      const figures: Blob[] = [];
      let end = eq.x1;
      for (const c of level.filter((k) => k.x0 > eq.x1 && hOf(k) >= 0.6 * u && hOf(k) <= 3 * u && wOf(k) <= 6 * u).sort((k, l) => k.x0 - l.x0)) {
        if (c.x0 - end > (figures.length ? 0.9 : 2.5) * u) break;
        figures.push(c);
        end = c.x1;
      }
      if (!figures.length || end - figures[0].x0 < 0.9 * u || end - figures[0].x0 > 9 * u) return;
      // the note left of it (or its first letter, "M.M. = 60")
      const before = level.filter((k) => k.x1 < eq.x0 && hOf(k) >= 0.8 * u).sort((k, l) => l.x1 - k.x1);
      if (!before.length || eq.x0 - before[0].x1 > 3 * u) return;
      // where the text starts ("Allegro ♩ = 120": at the A)
      let x = before[0].x0;
      for (const k of before.slice(1)) {
        if (x - k.x1 > 2.5 * u || eq.x0 - k.x0 > 40 * u) break;
        x = Math.min(x, k.x0);
      }
      const pad = Math.round(0.5 * u);
      // (not the tip of the equals sign: it reads as a 1)
      const cx0 = Math.max(0, eq.x1 + 2, figures[0].x0 - pad);
      const cx1 = Math.min(g.w, end + 1 + pad);
      const cy0 = Math.max(0, Math.min(...figures.map((k) => k.y0)) - pad);
      const cy1 = Math.min(g.h, Math.max(...figures.map((k) => k.y1)) + 1 + pad);
      const w = cx1 - cx0;
      const h = cy1 - cy0;
      const d = new Uint8Array(w * h);
      for (let y = 0; y < h; y++) d.set(g.d.subarray((cy0 + y) * g.w + cx0, (cy0 + y) * g.w + cx1), y * w);
      out.push({ x, y: eq.y, w, h, d });
    });
    all.push(...out.sort((a, b) => a.x - b.x));
  });
  return all;
}

/** Places and spots from the picture homr worked on (`scale`: its size against the page's, `dx`, `dy`: the crop) in the page's pixels. */
export function onPage(places: SystemPlace[], page: { w: number; h: number }, scale: number, dx: number, dy: number): PagePlaces {
  const X = (x: number) => Math.round(x / scale + dx);
  const Y = (y: number) => Math.round(y / scale + dy);
  return {
    w: page.w,
    h: page.h,
    systems: places.map((p) => ({ ...p, top: Y(p.top), bottom: Y(p.bottom), left: X(p.left), right: X(p.right), unit: p.unit / scale, bars: p.bars.map(X) })),
  };
}
