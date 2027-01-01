/**
 * How likely each note of a piano part is the tune: a very small network over what the note looks like among its
 * neighbours (higher or lower than the rest, struck alone, louder, a step away from the notes before and after it …).
 * Used to pick the tune for Easy and Medium (melody.ts netLine). Trained by tools/tune-net on POP909 (MIT).
 */
import type { Note } from './types';
import { sortNotes } from './cleanup';
import { TUNE_NET } from './tuneNet.weights';

/** Features per note (tuneFeatures). */
export const TUNE_FEATURES = 27;

/** A note with real times (damaged data must not stop the song from opening). */
const usable = (n: Note) => Number.isFinite(n.start) && Number.isFinite(n.dur) && Number.isFinite(n.midi);

const clamp = (x: number, a: number, b: number) => (x < a ? a : x > b ? b : x);

/** TUNE_FEATURES numbers per note, for notes in time order (sortNotes). */
export function tuneFeatures(ns: Note[]): Float32Array {
  const N = ns.length;
  const F = TUNE_FEATURES;
  const out = new Float32Array(N * F);
  if (!N) return out;
  let longest = 0;
  for (const n of ns) longest = Math.max(longest, n.dur);
  longest = Math.min(longest, 8);
  const TOL = 0.035;
  // the top note of each strike, for the height of the upper voice around a note
  const isTop = new Uint8Array(N);
  for (let i = 0; i < N; ) {
    // (always moves on, whatever the times are)
    let j = i + 1;
    let top = i;
    while (j < N && ns[j].start - ns[i].start <= TOL) {
      if (ns[j].midi > ns[top].midi) top = j;
      j++;
    }
    isTop[top] = 1;
    i = j;
  }
  let a = 0; // first note within 2 s before
  let b = 0; // first note later than 2 s after
  let h = 0; // first note that may still sound
  for (let i = 0; i < N; i++) {
    const n = ns[i];
    const t = n.start;
    while (ns[a].start < t - 2) a++;
    while (b < N && ns[b].start <= t + 2) b++;
    while (ns[h].start < t - longest) h++;
    let vel = 0;
    let pitch = 0;
    let same = 0;
    let tops = 0;
    let topPitch = 0;
    for (let k = a; k < b; k++) {
      vel += ns[k].vel;
      pitch += ns[k].midi;
      if (ns[k].midi === n.midi) same++;
      if (isTop[k]) {
        tops++;
        topPitch += ns[k].midi;
      }
    }
    const around = b - a;
    let withAbove = 0;
    let withBelow = 0;
    let nearAbove = 99;
    let nearBelow = 99;
    let otherVel = -1;
    let otherDur = 0;
    let heldAbove = 0;
    let heldBelow = 0;
    let heldNear = 99;
    for (let k = h; k < N && ns[k].start <= t + TOL; k++) {
      if (k === i) continue;
      const m = ns[k];
      const d = m.midi - n.midi;
      if (Math.abs(m.start - t) <= TOL) {
        if (d > 0) {
          withAbove++;
          nearAbove = Math.min(nearAbove, d);
        } else {
          withBelow++;
          nearBelow = Math.min(nearBelow, -d);
        }
        otherVel = Math.max(otherVel, m.vel);
        otherDur = Math.max(otherDur, m.dur);
      } else if (m.start + m.dur > t + 0.05) {
        if (d > 0) {
          heldAbove++;
          heldNear = Math.min(heldNear, d);
        } else heldBelow++;
      }
    }
    // the strikes just before and after: how near in pitch, and how soon
    let before = 99;
    let after = 99;
    let gapB = 4;
    let gapA = 4;
    let covered = n.dur;
    for (let k = i - 1; k >= 0 && t - ns[k].start < 0.8; k--) {
      const g = t - ns[k].start;
      if (g <= TOL) continue;
      gapB = Math.min(gapB, g);
      before = Math.min(before, Math.abs(ns[k].midi - n.midi));
    }
    for (let k = i + 1; k < N && ns[k].start - t < Math.max(0.8, n.dur); k++) {
      const g = ns[k].start - t;
      if (g <= TOL) continue;
      if (ns[k].midi > n.midi && g < covered) covered = g;
      if (g >= 0.8) continue;
      gapA = Math.min(gapA, g);
      after = Math.min(after, Math.abs(ns[k].midi - n.midi));
    }
    const near = (d: number) => (d >= 99 ? 0 : Math.exp(-d / 4));
    const o = i * F;
    out[o] = (n.midi - 66) / 12;
    out[o + 1] = Math.log(clamp(n.dur, 0.03, 4) + 0.03);
    out[o + 2] = 4 * (n.vel - vel / around);
    out[o + 3] = Math.log(gapB + 0.03);
    out[o + 4] = Math.log(gapA + 0.03);
    out[o + 5] = Math.min(4, withAbove) / 2;
    out[o + 6] = Math.min(4, withBelow) / 2;
    out[o + 7] = near(nearAbove);
    out[o + 8] = near(nearBelow);
    out[o + 9] = Math.min(4, heldAbove) / 2;
    out[o + 10] = near(heldNear);
    out[o + 11] = Math.min(6, heldBelow) / 3;
    out[o + 12] = withAbove + heldAbove === 0 ? 1 : 0;
    out[o + 13] = withAbove === 0 ? 1 : 0;
    out[o + 14] = (n.midi - topPitch / Math.max(1, tops)) / 12;
    out[o + 15] = (n.midi - pitch / around) / 12;
    out[o + 16] = Math.min(8, same - 1) / 4;
    out[o + 17] = near(before);
    out[o + 18] = near(after);
    out[o + 19] = before === 0 ? 1 : 0;
    out[o + 20] = after === 0 ? 1 : 0;
    out[o + 21] = covered / n.dur;
    out[o + 22] = n.hand === 'R' ? 1 : 0;
    out[o + 23] = otherVel < 0 ? 0 : 4 * (n.vel - otherVel);
    out[o + 24] = otherDur > 0 ? clamp(Math.log((n.dur + 0.03) / (otherDur + 0.03)), -3, 3) : 0;
    out[o + 25] = withAbove + withBelow === 0 ? 1 : 0;
    out[o + 26] = tops / 16;
  }
  return out;
}

/** Neighbours the second look takes in on each side. */
const K = 32;
/** What the first guesses say around each note, 7 numbers per note (the same as tools/tune-net/train.py context). */
function context(ns: Note[], logit: Float32Array): Float32Array {
  const N = ns.length;
  const p = logit.map((x) => 1 / (1 + Math.exp(-x)));
  const out = new Float32Array(N * 7);
  for (let i = 0; i < N; i++) {
    const { start, midi } = ns[i];
    let struck = 0;
    let before = 0;
    let after = 0;
    let rival = 0;
    let sum = 0;
    let mid = 0;
    for (let k = Math.max(0, i - K); k <= Math.min(N - 1, i + K); k++) {
      if (k === i) continue;
      const gap = ns[k].start - start;
      if (gap <= -2 || gap >= 2) continue;
      const q = p[k];
      const close = Math.exp(-Math.abs(ns[k].midi - midi) / 4);
      if (Math.abs(gap) <= 0.035) struck = Math.max(struck, q);
      else if (gap < 0 && gap > -1.2) before = Math.max(before, q * close);
      else if (gap > 0 && gap < 1.2) after = Math.max(after, q * close);
      if (Math.abs(gap) < 0.2) rival = Math.max(rival, q * (1 - close));
      sum += q;
      mid += q * ns[k].midi;
    }
    out.set([logit[i] / 4, struck, before, after, rival, sum > 0.2 ? (midi - mid / sum) / 12 : 0, sum / 8], i * 7);
  }
  return out;
}

interface Layer {
  n: number;
  m: number;
  w: Float32Array;
}
const unpacked = new Map<string, Layer[]>();
function layers(which: 'first' | 'second'): Layer[] {
  let l = unpacked.get(which);
  if (!l) {
    l = TUNE_NET[which].map(({ n, m, scale, data }) => {
      const b = atob(data);
      const w = new Float32Array(m * (n + 1));
      for (let i = 0; i < w.length; i++) w[i] = (((b.charCodeAt(2 * i) | (b.charCodeAt(2 * i + 1) << 8)) << 16) >> 16) * scale;
      return { n, m, w };
    });
    unpacked.set(which, l);
  }
  return l;
}

function forward(net: Layer[], x: Float32Array, size: number): Float32Array {
  const N = x.length / size;
  const out = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    let v: ArrayLike<number> = x.subarray(i * size, (i + 1) * size);
    net.forEach(({ n, m, w }, li) => {
      const y = new Float32Array(m);
      for (let r = 0; r < m; r++) {
        let s = w[r * (n + 1) + n];
        for (let c = 0; c < n; c++) s += w[r * (n + 1) + c] * v[c];
        y[r] = li < net.length - 1 && s < 0 ? 0 : s;
      }
      v = y;
    });
    out[i] = v[0];
  }
  return out;
}

/** Each note's tune score (log odds: above 0 = more likely the tune than not), by note id. */
export function tuneScores(notes: Note[]): Map<number, number> {
  const ns = sortNotes(notes).filter(usable);
  const x = tuneFeatures(ns);
  const first = forward(layers('first'), x, TUNE_FEATURES);
  const c = context(ns, first);
  const both = new Float32Array(ns.length * (TUNE_FEATURES + 7));
  for (let i = 0; i < ns.length; i++) {
    both.set(x.subarray(i * TUNE_FEATURES, (i + 1) * TUNE_FEATURES), i * (TUNE_FEATURES + 7));
    both.set(c.subarray(i * 7, (i + 1) * 7), i * (TUNE_FEATURES + 7) + TUNE_FEATURES);
  }
  const s = forward(layers('second'), both, TUNE_FEATURES + 7);
  return new Map(ns.map((n, i) => [n.id, s[i]]));
}

/** How many higher notes sound at each note's start (notes in time order). */
function voicesAbove(ns: Note[]): number[] {
  const longest = ns.reduce((m, n) => Math.max(m, n.dur), 0);
  let h = 0;
  return ns.map((n) => {
    while (ns[h].start < n.start - longest) h++;
    let c = 0;
    for (let k = h; k < ns.length && ns[k].start <= n.start + 0.035; k++) if (ns[k].midi > n.midi && ns[k].start + ns[k].dur > n.start + 0.05) c++;
    return c;
  });
}

/** Picking one line by the scores (netLine). */
export const NET_LINE = {
  /** added to every score: above 0 keeps more notes */
  bias: 0.3,
  /** scores count up to this much */
  cap: 4,
  /** cost of a step between line notes per semitone, more beyond a fifth, and for a jump of an octave or more */
  step: 0.03,
  leap: 0.06,
  octave: 0.6,
  /** cost of leaving a tune note that is still held for a shorter and quieter one (an accompaniment note above it) */
  cut: 4,
  /** the highest note sounding gets this much more; each voice above a note (at most 3) takes this much off */
  top: 1,
  below: 0.5,
  /** the same where the song's tune is its top voice (classical pieces, most piano covers): a first line with at most `coveredMax` of its notes under another voice */
  topHigh: 3,
  belowHigh: 2,
  coveredMax: 0.18,
  /** the same for written music whose hands are known (its top voice is the tune) */
  topWritten: 6,
  belowWritten: 3,
};

/** The tune as one line: the path through the notes with the best scores and few big jumps. `written`: sheet music, hands known. */
export function netLine(notes: Note[], scores: Map<number, number> = tuneScores(notes), written = false): Note[] {
  const all = sortNotes(notes).filter(usable);
  const above = voicesAbove(all);
  const o = NET_LINE;
  if (written) return bestPath(all, above, scores, o.topWritten, o.belowWritten);
  const line = bestPath(all, above, scores, o.top, o.below);
  if (!line.length) return line;
  const covered = new Map(all.map((n, i) => [n.id, above[i] > 0]));
  const share = line.filter((n) => covered.get(n.id)).length / line.length;
  return share > o.coveredMax ? line : bestPath(all, above, scores, o.topHigh, o.belowHigh);
}

function bestPath(all: Note[], above: number[], scores: Map<number, number>, top: number, below: number): Note[] {
  const o = NET_LINE;
  const value = new Map<Note, number>();
  const c = all.filter((n, i) => {
    const s = Math.max(-o.cap, Math.min(o.cap, scores.get(n.id) ?? -9)) + o.bias + (above[i] ? -below * Math.min(3, above[i]) : top);
    value.set(n, s);
    return s > -2;
  });
  const N = c.length;
  if (!N) return [];
  const own = c.map((n) => value.get(n)!);
  const best = new Float64Array(N);
  const prev = new Int32Array(N).fill(-1);
  // best path ending at any note up to k (for a new start after a pause)
  const reach = new Float64Array(N);
  const reachAt = new Int32Array(N).fill(-1);
  let end = -1;
  for (let i = 0; i < N; i++) {
    let b = 0;
    let from = -1;
    for (let k = i - 1, cnt = 0; k >= 0; k--) {
      const gap = c[i].start - c[k].start;
      if (gap < 0.04) continue;
      if (gap > 3 || cnt++ > 40) {
        if (reach[k] > b) [b, from] = [reach[k], reachAt[k]];
        break;
      }
      const d = Math.abs(c[i].midi - c[k].midi);
      const left = c[k].start + c[k].dur - c[i].start;
      const cuts = left > 0.08 && c[i].dur < left && c[i].vel < c[k].vel * 0.95 ? o.cut * Math.min(1, left / c[k].dur + 0.3) : 0;
      const cost = cuts + (o.step * d + (d > 7 ? o.leap * (d - 7) : 0) + (d >= 12 ? o.octave : 0)) * Math.exp(-Math.max(0, gap - c[k].dur) / 0.6);
      if (best[k] - cost > b) [b, from] = [best[k] - cost, k];
    }
    best[i] = b + own[i];
    prev[i] = from;
    const r = i ? reach[i - 1] : 0;
    [reach[i], reachAt[i]] = best[i] > r ? [best[i], i] : [r, i ? reachAt[i - 1] : -1];
    end = reachAt[i];
  }
  const line: Note[] = [];
  for (let i = end; i >= 0; i = prev[i]) line.push({ ...c[i], hand: 'R' });
  line.reverse();
  for (let i = 0; i + 1 < line.length; i++) line[i].dur = Math.max(0.02, Math.min(line[i].dur, line[i + 1].start - line[i].start - 0.005));
  return line;
}
