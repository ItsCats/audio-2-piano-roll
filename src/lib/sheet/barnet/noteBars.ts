/**
 * A second opinion on the bar lines of a played-in MIDI file, from its notes alone, for the one case
 * the barline model (index.ts) gets badly wrong: music so syncopated that the model counts the
 * off-beats as beats (a left hand that plays on the "and" more often than on the beat). There every
 * bar line comes out half a beat (or a beat and a half) early and the first note lands between beats.
 *
 * The tracker:
 * 1. takes the first note as beat 1 of bar 1 (the model found no pickup);
 * 2. fits an 8th-note grid to the first few bars (grown a bar at a time, the fit with the most notes
 *    on it) and learns from it where the left hand plays in a bar: short notes and long ones;
 * 3. searches the bars of the whole song (Viterbi over bar start and length, each bar split evenly
 *    into 8ths): a bar scores the left-hand notes on the learned positions or, in another section,
 *    on the beats (a walking bass), loses some for left-hand notes elsewhere, gains a little for any
 *    note on its 8ths, and pays for changing tempo from the bar before (and from the opening tempo).
 * The learned pattern is what holds the bar lines in place through rushed bars and breaks: a grid
 * shifted by an 8th puts the left hand on the wrong positions every bar.
 *
 * Measured on one played-in file (a syncopated jazz piano piece, 89 bars, kept outside the repo):
 * the model's bar lines were all off by 1½ beats; these were all right, and still right in at least
 * 88 of 89 bars on 8 copies with 20 ms timing noise, 10% of the notes dropped and ±6% tempo drift.
 */
import type { Hand } from '../../music/types';

export interface NoteBarsNote {
  start: number;
  dur: number;
  hand: Hand;
}

export const NOTE_BARS = {
  /** Frame step of the search (s). */
  res: 0.01,
  /** Width of a note's mark (s, standard deviation): played timing is loose. */
  sigma: 0.03,
  /** Notes this close start together (s). */
  together: 0.035,
  /** Bars learned from. */
  learnBars: 4,
  /** A grid point "has" a note within this share of an 8th (learning). */
  learnWindow: 0.25,
  /** A position belongs to the pattern when the left hand plays there in at least this share of the bars. */
  learnShare: 0.5,
  /** Long note: at least this many 8ths. */
  longEighths: 1.6,
  /** Left-hand notes off the pattern cost this much (a note on it gains 1). */
  offPattern: 0.7,
  /** Weight of any note on the bar's 8ths. */
  anyNote: 0.3,
  /** Tempo change from the bar before: cost × ln(ratio)². */
  tempoChange: 200,
  /** Distance from the opening tempo: cost × ln(ratio)². */
  tempoDrift: 2,
  /** The first bar's distance from the opening tempo. */
  firstBar: 40,
  /** Bar lengths searched, relative to the opening's. */
  minBar: 0.7,
  maxBar: 1.5,
  /** Longest song searched (s). */
  maxSeconds: 20 * 60,
} as const;

/** Start times of the clusters of notes struck together. */
function onsetTimes(notes: NoteBarsNote[]): number[] {
  const starts = notes.map((n) => n.start).sort((a, b) => a - b);
  const out: number[] = [];
  let group: number[] = [];
  for (const t of starts) {
    if (group.length && t - group[group.length - 1] >= NOTE_BARS.together) {
      out.push(group.reduce((s, x) => s + x, 0) / group.length);
      group = [];
    }
    group.push(t);
  }
  if (group.length) out.push(group.reduce((s, x) => s + x, 0) / group.length);
  return out;
}

/** 8th-note grid of the opening, anchored near the first note: t = a + k·p. */
function openingGrid(onsets: number[], t0: number, eighth: number, eighthsPerBar: number, bars: number): { a: number; p: number } {
  const span = eighthsPerBar * bars;
  const fit = (p0: number) => {
    let a = t0;
    let p = p0;
    for (let nb = 1; nb <= bars; nb++) {
      let n = 0, sk = 0, st = 0, skk = 0, skt = 0;
      for (const t of onsets) {
        const k = Math.round((t - a) / p);
        if (k < 0 || k >= eighthsPerBar * nb || Math.abs(t - a - k * p) >= 0.3 * p) continue;
        n++;
        sk += k;
        st += t;
        skk += k * k;
        skt += k * t;
      }
      const det = n * skk - sk * sk;
      if (n >= 3 && det > 0) {
        p = (n * skt - sk * st) / det;
        a = (st - p * sk) / n;
      }
    }
    let on = 0;
    for (const t of onsets) {
      const k = Math.round((t - a) / p);
      if (k >= 0 && k < span && Math.abs(t - a - k * p) < 0.045) on++;
    }
    return { on, a, p };
  };
  let best = fit(eighth);
  for (let i = 0; i <= 30; i++) {
    const f = fit(eighth * (0.85 + (0.3 * i) / 30));
    if (f.on > best.on && f.p > 0) best = f;
  }
  return { a: best.a, p: best.p };
}

/**
 * Bar start times (the first at the first note, the last after the last note), or null when the
 * notes don't give a left-hand pattern to follow.
 * `eighth`: the 8th note's length the model found (s); `beatsPerBar`: quarter-note beats in a bar.
 */
export function noteBars(notes: NoteBarsNote[], eighth: number, beatsPerBar: number): number[] | null {
  const C = NOTE_BARS;
  if (!(eighth > 0.04 && eighth < 1) || beatsPerBar < 2 || beatsPerBar > 4 || notes.length < 16) return null;
  const onsets = onsetTimes(notes);
  const t0 = onsets[0];
  const tEnd = onsets[onsets.length - 1] + 1;
  if (tEnd - t0 > C.maxSeconds) return null;
  const N = 2 * beatsPerBar;
  const res = C.res;
  const L = Math.floor((tEnd - t0) / res) + 2;
  const maxD = Math.ceil((C.maxBar * N * eighth * 1.2) / res) + 2;
  const size = L + maxD + 2;

  // note marks: left hand short, left hand long, all notes
  const long = C.longEighths * eighth;
  const eS = new Float32Array(size), eL = new Float32Array(size), eA = new Float32Array(size);
  const w = Math.ceil((3 * C.sigma) / res);
  const mark = (e: Float32Array, t: number) => {
    const i0 = Math.round((t - t0) / res);
    for (let d = -w; d <= w; d++) {
      const i = i0 + d;
      if (i < 0 || i >= size) continue;
      const v = Math.exp(-0.5 * ((d * res) / C.sigma) ** 2);
      if (v > e[i]) e[i] = v;
    }
  };
  let lh = 0;
  for (const n of notes) {
    mark(eA, n.start);
    if (n.hand !== 'L') continue;
    lh++;
    mark(n.dur >= long ? eL : eS, n.start);
  }
  if (lh < 8) return null;

  // the left hand's pattern in the opening bars
  const g = openingGrid(onsets, t0, eighth, N, C.learnBars);
  if (!(g.p > 0.5 * eighth && g.p < 1.5 * eighth)) return null;
  const cs = new Array<number>(N).fill(0), cl = new Array<number>(N).fill(0);
  const win = Math.round((C.learnWindow * g.p) / res);
  const peak = (e: Float32Array, i: number) => {
    let m = 0;
    for (let k = Math.max(0, i - win); k <= Math.min(size - 1, i + win); k++) m = Math.max(m, e[k]);
    return m;
  };
  for (let b = 0; b < C.learnBars; b++)
    for (let q = 0; q < N; q++) {
      const i = Math.round((g.a + (b * N + q) * g.p - t0) / res);
      if (peak(eS, i) > 0.5) cs[q]++;
      if (peak(eL, i) > 0.5) cl[q]++;
    }
  const longIn = cl.map((c) => c / C.learnBars >= C.learnShare);
  const shortIn = cs.map((c, q) => c / C.learnBars >= C.learnShare || longIn[q]);
  if (shortIn.filter(Boolean).length < 2) return null;
  const onBeat = Array.from({ length: N }, (_, q) => q % 2 === 0);
  const weights = (inSet: boolean[]) => inSet.map((x) => (x ? 1 : -C.offPattern));
  const templates = [
    { s: weights(shortIn), l: weights(longIn) },
    { s: weights(onBeat), l: weights(onBeat) },
  ];

  // Viterbi over bar starts (frames), bar lengths in frames
  const D0 = (N * g.p) / res;
  const dLo = Math.max(N, Math.floor(C.minBar * D0));
  const dHi = Math.min(maxD, Math.ceil(C.maxBar * D0));
  const nd = dHi - dLo + 1;
  const pos = new Int32Array(nd * N);
  for (let k = 0; k < nd; k++) for (let q = 0; q < N; q++) pos[k * N + q] = Math.round((q * (dLo + k)) / N);
  const NEG = -Infinity;
  const score = new Float64Array(size).fill(NEG);
  const from = new Int32Array(size).fill(-1);
  const prevLen = new Int32Array(size);
  score[0] = 0;
  for (let j = 0; j < L; j++) {
    const base = score[j];
    if (base === NEG) continue;
    const dp = prevLen[j];
    for (let k = 0; k < nd; k++) {
      const d = dLo + k;
      const tgt = j + d;
      if (tgt >= size) break;
      let best = NEG;
      let any = 0;
      for (const tp of templates) {
        let sc = 0;
        for (let q = 0; q < N; q++) {
          const i = j + pos[k * N + q];
          sc += eS[i] * tp.s[q] + eL[i] * tp.l[q];
        }
        if (sc > best) best = sc;
      }
      for (let q = 0; q < N; q++) any += eA[j + pos[k * N + q]];
      const drift = Math.log(d / D0) ** 2;
      const tempo = dp > 0 ? C.tempoChange * Math.log(d / dp) ** 2 + C.tempoDrift * drift : C.firstBar * drift;
      const v = base + best + C.anyNote * any - tempo;
      if (v > score[tgt]) {
        score[tgt] = v;
        from[tgt] = j;
        prevLen[tgt] = d;
      }
    }
  }
  // the last bar line: the best one after the last note
  let end = -1;
  for (let i = L - 1; i < size; i++) if (score[i] !== NEG && (end < 0 || score[i] > score[end])) end = i;
  if (end < 0) return null;
  const bars: number[] = [];
  for (let i = end; i >= 0; i = i > 0 ? from[i] : -1) bars.push(t0 + i * res);
  bars.reverse();
  return bars.length >= 3 ? bars : null;
}
