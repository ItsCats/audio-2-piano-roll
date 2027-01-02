/**
 * Rhythm quantization for notation: each quarter note picks the simplest grid (quarters, 8ths,
 * 16ths, or — Medium and Hard, only when clearly better — triplet 8ths) that fits the onsets in it,
 * from both hands together so the two staves line up.
 */
import { isClearTriplet } from '../music/quantize';
import { DIV, type QNote, type SheetLevelRules, type Staff } from './types';

/** A note on the continuous position axis (divisions, not yet rounded). */
export interface RawNote {
  midi: number;
  on: number;
  off: number;
  staff: Staff;
  /** Song note ids (threaded through to the written chords). */
  ids?: number[];
  /** A sheet edit's written position (Note.pin): used as it is, never snapped. */
  pin?: { on: number; off: number };
}

/** Finest straight grid (or 3 = triplet 8ths) a position needs within its quarter; 0 = none fits. */
export function gridNeeded(pos: number): number {
  const r = ((pos % DIV) + DIV) % DIV;
  return r === 0 ? 1 : r % 6 === 0 ? 2 : r % 3 === 0 ? 4 : r % 4 === 0 ? 3 : 0;
}

const PENALTY: Record<number, number> = { 1: 0, 2: 0.6, 4: 1.6, 3: 3 };
const ERR_SCALE = 0.07; // quarters

export interface Quantized {
  notes: QNote[];
  /** Grid (subdivisions per quarter) chosen for each quarter that has onsets. */
  gridOf: Map<number, number>;
  tripletQuarters: Set<number>;
}

const snapErr = (x: number, g: number) => Math.abs(x - Math.round(x * g) / g);

/** Onsets closer than this (quarters) are one onset: a chord's notes, struck a hair apart. */
const SAME_ONSET_Q = 0.04;

/** One position per struck chord (the mean of notes struck together), in order. */
export function chordOnsets(xs: number[]): number[] {
  const s = [...xs].sort((a, b) => a - b);
  const out: number[] = [];
  let group: number[] = [];
  for (const x of s) {
    if (group.length && x - group[0] > SAME_ONSET_Q) {
      out.push(group.reduce((a, b) => a + b, 0) / group.length);
      group = [];
    }
    group.push(x);
  }
  if (group.length) out.push(group.reduce((a, b) => a + b, 0) / group.length);
  return out;
}

/**
 * Picks the grid of one quarter from the onsets in [k − 1/8, k + 7/8) (x = offset from k, quarters).
 * A chord counts once: its notes' timing wobble alone should not ask for a finer grid.
 */
export function chooseGrid(notesXs: number[], grids: number[]): number {
  const xs = chordOnsets(notesXs);
  let best = grids[0];
  let bestCost = Infinity;
  for (const g of grids) {
    if (g === 3) continue;
    let cost = PENALTY[g] ?? 0;
    for (const x of xs) cost += (snapErr(x, g) / ERR_SCALE) ** 2;
    if (cost < bestCost - 1e-9) {
      bestCost = cost;
      best = g;
    }
  }
  // triplets only when clearly better (the same rule the Medium arrangement uses)
  if (grids.includes(3) && isClearTriplet(xs)) return 3;
  return best;
}

/** Triplet feel: at least this many clearly triplet quarters, and this share of the quarters with off-beat notes. */
const TRIPLET_FEEL_MIN = 8;
const TRIPLET_FEEL_SHARE = 0.5;
/** In a triplet-feel song, off-beat notes this close (quarters) to 1/3 or 2/3 are triplet 8ths. */
const TRIPLET_FEEL_TOL = 0.1;

/**
 * A song whose off-beat notes are mostly clear triplets (12/8-like, triplets everywhere) writes them
 * as triplets throughout: a quarter that alone could pass for 8th + 16ths (a long-short ♩♪ pair, a
 * triplet played a little uneven) takes the triplet grid too, when its off-beat notes all sit near
 * 1/3 or 2/3 and fit that grid at least as well as 16ths.
 */
function tripletFeel(byQuarter: Map<number, number[]>, gridOf: Map<number, number>, tripletQuarters: Set<number>, noTriplet: (k: number) => boolean): void {
  let straight = 0;
  for (const g of gridOf.values()) if (g === 2 || g === 4) straight++;
  const trip = tripletQuarters.size;
  if (trip < TRIPLET_FEEL_MIN || trip < TRIPLET_FEEL_SHARE * (trip + straight)) return;
  for (const [k, xs] of byQuarter) {
    const g = gridOf.get(k);
    if (g === 3 || g === 1 || noTriplet(k)) continue;
    const off = chordOnsets(xs).filter((x) => Math.abs(x) > 0.06 && Math.abs(x - 1) > 0.06);
    if (!off.length || off.some((x) => Math.abs(x - 1 / 3) > TRIPLET_FEEL_TOL && Math.abs(x - 2 / 3) > TRIPLET_FEEL_TOL)) continue;
    const e3 = off.reduce((a, x) => a + snapErr(x, 3), 0);
    const e4 = off.reduce((a, x) => a + snapErr(x, 4), 0);
    if (e3 > e4) continue;
    gridOf.set(k, 3);
    tripletQuarters.add(k);
  }
}

/** A run's note is over before this long (divisions) into the next one; a rolled chord's notes are held. */
const RUN_HOLD = 2.5;
/** What a grid costs a quarter of a run besides its notes' distances (squared, in units of RUN_LOOSE quarters): plain 16ths nothing. */
export const RUN_COST: Record<4 | 6 | 8, number> = { 4: 0, 6: 3, 8: 3 };
const RUN_LOOSE = 0.05;
/** Notes farther apart than this (divisions, the middle one of the close gaps) are 16ths played ahead of the beat, not 32nds (1.5). */
const RUN_GAP: Record<6 | 8, number> = { 6: 2.3, 8: 2 };
/** Six in a quarter needs this many notes to show. */
const SIX_NOTES = 4;
/** Farthest a run's notes may be from their places, on average (shares of the grid's step): beyond, the quarter stays as it is. */
const RUN_ODD: Record<4 | 6 | 8, number> = { 4: 0.45, 6: 0.35, 8: 0.35 };

/** A quarter of a staff with a run in it: its grid, and the place (divisions) of each of its notes. */
interface Runs {
  grid: Map<number, 4 | 6 | 8>;
  place: Map<RawNote, number>;
}

/** Places for strikes (x: quarters into the beat, in order), each later than the one before, as near as can be. */
function inOrder(xs: number[], g: number): { at: number[]; err: number } | null {
  const n = xs.length;
  if (n > g) return null;
  // best[s]: the least error with the strikes so far placed, the last one on step s
  let best = new Array<number>(g).fill(0);
  const from: number[][] = [];
  xs.forEach((x, i) => {
    const next = new Array<number>(g).fill(Infinity);
    const f = new Array<number>(g).fill(-1);
    let m = i ? Infinity : 0;
    let mk = -1;
    for (let s = 0; s < g; s++) {
      if (i && s && best[s - 1] < m) [m, mk] = [best[s - 1], s - 1];
      if (s >= i) [next[s], f[s]] = [m + (x - s / g) ** 2, mk];
    }
    best = next;
    from.push(f);
  });
  let s = best.indexOf(Math.min(...best));
  if (!(best[s] < Infinity)) return null;
  const err = best[s];
  const at = new Array<number>(n);
  for (let i = n - 1; i >= 0; i--) {
    at[i] = s;
    s = from[i][s];
  }
  return { at, err };
}

/**
 * Quarters where a hand plays notes one after the other that 16ths would put on the same spot. Each gets a place of its own,
 * in order: as 16ths when it can be that (uneven playing), else as 32nds or as six in a quarter. Keys: staff · 1e6 + quarter.
 */
function runs(raw: RawNote[], noSix: (k: number) => boolean): Runs {
  const out: Runs = { grid: new Map(), place: new Map() };
  const pinned = new Set(raw.flatMap((r) => (r.pin ? [Math.floor(r.pin.on / DIV), Math.floor(r.pin.off / DIV)] : [])));
  const sixFits = (k: number, staff: Staff) =>
    !noSix(k) && !pinned.has(k) && raw.every((r) => r.staff === staff || Math.floor(r.on / DIV + 1 / 16) !== k || snapErr(r.on / DIV - k, 6) < 0.05);
  for (const staff of [1, 2] as const) {
    // the staff's strikes: a chord once, over when its first note is
    const on: { q: number; off: number; notes: RawNote[] }[] = [];
    for (const r of raw.filter((n) => n.staff === staff && !n.pin).sort((a, b) => a.on - b.on)) {
      const last = on[on.length - 1];
      if (last && r.on / DIV - last.q <= SAME_ONSET_Q) {
        last.off = Math.min(last.off, r.off);
        last.notes.push(r);
      } else on.push({ q: r.on / DIV, off: r.off, notes: [r] });
    }
    const byK = new Map<number, { x: number; gap: number; crowded: boolean; notes: RawNote[] }[]>();
    on.forEach((o, i) => {
      const k = Math.floor(o.q + 1 / 16);
      const next = on[i + 1];
      let a = byK.get(k);
      if (!a) byK.set(k, (a = []));
      a.push({ x: o.q - k, gap: next ? (next.q - o.q) * DIV : Infinity, crowded: !!next && Math.round(next.q * 4) === Math.round(o.q * 4) && o.off - next.q * DIV < RUN_HOLD, notes: o.notes });
    });
    for (const [k, xs] of byK) {
      const close = xs.filter((o) => o.crowded).map((o) => o.gap).sort((a, b) => a - b);
      if (k < 0 || !close.length) continue;
      const gap = close[close.length >> 1];
      let best: { g: 4 | 6 | 8; at: number[]; cost: number } | null = null;
      for (const g of [4, 8, 6] as const) {
        if (g !== 4 && gap > RUN_GAP[g]) continue;
        if (g === 6 && (xs.length < SIX_NOTES || !sixFits(k, staff))) continue;
        const r = inOrder(xs.map((o) => o.x), g);
        if (!r || Math.sqrt(r.err / xs.length) * g > RUN_ODD[g]) continue;
        const cost = RUN_COST[g] + r.err / RUN_LOOSE ** 2;
        if (!best || cost < best.cost) best = { g, at: r.at, cost };
      }
      if (!best) continue;
      out.grid.set(staff * 1e6 + k, best.g);
      for (const [i, o] of xs.entries()) for (const r of o.notes) out.place.set(r, (k + best.at[i] / best.g) * DIV);
    }
  }
  return out;
}

/**
 * `noTriplet(k)`: quarter k may not be written as a triplet (a compound-meter bar, or a quarter that
 * a bar line cuts in two).
 */
export function quantize(raw: RawNote[], rules: SheetLevelRules, noTriplet: (k: number) => boolean = () => false): Quantized {
  const byQuarter = new Map<number, number[]>();
  for (const r of raw) {
    const q = r.on / DIV;
    const k = Math.floor(q + 1 / 8);
    let a = byQuarter.get(k);
    if (!a) byQuarter.set(k, (a = []));
    a.push(q - k);
  }
  const gridOf = new Map<number, number>();
  const tripletQuarters = new Set<number>();
  const straight = rules.grids.filter((g) => g !== 3);
  for (const [k, xs] of byQuarter) {
    const g = chooseGrid(xs, noTriplet(k) ? straight : rules.grids);
    gridOf.set(k, g);
    if (g === 3) tripletQuarters.add(k);
  }
  if (rules.grids.includes(3)) tripletFeel(byQuarter, gridOf, tripletQuarters, noTriplet);
  const run: Runs = rules.fine ? runs(raw, (k) => noTriplet(k)) : { grid: new Map(), place: new Map() };
  for (const [key, g] of run.grid) {
    // a triplet quarter keeps its triplets for the other hand; this hand's run is written in them only as six
    if (tripletQuarters.has(key % 1e6) && g !== 6) {
      run.grid.delete(key);
      for (const [r, p] of run.place) if (r.staff === Math.floor(key / 1e6) && Math.floor(p / DIV) === key % 1e6) run.place.delete(r);
    } else if (g === 6) tripletQuarters.add(key % 1e6);
  }
  const fine = (pos: number, staff: Staff) => (run.grid.size ? run.grid.get(staff * 1e6 + Math.floor(pos / DIV)) : undefined);
  // quarters without onsets: ends snap to 8ths (quarters on Easy... 8ths too, the minimum there)
  const emptyGrid = 2;
  const snap = (pos: number, staff: Staff) => {
    const q = pos / DIV;
    const f = fine(pos + DIV / 16, staff);
    if (f) return (Math.round(q * f) / f) * DIV;
    const k = Math.floor(q + 1 / 8);
    const g = gridOf.get(k) ?? emptyGrid;
    return Math.round((Math.round(q * g) / g) * DIV);
  };
  // a note struck again quickly (same staff and pitch, at least half the shortest note later) that
  // lands on the same grid point: its quarter takes the finest straight grid so both strikes fit
  const finest = Math.max(...rules.grids.filter((g) => g !== 3));
  const firstAt = new Map<number, number>();
  for (const r of [...raw].sort((a, b) => a.on - b.on)) {
    const on = run.place.get(r) ?? snap(r.on, r.staff);
    const id = (r.staff * 128 + r.midi) * 1e7 + on;
    const prev = firstAt.get(id);
    if (prev === undefined) firstAt.set(id, r.on);
    else if (r.on - prev >= rules.minDur / 2) {
      const k = Math.floor(on / DIV + 1 / 8);
      if (!tripletQuarters.has(k) && (gridOf.get(k) ?? emptyGrid) < finest) gridOf.set(k, finest);
    }
  }
  // a pinned note's quarters take a grid at least as fine as its positions (pins win)
  for (const r of raw) {
    if (!r.pin) continue;
    for (const p of [r.pin.on, r.pin.off]) {
      const g = gridNeeded(p);
      if (g <= 1) continue;
      const k = Math.floor(p / DIV);
      const cur = gridOf.get(k) ?? emptyGrid;
      if (g === 3) {
        gridOf.set(k, 3);
        tripletQuarters.add(k);
      } else if (cur === 3) {
        gridOf.set(k, g);
        tripletQuarters.delete(k);
      } else if (cur % g !== 0) gridOf.set(k, Math.max(cur, g) % Math.min(cur, g) === 0 ? Math.max(cur, g) : 4);
    }
  }
  const stepAt = (on: number, staff: Staff) => (fine(on, staff) ? DIV / fine(on, staff)! : Math.max(rules.minDur, Math.min(rules.maxStep ?? Infinity, DIV / (gridOf.get(Math.floor(on / DIV)) ?? emptyGrid))));
  const rawOn = new Map<QNote, number>();
  let notes: QNote[] = raw.map((r) => {
    if (r.pin) {
      const n: QNote = { midi: r.midi, on: r.pin.on, off: r.pin.off, staff: r.staff, src: [...(r.ids ?? [])], pinned: true };
      rawOn.set(n, r.pin.on);
      return n;
    }
    const on = Math.max(0, run.place.get(r) ?? snap(r.on, r.staff));
    const off = Math.max(on + stepAt(on, r.staff), snap(r.off, r.staff));
    const n: QNote = { midi: r.midi, on, off, staff: r.staff, src: [...(r.ids ?? [])] };
    rawOn.set(n, r.on);
    return n;
  });
  // inside a triplet quarter, an end stays on a triplet point only if the staff plays again later
  // in that quarter; otherwise it moves to the quarter's edge (no "triplet quarter + triplet rest")
  if (tripletQuarters.size) {
    const onsets = new Set(notes.map((n) => n.staff * 1e7 + n.on));
    for (const n of notes) {
      const k = Math.floor(n.off / DIV);
      if (n.pinned || n.off % DIV === 0 || !tripletQuarters.has(k)) continue;
      let later = false;
      for (let p = n.off; p < (k + 1) * DIV && !later; p += fine(n.off, n.staff) === 6 ? 2 : 4) later = onsets.has(n.staff * 1e7 + p);
      if (later) continue;
      const lo = k * DIV;
      n.off = n.off - lo <= 4 && lo > n.on ? lo : (k + 1) * DIV;
    }
  }
  // same staff + pitch + onset: a re-struck note (played at least half a grid step later) moves to
  // the next grid point when that is within a step of where it was played; otherwise it is a
  // duplicate and the longer one is kept. Same pitch overlapping: cut the earlier note.
  notes.sort((a, b) => a.staff - b.staff || a.midi - b.midi || a.on - b.on || rawOn.get(a)! - rawOn.get(b)!);
  const out: QNote[] = [];
  for (let i = 0; i < notes.length; i++) {
    const n = notes[i];
    const prev = out[out.length - 1];
    if (prev && prev.staff === n.staff && prev.midi === n.midi) {
      // pinned notes win: an unpinned duplicate joins the pinned note; one that starts inside a
      // pinned note starts after it (or joins it when nothing is left)
      if (prev.on === n.on && (prev.pinned || n.pinned)) {
        const keep = n.pinned && !prev.pinned ? n : prev;
        const drop = keep === n ? prev : n;
        keep.src = [...(keep.src ?? []), ...(drop.src ?? [])];
        if (drop.pinned) keep.off = Math.max(keep.off, drop.off);
        out[out.length - 1] = keep;
        continue;
      }
      if (prev.pinned && !n.pinned && prev.off > n.on) {
        if (n.off <= prev.off) {
          prev.src = [...(prev.src ?? []), ...(n.src ?? [])];
          continue;
        }
        n.on = prev.off;
      }
      if (prev.on === n.on) {
        const step = stepAt(n.on, n.staff);
        const to = n.on + step;
        const next = notes[i + 1];
        const nextOn = next && next.staff === n.staff && next.midi === n.midi ? next.on : Infinity;
        const r = rawOn.get(n)!;
        if (r - rawOn.get(prev)! >= step / 2 && to - r <= step && to <= nextOn) {
          n.on = to;
          n.off = Math.max(n.off, to + step);
        } else {
          prev.off = Math.max(prev.off, n.off);
          prev.src = [...(prev.src ?? []), ...(n.src ?? [])];
          continue;
        }
      }
      if (prev.off > n.on) prev.off = n.on;
    }
    out.push(n);
  }
  notes = out.sort((a, b) => a.on - b.on || a.staff - b.staff || a.midi - b.midi);
  return { notes, gridOf, tripletQuarters };
}
