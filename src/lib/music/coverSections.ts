/**
 * Cover v2 "choruses alike": repeated sections of a band song found from its notes, so that every
 * repeat gets the same chords and the same left-hand pattern, and the choruses can be played louder.
 *
 * Each bar's sound (cover.ts windowProfiles: a pitch-class profile per chord window, plus the low
 * notes') is compared with every other bar's (cosine similarity). Bars i and i + L repeat each other
 * when a run of at least `minRun` bars in a row match at that lag (a repeated phrase, not one chord
 * that happens to come back). Repeating bars are joined into families; a chord window's VOTE GROUP is
 * its bar's family plus its place in the bar, and the windows of a group share one profile (the
 * group's mean) when their chords are found: a chord heard in most repeats wins in all of them.
 *
 * Choruses: the repeated bars that are clearly louder and busier than the song's typical bar (band
 * velocity × sounding time), in blocks of at least `minChorusBars`. The last block is the last chorus.
 */
import type { Note, TempoInfo } from './types';
import { sortNotes } from './cleanup';
import type { WindowProfile } from './cover';

export const COVER_SECTIONS = {
  /** Bars must match this well (cosine of their profiles) to count as a repeat. */
  similar: 0.86,
  /** A repeat is at least this many bars in a row matching at the same distance. */
  minRun: 4,
  /** Smallest distance between repeats (bars). */
  minLag: 2,
  /** Chorus bars are at least this much louder than the median bar. */
  chorusEnergy: 1.12,
  minChorusBars: 4,
};

export interface CoverSections {
  /** Per chord window: its bar (counted from the first downbeat; a pickup is bar -1). */
  bar: number[];
  /** Per chord window: its vote group (windows at the same place in repeating bars), -1 for none. */
  group: number[];
  /** Per chord window: in a chorus. */
  chorus: boolean[];
  /** Per chord window: in the last chorus. */
  lastChorus: boolean[];
  /** Number of bars that repeat another bar (for tests and explanations). */
  repeatedBars: number;
}

function unit(v: number[]): number[] {
  const n = Math.sqrt(v.reduce((a, b) => a + b * b, 0));
  return n > 0 ? v.map((x) => x / n) : v;
}

const dot = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * b[i], 0);

/**
 * `windowBeat[i]`: the beat (index into tempo.beats) chord window i starts on (cover.ts
 * chordWindowBeats). `band`: the band's notes (for loudness).
 */
export function coverSections(profiles: WindowProfile[], windows: [number, number][], windowBeat: number[], tempo: TempoInfo, band: Note[], P = COVER_SECTIONS): CoverSections {
  const nw = profiles.length;
  const bpb = Math.max(1, tempo.beatsPerBar);
  const per = bpb >= 4 && bpb % 2 === 0 ? bpb / 2 : bpb;
  const perBar = Math.max(1, Math.round(bpb / per));
  const db = tempo.downbeatIndex;
  const bar = windowBeat.map((b) => Math.floor((b - db + 1e-6) / bpb));
  const pos = windowBeat.map((b) => Math.min(perBar - 1, Math.max(0, Math.round((((b - db) % bpb) + bpb) % bpb / per))));
  const nBars = Math.max(0, ...bar.map((b) => b + 1));
  // each bar's sound: its windows' profiles side by side (position in the bar matters), the low notes at half weight
  const vec: number[][] = Array.from({ length: nBars }, () => new Array(24 * perBar).fill(0));
  const loud: number[] = new Array(nBars).fill(0);
  for (let i = 0; i < nw; i++) {
    if (bar[i] < 0) continue;
    const p = profiles[i];
    const v = vec[bar[i]];
    const tw = unit(p.w);
    const bw = unit(p.bw);
    for (let q = 0; q < 12; q++) {
      v[pos[i] * 24 + q] = tw[q];
      v[pos[i] * 24 + 12 + q] = 0.5 * bw[q];
    }
  }
  const vs = vec.map(unit);
  const silent = vec.map((v) => v.every((x) => x === 0));
  // loudness of each bar: band velocity × sounding time, per second
  const barStart = (b: number) => windows[bar.indexOf(b)]?.[0] ?? 0;
  const barEnd = (b: number) => {
    let e = 0;
    for (let i = 0; i < nw; i++) if (bar[i] === b) e = Math.max(e, windows[i][1]);
    return e;
  };
  const spans = Array.from({ length: nBars }, (_, b) => [barStart(b), barEnd(b)] as const);
  for (const n of sortNotes(band)) {
    for (let b = 0; b < nBars; b++) {
      const [s, e] = spans[b];
      if (e <= n.start) continue;
      if (s >= n.start + n.dur) break;
      loud[b] += n.vel * (Math.min(e, n.start + n.dur) - Math.max(s, n.start));
    }
  }
  for (let b = 0; b < nBars; b++) loud[b] /= Math.max(0.1, spans[b][1] - spans[b][0]);
  // repeats: runs of matching bars at the same distance
  const parent = Array.from({ length: nBars }, (_, i) => i);
  const find = (x: number): number => (parent[x] === x ? x : (parent[x] = find(parent[x])));
  const union = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[Math.max(ra, rb)] = Math.min(ra, rb);
  };
  const repeated = new Array(nBars).fill(false);
  for (let L = P.minLag; L < nBars; L++) {
    let run = 0;
    for (let i = 0; i + L <= nBars; i++) {
      const ok = i + L < nBars && !silent[i] && !silent[i + L] && dot(vs[i], vs[i + L]) >= P.similar;
      if (ok) {
        run++;
        continue;
      }
      if (run >= P.minRun)
        for (let k = i - run; k < i; k++) {
          union(k, k + L);
          repeated[k] = repeated[k + L] = true;
        }
      run = 0;
    }
  }
  const groupKey = new Map<string, number>();
  const group = bar.map((b, i) => {
    if (b < 0 || !repeated[b]) return -1;
    const k = `${find(b)}:${pos[i]}`;
    if (!groupKey.has(k)) groupKey.set(k, groupKey.size);
    return groupKey.get(k)!;
  });
  // choruses: repeated bars clearly louder than the median bar, in blocks
  const heard = loud.filter((_, b) => !silent[b]).sort((a, b) => a - b);
  const med = heard.length ? heard[heard.length >> 1] : 0;
  const isCh = loud.map((x, b) => repeated[b] && med > 0 && x >= P.chorusEnergy * med);
  const blocks: [number, number][] = [];
  for (let b = 0; b < nBars; ) {
    if (!isCh[b]) {
      b++;
      continue;
    }
    let e = b;
    // one quieter bar inside a chorus doesn't end it
    while (e + 1 < nBars && (isCh[e + 1] || (e + 2 < nBars && isCh[e + 2] && repeated[e + 1]))) e++;
    if (e - b + 1 >= P.minChorusBars) blocks.push([b, e]);
    b = e + 1;
  }
  const chBar = new Array(nBars).fill(false);
  for (const [a, e] of blocks) for (let b = a; b <= e; b++) chBar[b] = true;
  const last = blocks.length >= 2 ? blocks[blocks.length - 1] : null;
  return {
    bar,
    group,
    chorus: bar.map((b) => b >= 0 && chBar[b]),
    lastChorus: bar.map((b) => !!last && b >= last[0] && b <= last[1]),
    repeatedBars: repeated.filter(Boolean).length,
  };
}

/** Each window's profile replaced by its vote group's mean (windows in no group keep their own). */
export function voteProfiles(profiles: WindowProfile[], group: number[]): WindowProfile[] {
  const sums = new Map<number, { w: number[]; bw: number[]; n: number; low: Map<number, number> }>();
  profiles.forEach((p, i) => {
    const g = group[i];
    if (g < 0) return;
    let s = sums.get(g);
    if (!s) sums.set(g, (s = { w: new Array(12).fill(0), bw: new Array(12).fill(0), n: 0, low: new Map() }));
    for (let q = 0; q < 12; q++) {
      s.w[q] += p.w[q];
      s.bw[q] += p.bw[q];
    }
    s.n++;
    if (p.lowest < Infinity) s.low.set(p.lowest % 12, (s.low.get(p.lowest % 12) ?? 0) + 1);
  });
  return profiles.map((p, i) => {
    const s = group[i] >= 0 ? sums.get(group[i]) : undefined;
    if (!s || s.n < 2) return p;
    const w = s.w.map((x) => x / s.n);
    const bw = s.bw.map((x) => x / s.n);
    // the lowest note: the one most repeats have, in this window's octave
    let lowPc = -1;
    let best = 0;
    for (const [pc, c] of s.low) if (c > best) [lowPc, best] = [pc, c];
    const lowest = lowPc < 0 ? p.lowest : p.lowest < Infinity ? p.lowest - (p.lowest % 12) + lowPc : 36 + lowPc;
    return { w, bw, total: w.reduce((a, b) => a + b, 0), bassTotal: bw.reduce((a, b) => a + b, 0), lowest };
  });
}
