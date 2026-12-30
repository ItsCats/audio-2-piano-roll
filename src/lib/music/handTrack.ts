/**
 * Which hand plays each note of a piano recording: both hands are followed through the piece.
 *
 * assignHands (hands.ts) cuts each moment at the widest pitch gap, so an accompaniment that jumps between a low bass
 * note and a chord in the middle of the keyboard (a nocturne, a waltz, a rag) lost its chords to the right hand. Here a
 * beam search goes through the onsets in time order. At each one the lowest k notes go to the left hand and the rest to
 * the right, and an assignment pays for what is hard to play: wide chords, notes struck while the same hand still holds
 * a key out of reach, jumps with little time, crossing the other hand, and leaving the part of the keyboard the hand has
 * been playing in. Weights: random search on public-domain scores (staves as the answer), see docs/TRANSCRIPTION.md.
 */
import type { Note } from './types';
import { clusterOnsets } from './hands';
import { asPlayed } from './noteLength';

export interface HandWeights {
  span: number;
  wide: number;
  held: number;
  move: number;
  moveT: number;
  cross: number;
  home: number;
  homeRate: number;
  prior: number;
  priorL: number;
  priorR: number;
  fingers: number;
  empty: number;
  /** splitting notes that lie close together between the hands */
  cut: number;
  cutGap: number;
  /** striking while the same hand holds other keys */
  busy: number;
}

export const HAND_WEIGHTS: HandWeights = {
  span: 2.6, wide: 0.15, held: 0.5, move: 0.04, moveT: 0.57, cross: 0.21, home: 0.044, homeRate: 0.145,
  prior: 0.035, priorL: 62, priorR: 62, fingers: 2, empty: 0.065, cut: 0.03, cutGap: 4, busy: 0.4,
};

/** semitones a hand reaches in a chord */
const REACH = 12;
const BEAM = 14;

interface Hand {
  /** middle of the last notes struck, and when */
  pos: number;
  t: number;
  /** slow average of what the hand plays */
  home: number;
  /** keys still held: [pitch, end] pairs */
  held: number[];
}
interface State {
  cost: number;
  l: Hand;
  r: Hand;
  prev: State | null;
  k: number;
}

export function trackHands(notes: Note[], w: HandWeights = HAND_WEIGHTS): Note[] {
  if (!notes.length) return notes;
  const out = notes.map((n) => ({ ...n }));
  const clusters = clusterOnsets(out);
  for (const c of clusters) c.sort((a, b) => a.midi - b.midi);
  const start = clusters[0][0].start;
  let beam: State[] = [{ cost: 0, l: { pos: 48, t: start - 2, home: 48, held: [] }, r: { pos: 72, t: start - 2, home: 72, held: [] }, prev: null, k: 0 }];
  for (const c of clusters) {
    const t = c[0].start;
    const next: State[] = [];
    for (const s of beam) {
      const l = alive(s.l, t);
      const r = alive(s.r, t);
      for (let k = 0; k <= c.length; k++) {
        let cost = s.cost;
        if (k && k < c.length) cost += w.cut * Math.max(0, w.cutGap - (c[k].midi - c[k - 1].midi));
        const nl = k ? play(l, c, 0, k, t, w) : null;
        const nr = k < c.length ? play(r, c, k, c.length, t, w) : null;
        if (nl) {
          cost += nl.cost;
          for (let i = 0; i < k; i++) cost += w.prior * Math.max(0, c[i].midi - w.priorL);
          // over the other hand: its new notes are above by construction, its held keys may not be
          for (let i = 0; i < r.length; i += 2) if (r[i] < c[k - 1].midi) cost += w.cross;
        } else cost += w.empty;
        if (nr) {
          cost += nr.cost;
          for (let i = k; i < c.length; i++) cost += w.prior * Math.max(0, w.priorR - c[i].midi);
          for (let i = 0; i < l.length; i += 2) if (l[i] > c[k].midi) cost += w.cross;
        }
        next.push({ cost, l: nl ? nl.hand(s.l) : { ...s.l, held: l }, r: nr ? nr.hand(s.r) : { ...s.r, held: r }, prev: s, k });
        function play(held: number[], cl: Note[], a: number, b: number, time: number, wt: HandWeights) {
          const h = a === 0 && b === k ? s.l : s.r;
          const lo = cl[a].midi;
          const hi = cl[b - 1].midi;
          let co = 0;
          const span = hi - lo;
          if (span > REACH) co += wt.span * (span - REACH);
          else if (span > 7) co += wt.wide * (span - 7);
          if (b - a > 5) co += wt.fingers * (b - a - 5);
          for (let i = 0; i < held.length; i += 2) {
            const far = Math.max(hi - held[i], held[i] - lo) - REACH;
            if (held[i + 1] - time > 0.12) co += wt.busy;
            if (far > 0) co += wt.held * Math.min(far, 12) * Math.min(1, (held[i + 1] - time) / 0.3);
          }
          const mid = (lo + hi) / 2;
          const d = Math.max(0, Math.abs(mid - h.pos) - 3);
          co += (wt.move * d) / (wt.moveT + Math.min(2, time - h.t));
          let homeCost = 0;
          for (let i = a; i < b; i++) homeCost += Math.abs(cl[i].midi - h.home);
          co += wt.home * homeCost;
          return {
            cost: co,
            hand: (old: Hand): Hand => {
              const keys = held.slice();
              for (let i = a; i < b; i++) keys.push(cl[i].midi, cl[i].start + cl[i].dur);
              return { pos: mid, t: time, home: old.home + wt.homeRate * (mid - old.home), held: keys };
            },
          };
        }
      }
    }
    next.sort((a, b) => a.cost - b.cost);
    // states that differ only in the past: keep the cheapest
    const seen = new Set<string>();
    beam = [];
    for (const s of next) {
      const key = `${s.l.pos}|${s.r.pos}|${s.l.held.length}|${s.r.held.length}`;
      if (seen.has(key)) continue;
      seen.add(key);
      beam.push(s);
      if (beam.length >= BEAM) break;
    }
  }
  let s: State | null = beam[0];
  for (let i = clusters.length - 1; i >= 0 && s; i--) {
    clusters[i].forEach((n, j) => (n.hand = j < s!.k ? 'L' : 'R'));
    s = s.prev;
  }
  return out;
}

/** the keys of `h` still down at `t` (a little before the end they are being let go) */
function alive(h: Hand, t: number): number[] {
  const held: number[] = [];
  for (let i = 0; i < h.held.length; i += 2) if (h.held[i + 1] > t + 0.06) held.push(h.held[i], h.held[i + 1]);
  return held;
}

/**
 * The hands of a piano recording's notes. The piano models' notes end where the sound stops, so under the pedal a hand
 * seems to hold keys it has long let go: found once, then again with the notes as long as their keys were down.
 */
export function pianoHands(notes: Note[]): Note[] {
  const keys = trackHands(asPlayed(trackHands(notes)).notes);
  const hand = new Map(keys.map((n) => [n.id, n.hand]));
  return notes.map((n) => ({ ...n, hand: hand.get(n.id) ?? n.hand }));
}
