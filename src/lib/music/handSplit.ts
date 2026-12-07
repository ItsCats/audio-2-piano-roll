/**
 * Left/right hand split for a piano part whose file doesn't say (a one-track MIDI file): the
 * cheapest path through the onsets, each onset (notes struck together) split once between the
 * hands, lower notes left.
 *
 * Per onset it costs to stretch a hand past a ninth (with the notes it still holds), to give a hand
 * more than five notes, to split a close chord between the hands, and to play far from a hand's home
 * register. Between onsets it costs to move a hand: a hand that jumps away from where it just was,
 * the sooner after its last notes the more. Hands are kept apart: a left-hand note at or above a
 * right-hand note still sounding costs too.
 *
 * Measured against how people wrote their arrangements (PDMX two-staff piano arrangements of popular
 * songs, both staves sent through one MIDI track, played in with uneven timing): notes on the staff the
 * arranger wrote them on, 90.6 % → 93.4 % with music/hands.ts assignHands → this on the tuning half
 * (300 pieces), 91.4 % → 93.9 % on the other half (304 pieces, not used to choose anything).
 */
import type { Note } from './types';
import { clusterOnsets } from './hands';

export const HAND_WEIGHTS = {
  /** per semitone a hand's notes (struck and held) spread past MAX_SPAN, plus `spanBase` once */
  span: 3,
  spanBase: 8,
  /** per note past five in one hand */
  count: 8,
  /** per semitone of the widest gap short of `gapFree` when a chord is split between the hands */
  gap: 0.5,
  gapFree: 8,
  /** per semitone a left-hand note is above `lHigh` / a right-hand note below `rLow` */
  register: 0.4,
  lHigh: 64,
  rLow: 55,
  /** per semitone a hand moves past `moveFree`, scaled by exp(-gap / moveTau) */
  move: 0.35,
  moveFree: 4,
  moveTau: 1.2,
  /** per semitone a left note reaches above a right-hand note still sounding (or the reverse) */
  cross: 2,
  /** a hand striking a key it still holds */
  sameKey: 6,
  /** per semitone of the widest gap inside one hand's struck notes past `spreadFree` */
  spread: 0.3,
  spreadFree: 9,
};
const MAX_SPAN = 14;
const BEAM = 48;

interface Held {
  midi: number;
  end: number;
}

interface State {
  cost: number;
  /** index of the path this one extends in the step before, and how many of the onset's notes go left */
  back: number;
  k: number;
  /** center of each hand's last notes and when it played them */
  lPos: number;
  lAt: number;
  rPos: number;
  rAt: number;
  lHeld: Held[];
  rHeld: Held[];
}

export function splitHands(notes: Note[]): Note[] {
  if (!notes.length) return notes;
  const W = HAND_WEIGHTS;
  const out = notes.map((n) => ({ ...n }));
  const clusters = clusterOnsets(out).map((c) => c.sort((a, b) => a.midi - b.midi));
  const center = (xs: Note[]) => (xs[0].midi + xs[xs.length - 1].midi) / 2;
  const widest = (xs: Note[]) => {
    let g = 0;
    for (let i = 1; i < xs.length; i++) g = Math.max(g, xs[i].midi - xs[i - 1].midi);
    return g;
  };
  /** a hand's struck notes with the ones it still holds: past a ninth costs */
  const reach = (struck: Note[], held: Held[]) => {
    if (!struck.length) return 0;
    let lo = struck[0].midi;
    let hi = struck[struck.length - 1].midi;
    for (const h of held) {
      lo = Math.min(lo, h.midi);
      hi = Math.max(hi, h.midi);
    }
    const over = hi - lo - MAX_SPAN;
    return over > 0 ? W.spanBase + W.span * over : 0;
  };

  // beam search: the BEAM cheapest partial paths, each with its own hand positions and held notes
  let beam: State[] = [{ cost: 0, back: -1, k: 0, lPos: 48, lAt: -Infinity, rPos: 72, rAt: -Infinity, lHeld: [], rHeld: [] }];
  const steps: State[][] = [];
  for (const c of clusters) {
    const t = c[0].start;
    const n = c.length;
    const next: State[] = [];
    for (let k = 0; k <= n; k++) {
      const L = c.slice(0, k);
      const R = c.slice(k);
      // what this split costs by itself
      let e = 0;
      if (k > 0 && k < n) e += W.gap * Math.max(0, W.gapFree - (c[k].midi - c[k - 1].midi));
      e += W.count * (Math.max(0, L.length - 5) + Math.max(0, R.length - 5));
      if (L.length) e += W.register * Math.max(0, L[L.length - 1].midi - W.lHigh);
      if (R.length) e += W.register * Math.max(0, W.rLow - R[0].midi);
      e += W.spread * (Math.max(0, widest(L) - W.spreadFree) + Math.max(0, widest(R) - W.spreadFree));
      for (let j = 0; j < beam.length; j++) {
        const p = beam[j];
        const lHeld = p.lHeld.filter((h) => h.end > t + 0.05);
        const rHeld = p.rHeld.filter((h) => h.end > t + 0.05);
        let x = reach(L, lHeld) + reach(R, rHeld);
        for (const m of L) if (lHeld.some((h) => h.midi === m.midi)) x += W.sameKey;
        for (const m of R) if (rHeld.some((h) => h.midi === m.midi)) x += W.sameKey;
        if (L.length) {
          const top = L[L.length - 1].midi;
          for (const h of rHeld) if (top >= h.midi) x += W.cross * (top - h.midi + 1);
          x += W.move * Math.max(0, Math.abs(center(L) - p.lPos) - W.moveFree) * Math.exp(-(t - p.lAt) / W.moveTau);
        }
        if (R.length) {
          const bot = R[0].midi;
          for (const h of lHeld) if (bot <= h.midi) x += W.cross * (h.midi - bot + 1);
          x += W.move * Math.max(0, Math.abs(center(R) - p.rPos) - W.moveFree) * Math.exp(-(t - p.rAt) / W.moveTau);
        }
        next.push({
          cost: p.cost + e + x,
          back: j,
          k,
          lPos: L.length ? center(L) : p.lPos,
          lAt: L.length ? t : p.lAt,
          rPos: R.length ? center(R) : p.rPos,
          rAt: R.length ? t : p.rAt,
          lHeld: L.length ? [...lHeld, ...L.map((m) => ({ midi: m.midi, end: m.start + m.dur }))] : lHeld,
          rHeld: R.length ? [...rHeld, ...R.map((m) => ({ midi: m.midi, end: m.start + m.dur }))] : rHeld,
        });
      }
    }
    next.sort((a, b) => a.cost - b.cost);
    beam = next.slice(0, BEAM);
    steps.push(beam);
  }
  // trace back
  let j = 0;
  for (let i = clusters.length - 1; i >= 0; i--) {
    const st = steps[i][j];
    clusters[i].forEach((m, q) => (m.hand = q < st.k ? 'L' : 'R'));
    j = st.back;
  }
  return out;
}
