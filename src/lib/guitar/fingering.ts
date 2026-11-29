/**
 * Pitch → (string, fret) for notes that have no string yet (the song's piano notes shown as guitar).
 * A Viterbi search over onset clusters: each cluster (notes starting within 35 ms) gets candidate
 * assignments on distinct strings, scored by the hand's stretch and position, and the path through the
 * clusters minimises hand movement, cut-off ringing strings and string jumps. Ported from the research
 * script measured on GuitarSet's train split with the true pitches (about 70 % exact string and fret,
 * against 46 % for "lowest fret"); the weights are the best of that grid without the string prior.
 *
 * Notes marked `fixed` (moved by the user) keep their string and fret and constrain the rest.
 */
import type { GuitarNote } from './types';
import { STANDARD_TUNING } from './tuning';

export interface FingeringWeights {
  span: number;
  spanHard: number;
  pos: number;
  move: number;
  openBonus: number;
  ring: number;
  strJump: number;
  /** candidate assignments kept per cluster */
  K: number;
  /** onsets closer than this (s) are one chord */
  cluster: number;
  /** highest fret to use */
  maxFret: number;
}

export type FingeringStyle = 'follow' | 'position' | 'beginner';

const BASE: FingeringWeights = { span: 0.6, spanHard: 3.0, pos: 0.03, move: 0.8, openBonus: 0, ring: 2.5, strJump: 0.05, K: 40, cluster: 0.035, maxFret: 19 };

/** "Follow the recording" (default), "Stay in one position", "Beginner (open position)". */
export const FINGERING_PRESETS: Record<FingeringStyle, FingeringWeights> = {
  follow: BASE,
  position: { ...BASE, move: 2.0 },
  beginner: { ...BASE, pos: 0.4, openBonus: 0.4, move: 1.2 },
};

interface Pos {
  /** string index 0 = lowest string … n-1 = highest (the research script's order) */
  s: number;
  f: number;
}

type Assign = Pos[];

/**
 * Assigns string and fret to every note. `notes` need only midi / start / dur (and optionally a fixed
 * string and fret). Returns, in the same order, the string (1 = highest) and fret, or null for a note
 * the guitar cannot play. `tuning`: string 1 first.
 */
export function assignFingering(
  notes: readonly { midi: number; start: number; dur: number; string?: number; fret?: number; fixed?: boolean }[],
  tuning: readonly number[] = STANDARD_TUNING,
  capo = 0,
  w: FingeringWeights = BASE,
): ({ string: number; fret: number } | null)[] {
  const nStr = tuning.length;
  // low to high, as in the research script
  const open = [...tuning].reverse().map((p) => p + capo);
  const fixedPos = (i: number): Pos | null => {
    const n = notes[i];
    if (!n.fixed || !n.string || n.fret === undefined) return null;
    const s = nStr - n.string;
    return s >= 0 && s < nStr && open[s] + n.fret === n.midi ? { s, f: n.fret } : null;
  };
  const cands = (i: number): Pos[] => {
    const fx = fixedPos(i);
    if (fx) return [fx];
    const p = notes[i].midi;
    const out: Pos[] = [];
    for (let s = 0; s < nStr; s++) {
      const f = p - open[s];
      if (f >= 0 && f <= w.maxFret) out.push({ s, f });
    }
    // a note above maxFret: allow up to 24 rather than dropping it
    if (!out.length) for (let s = 0; s < nStr; s++) if (p - open[s] >= 0 && p - open[s] <= 24) out.push({ s, f: p - open[s] });
    return out;
  };
  const chordCost = (a: Assign): number => {
    const fr = a.filter((x) => x.f > 0).map((x) => x.f);
    let c = 0;
    if (fr.length) {
      const span = Math.max(...fr) - Math.min(...fr);
      c += w.span * span + (span > 3 ? w.spanHard * (span - 3) ** 2 : 0);
      c += w.pos * (fr.reduce((x, y) => x + y, 0) / fr.length);
    }
    c -= w.openBonus * a.filter((x) => x.f === 0).length;
    return c;
  };
  const hand = (a: Assign, prev: number): number => {
    const fr = a.filter((x) => x.f > 0).map((x) => x.f);
    return fr.length ? Math.min(...fr) : prev;
  };

  const idx = notes.map((_, i) => i).sort((a, b) => notes[a].start - notes[b].start);
  const clusters: number[][] = [];
  let cur: number[] = [];
  for (const i of idx) {
    if (cur.length && notes[i].start - notes[cur[0]].start > w.cluster) {
      clusters.push(cur);
      cur = [];
    }
    cur.push(i);
  }
  if (cur.length) clusters.push(cur);

  const states: { cl: number[]; opts: { a: Assign; cost: number }[] }[] = [];
  for (const raw of clusters) {
    // playable notes, at most one per string (the highest-pitched six if there are more)
    let cl = raw.filter((i) => cands(i).length);
    if (cl.length > nStr) cl = [...cl].sort((a, b) => notes[b].midi - notes[a].midi).slice(0, nStr);
    const opts: { a: Assign; cost: number }[] = [];
    const lists = cl.map(cands);
    const combo: Pos[] = [];
    const used = new Set<number>();
    const rec = (k: number) => {
      if (opts.length > 20000) return;
      if (k === lists.length) {
        const a = [...combo];
        opts.push({ a, cost: chordCost(a) });
        return;
      }
      for (const c of lists[k]) {
        if (used.has(c.s)) continue;
        used.add(c.s);
        combo.push(c);
        rec(k + 1);
        combo.pop();
        used.delete(c.s);
      }
    };
    rec(0);
    if (!opts.length && cl.length) {
      // more notes than distinct strings allow: lowest fret each (some will share a string)
      const a = cl.map((i) => cands(i).reduce((b, c) => (c.f < b.f ? c : b)));
      opts.push({ a, cost: 10 });
    }
    opts.sort((x, y) => x.cost - y.cost);
    states.push({ cl, opts: opts.length ? opts.slice(0, w.K) : [{ a: [], cost: 0 }] });
  }

  const res: ({ string: number; fret: number } | null)[] = notes.map(() => null);
  if (!states.length) return res;
  let prevCost = states[0].opts.map((o) => o.cost);
  let prevHand = states[0].opts.map((o) => hand(o.a, 0));
  const back: Int32Array[] = [];
  const meanS = (a: Assign) => a.reduce((x, y) => x + y.s, 0) / a.length;
  for (let k = 1; k < states.length; k++) {
    const { cl, opts } = states[k];
    const { cl: pcl, opts: popts } = states[k - 1];
    const tOn = cl.length ? notes[cl[0]].start : 0;
    const nc = new Float64Array(opts.length);
    const bp = new Int32Array(opts.length);
    const nh: number[] = [];
    for (let j = 0; j < opts.length; j++) {
      const a = opts[j].a;
      const strs = new Set(a.map((x) => x.s));
      let best = Infinity;
      let bi = 0;
      for (let i = 0; i < popts.length; i++) {
        const pa = popts[i].a;
        const h0 = prevHand[i];
        const h1 = hand(a, h0);
        let c = prevCost[i] + w.move * Math.abs(h1 - h0);
        // ringing earlier notes on a string we now use again are cut off
        for (let q = 0; q < pa.length; q++) {
          const pi = pcl[q];
          if (notes[pi].start + notes[pi].dur > tOn + 0.05 && strs.has(pa[q].s)) c += w.ring / Math.max(1, a.length);
        }
        if (pa.length && a.length) c += w.strJump * Math.abs(meanS(a) - meanS(pa));
        if (c < best) {
          best = c;
          bi = i;
        }
      }
      nc[j] = best + opts[j].cost;
      bp[j] = bi;
      nh.push(hand(a, prevHand[bi]));
    }
    back.push(bp);
    prevCost = Array.from(nc);
    prevHand = nh;
  }
  let j = 0;
  for (let i = 1; i < prevCost.length; i++) if (prevCost[i] < prevCost[j]) j = i;
  for (let k = states.length - 1; k >= 0; k--) {
    const { cl, opts } = states[k];
    opts[j].a.forEach((p, q) => (res[cl[q]] = { string: nStr - p.s, fret: p.f }));
    if (k > 0) j = back[k - 1][j];
  }
  return res;
}

/**
 * Fretting fingers for notes that already have string and fret: within each onset cluster the hand
 * sits at the lowest fretted fret (index finger there), one finger per fret, capped at the little finger.
 * Open strings have no finger. A rough guide for the hand coach, not a teacher's fingering.
 */
export function assignFingers(notes: GuitarNote[], cluster = 0.035): GuitarNote[] {
  const out = notes.map((n) => ({ ...n }));
  const order = out.map((_, i) => i).sort((a, b) => out[a].start - out[b].start);
  let hand = 1;
  for (let k = 0; k < order.length; ) {
    let e = k + 1;
    while (e < order.length && out[order[e]].start - out[order[k]].start <= cluster) e++;
    const group = order.slice(k, e).map((i) => out[i]);
    const fretted = group.filter((n) => n.fret > 0).map((n) => n.fret);
    if (fretted.length) {
      const lo = Math.min(...fretted);
      const hi = Math.max(...fretted);
      // stay in the current position if the shape fits in it, else move the index finger to the lowest fret
      if (!(lo >= hand && hi <= hand + 3)) hand = lo;
    }
    for (const n of group) {
      if (n.fret > 0) n.finger = Math.max(1, Math.min(4, n.fret - hand + 1)) as 1 | 2 | 3 | 4;
      else delete n.finger;
    }
    k = e;
  }
  return out;
}
