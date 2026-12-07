/**
 * "Piano cover" arrangement of a song transcribed from a whole band (difficulty.ts generateCover):
 * what a person making a piano cover plays, instead of every instrument the band model heard.
 *
 *  RIGHT HAND — Hard's right hand (the tune on top, the band's figures under it) made tidy
 *               (cleanRightHand): at most 3 notes per strike within an octave under the top note, at
 *               most 3 held at once, no blips, velocities as transcribed. Where it would rest a beat
 *               or more, a soft close chord of the bar (rightHandPads), as cover players do.
 *               (`rhFrom: 'tune'` instead builds it from the tune line plus chord tones and band
 *               fills; it found fewer of the lead's notes.)
 *  LEFT HAND  — a steady broken-chord pattern (root, fifth, octave, tenth) that follows the chords
 *               found in the band's notes every half bar, struck where the band strikes and as loud,
 *               its first bass note (with its octave) ringing for half the window.
 *
 * Target texture, a real YouTube piano cover of a sung pop song (left / right hand): notes held at
 * once while playing 1.73 / 2.03, notes per strike 1.33 / 1.37, the right hand silent 7 % of the time.
 * A user's song arranged by the band model: Hard 1.63 / 2.00 held; the first version of this cover
 * 1.00 / 1.24 (too thin: it lost the band's figures and the dynamics); this one 1.63 / 1.80.
 *
 * On the 19 Slakh band test songs (band-model app runs; Hard → cover; left / right hand): notes held
 * at once 1.74 / 2.97 → 1.39 / 2.23; lead-instrument notes found (octave-free onset match) 0.71 →
 * 0.65 (the tune-line version 0.61, Medium 0.52; odd and even songs agree); right-hand notes in the
 * band's harmony 0.99 both. The left hand's root is the band's bass note 61 % of the time.
 */
import type { KeyInfo, Note, TempoInfo } from './types';
import { beatPeriodAt, beatToTime, timeToBeat } from './beats';
import { newNoteId, sortNotes } from './cleanup';
import { detectKey } from './theory';

/** Tuning of the cover arranger (measured on the Slakh band benchmark, see generateCover). */
export const COVER = {
  /** Left-hand roots are placed in [bassLow, bassHigh] (D2..D3), nearest the previous root. */
  bassLow: 38,
  bassHigh: 50,
  /** Eighth-note grid while it stays at or below this many strikes per second, else quarters. */
  maxEighthsPerSecond: 5.5,
  /** Left hand strikes where the band strikes (its groove), on the 8th grid; 'grid' = every 8th. */
  lhRhythm: 'band' as 'band' | 'grid',
  /** Root doubled an octave up on the first beat of each new chord. */
  bassOctave: true,
  /** Chord found in a window only when its tones carry at least this share of the window's sound. */
  minFit: 0.45,
  /** Keep the previous chord unless the new one fits this much better (no flicker). */
  hold: 0.08,
  /** Diatonic chords of the song's key get this much extra fit. */
  diatonic: 0.06,
  /** Extra fit for a root that is the window's main bass note (its share of the low notes' sound). */
  bassRoot: 0.5,
  /** Right-hand chord tones: only under tune notes at least this high (clear of the left hand). */
  toneFloor: 60,
  /** Chord tones under a tune note on a chord's first beat, and under one on another beat. */
  tonesFirst: 2,
  tonesBeat: 1,
  /** Right hand also plays the band's own notes under the tune (up to 2 per strike, 8th grid). */
  bandFill: true,
  /** Tune notes shorter than this (s) get no chord tones (passing notes). */
  toneMinDur: 0.15,
  /** Where nobody sings for this many beats, the right hand plays the instruments' tune. */
  gapBeats: 4,
  breathBeats: 2,
  /** share of the chord window the first bass note rings for (0: until the next left-hand note) */
  lhRootRing: 0.5,
  /** 'hard': the right hand is Hard's (every note) right hand, cleaned; 'tune': built from the tune line */
  rhFrom: 'hard' as 'hard' | 'tune',
  rhMaxPerStrike: 3,
  rhMaxHeld: 3,
  rhSpan: 12,
  rhMinDur: 0.07,
  /** right-hand chords where the tune rests at least this many beats (0 = off) */
  padBeats: 1,
  padVel: 0.42,
  /** The right-hand line is moved onto the 16th grid. */
  quantizeLine: true,
};

export interface Chord {
  start: number;
  end: number;
  /** Pitch class of the root. */
  root: number;
  /** 3 = minor, 4 = major. */
  third: 3 | 4;
}

const TRIADS: { off: number; third: 3 | 4 }[] = [];
for (let r = 0; r < 12; r++) for (const third of [4, 3] as const) TRIADS.push({ off: r, third });

function diatonicTriads(key: KeyInfo | undefined): Set<string> {
  const out = new Set<string>();
  if (!key) return out;
  // major-scale degrees with their triad thirds; a minor key is its relative major's set
  const tonic = key.mode === 'major' ? key.tonic : (key.tonic + 3) % 12;
  const degrees: [number, 3 | 4][] = [
    [0, 4],
    [2, 3],
    [4, 3],
    [5, 4],
    [7, 4],
    [9, 3],
  ];
  for (const [d, t] of degrees) out.add(`${(tonic + d) % 12}:${t}`);
  // the major V of a minor key
  if (key.mode === 'minor') out.add(`${(key.tonic + 7) % 12}:4`);
  return out;
}

/** Chord windows: half bars in even meters (two beats of 4/4), whole bars otherwise. */
export function chordWindows(tempo: TempoInfo, duration: number): [number, number][] {
  const per = tempo.beatsPerBar >= 4 && tempo.beatsPerBar % 2 === 0 ? tempo.beatsPerBar / 2 : Math.max(1, tempo.beatsPerBar);
  const beats = tempo.beats;
  const first = beats.length ? tempo.downbeatIndex % per : 0;
  const out: [number, number][] = [];
  const endBeat = timeToBeat(beats, duration, tempo.bpm);
  // the window before the first full one (a pickup) starts at time 0
  let b = first - per;
  while (b < endBeat) {
    const s = Math.max(0, beatToTime(beats, b, tempo.bpm));
    const e = Math.min(duration, beatToTime(beats, b + per, tempo.bpm));
    if (e - s > 0.05) out.push([s, e]);
    b += per;
  }
  return out;
}

/**
 * The chord of each window from the notes sounding in it (a pitch-class profile weighted by how long
 * and loud each note sounds there, low notes counted double as the bass), matched to the 24 major and
 * minor triads. Windows with too little sound, or no triad that explains enough of it, get no chord.
 */
export function findChords(
  notes: Note[],
  windows: [number, number][],
  key: KeyInfo | undefined,
  /** Other weights (sheet chord symbols: inversions, so less pull to the bass note as the root). */
  tune: Partial<Pick<typeof COVER, 'minFit' | 'hold' | 'diatonic' | 'bassRoot'>> = {},
): (Chord | null)[] {
  const P = { ...COVER, ...tune };
  const sorted = sortNotes(notes);
  const diatonic = diatonicTriads(key);
  const out: (Chord | null)[] = [];
  let prev: Chord | null = null;
  let k0 = 0;
  for (const [s, e] of windows) {
    const w = new Array(12).fill(0);
    const bw = new Array(12).fill(0);
    while (k0 < sorted.length && sorted[k0].start + 8 < s) k0++;
    let lowest = Infinity;
    for (let k = k0; k < sorted.length && sorted[k].start < e; k++) {
      const n = sorted[k];
      const ov = Math.min(e, n.start + n.dur) - Math.max(s, n.start);
      if (ov <= 0.02) continue;
      const bass = n.midi < 52 ? 2 : 1;
      w[n.midi % 12] += Math.min(ov, e - s) * (0.4 + n.vel) * bass;
      if (n.midi < 52) bw[n.midi % 12] += Math.min(ov, e - s) * (0.4 + n.vel);
      if (n.midi < lowest && ov > 0.15 * (e - s)) lowest = n.midi;
    }
    const total = w.reduce((a, b) => a + b, 0);
    const bassTotal = bw.reduce((a, b) => a + b, 0);
    if (total < 0.15 * (e - s)) {
      out.push(null);
      prev = null;
      continue;
    }
    let best: { c: Chord; fit: number } | null = null;
    let prevFit = -Infinity;
    for (const t of TRIADS) {
      const tones = [t.off, (t.off + t.third) % 12, (t.off + 7) % 12];
      let fit = (w[tones[0]] + w[tones[1]] + w[tones[2]]) / total;
      // the root carries the chord (a bare third + fifth is more often the next chord's root missing)
      fit += 0.1 * (w[tones[0]] / total);
      if (lowest < Infinity && lowest % 12 === t.off) fit += 0.05;
      if (bassTotal > 0) fit += P.bassRoot * (bw[t.off] / bassTotal);
      if (diatonic.has(`${t.off}:${t.third}`)) fit += P.diatonic;
      const c: Chord = { start: s, end: e, root: t.off, third: t.third };
      if (prev && prev.root === t.off && prev.third === t.third) prevFit = fit;
      if (!best || fit > best.fit) best = { c, fit };
    }
    if (!best || best.fit < P.minFit) {
      out.push(null);
      prev = null;
      continue;
    }
    const c: Chord = prev && prevFit + P.hold >= best.fit ? { ...prev, start: s, end: e } : best.c;
    out.push(c);
    prev = c;
  }
  return out;
}

/** Onsets of the band's notes (clustered 40 ms) with their loudest velocity, time-sorted. */
export function bandStrikes(notes: Note[]): { t: number; vel: number }[] {
  const sorted = sortNotes(notes);
  const out: { t: number; vel: number }[] = [];
  for (const n of sorted) {
    const last = out[out.length - 1];
    if (last && n.start - last.t < 0.04) last.vel = Math.max(last.vel, n.vel);
    else out.push({ t: n.start, vel: n.vel });
  }
  return out;
}

/**
 * Left hand: a broken chord (root, fifth, octave, tenth, ...) through each chord window, struck on the
 * 8th grid where the band strikes (its groove; every 8th where the band only holds a chord), as loud as
 * the band is there, the root doubled an octave up when the chord changes.
 */
export function leftHandPattern(chords: (Chord | null)[], tempo: TempoInfo, band: Note[] = []): Note[] {
  const out: Note[] = [];
  const strikes = bandStrikes(band);
  const times = strikes.map((x) => x.t);
  const lo = (t: number) => {
    let a = 0;
    let b = times.length;
    while (a < b) {
      const m = (a + b) >> 1;
      if (times[m] < t) a = m + 1;
      else b = m;
    }
    return a;
  };
  let root = -1;
  let prev: Chord | null = null;
  let phase = 0;
  for (const c of chords) {
    if (!c) {
      prev = null;
      continue;
    }
    const same = !!prev && prev.root === c.root && prev.third === c.third && Math.abs(prev.end - c.start) < 0.05;
    if (!same) {
      // root nearest the previous one inside the bass range
      let best = -1;
      const target = root >= 0 ? root : (COVER.bassLow + COVER.bassHigh) / 2;
      for (let m = COVER.bassLow; m <= COVER.bassHigh; m++) if (m % 12 === c.root && (best < 0 || Math.abs(m - target) < Math.abs(best - target))) best = m;
      root = best;
      phase = 0;
    }
    prev = c;
    const period = beatPeriodAt(tempo.beats, c.start, tempo.bpm);
    const eighths = (tempo.beatUnit ?? 4) !== 8 && 2 / period <= COVER.maxEighthsPerSecond;
    const step = eighths ? period / 2 : period;
    const steps = Math.max(1, Math.round((c.end - c.start) / step));
    const dt = (c.end - c.start) / steps;
    // the band's strikes in this window, on the grid: their loudness, and which steps they fall on
    const k0 = lo(c.start - dt / 2);
    const k1 = lo(c.end - dt / 2);
    const hitVel = new Array<number>(steps).fill(-1);
    let sum = 0;
    for (let k = k0; k < k1; k++) {
      const i = Math.min(steps - 1, Math.max(0, Math.round((strikes[k].t - c.start) / dt)));
      hitVel[i] = Math.max(hitVel[i], strikes[k].vel);
      sum += strikes[k].vel;
    }
    const hits = hitVel.filter((v) => v >= 0).length;
    const mean = k1 > k0 ? sum / (k1 - k0) : 0.6;
    // a held chord (or a band without notes here) flows on every step; else the band's groove
    const grid = COVER.lhRhythm === 'grid' || hits < Math.min(3, steps);
    // root, fifth, octave, tenth, octave, fifth: rising then falling, carried on while the chord stays
    const shape = [0, 7, 12, 12 + c.third, 12, 7];
    const on: number[] = [];
    for (let i = 0; i < steps; i++) if (i === 0 || grid || hitVel[i] >= 0) on.push(i);
    for (let j = 0; j < on.length; j++, phase++) {
      const i = on[j];
      const next = j + 1 < on.length ? on[j + 1] : steps;
      const band = hitVel[i] >= 0 ? hitVel[i] : mean;
      const accent = i === 0 ? 0.08 : 0;
      const vel = Math.min(1, Math.max(0.25, 0.3 + 0.5 * band + accent));
      const start = c.start + i * dt;
      // the chord's first bass note rings through the window, like a held pedal under the figure
      const ring = i === 0 ? Math.max(next, Math.round(steps * COVER.lhRootRing)) : next;
      const dur = (ring - i) * dt * 0.95;
      out.push({ id: newNoteId(), midi: root + shape[phase % shape.length], start, dur, vel, hand: 'L' });
      if (i === 0 && !same && COVER.bassOctave && phase % shape.length === 0) out.push({ id: newNoteId(), midi: root + 12, start, dur, vel: vel - 0.08, hand: 'L' });
    }
  }
  return out;
}

/**
 * Right hand: the tune line (monophonic, its notes cut at the next one); a tune note on a chord's first
 * beat gets up to `tonesFirst` chord tones below it, one on another beat `tonesBeat` (a third to an
 * octave below, never a second apart), a little softer than the tune.
 */
export function rightHandWithTones(line: Note[], chords: (Chord | null)[], tempo?: TempoInfo): Note[] {
  const tune = sortNotes(line.map((n) => ({ ...n, hand: 'R' as const })));
  for (let i = 0; i + 1 < tune.length; i++) {
    const gap = tune[i + 1].start - tune[i].start;
    if (tune[i].start + tune[i].dur > tune[i + 1].start) tune[i].dur = Math.max(0.05, gap - 0.01);
  }
  const out: Note[] = [];
  const cs = chords.filter((c): c is Chord => !!c);
  let ci = 0;
  for (const m of tune) {
    out.push(m);
    while (ci < cs.length && cs[ci].end <= m.start + 0.08) ci++;
    const c = cs[ci];
    if (!c || c.start > m.start + 0.08 || m.midi < COVER.toneFloor || m.dur < COVER.toneMinDur) continue;
    const first = Math.abs(m.start - c.start) <= 0.08;
    let onBeat = first;
    if (!first && tempo) {
      const b = timeToBeat(tempo.beats, m.start, tempo.bpm);
      onBeat = Math.abs(b - Math.round(b)) * beatPeriodAt(tempo.beats, m.start, tempo.bpm) <= 0.06;
    }
    const count = first ? COVER.tonesFirst : onBeat ? COVER.tonesBeat : 0;
    if (!count) continue;
    const tones = [c.root, (c.root + c.third) % 12, (c.root + 7) % 12];
    const picked: number[] = [];
    for (let iv = 3; iv <= 11 && picked.length < count; iv++) {
      const t = m.midi - iv;
      if (t < COVER.toneFloor - 5) break;
      if (!tones.includes(((t % 12) + 12) % 12)) continue;
      if (picked.some((p) => Math.abs(p - t) < 3)) continue;
      picked.push(t);
    }
    for (const t of picked) out.push({ id: newNoteId(), midi: t, start: m.start, dur: Math.min(m.dur, c.end - m.start), vel: Math.max(0.25, m.vel - 0.1), hand: 'R' });
  }
  return out;
}

const CONS: Record<number, number> = { 3: 0.9, 4: 1, 5: 0.7, 7: 1, 8: 0.8, 9: 0.9, 12: 0.6, 15: 0.8, 16: 0.8 };

/**
 * The band's own notes under the tune for the right hand: at each band strike (one per 8th) while a
 * tune note sounds, up to two of its notes a third to an octave and a fifth below the tune note (none
 * a second apart, none down in the left hand's range), each held at most a beat and never past the
 * next strike. Keeps the song's own accompaniment figures (strums, hooks, rhythm) without the notes
 * above the tune and the held pads.
 */
export function bandFill(tune: Note[], band: Note[], tempo: TempoInfo, used: Note[]): Note[] {
  const key = (n: Note) => `${n.midi}@${Math.round(n.start * 1000)}`;
  const taken = new Set(used.map(key));
  const line = sortNotes(tune);
  const starts = line.map((n) => n.start);
  const idx = (t: number): number => {
    let a = 0;
    let b = starts.length;
    while (a < b) {
      const m = (a + b) >> 1;
      if (starts[m] <= t + 0.06) a = m + 1;
      else b = m;
    }
    return a;
  };
  /** The tune note sounding at t, or, in a short breath between tune notes, a stand-in just above
   *  the neighbours so the fill stays under the melody. */
  const at = (t: number, period: number): { midi: number; vel: number; end: number } | null => {
    const a = idx(t);
    const p = line[a - 1];
    if (p && p.start + p.dur > t + 0.03) return { midi: p.midi, vel: p.vel, end: p.start + p.dur };
    const q = line[a];
    const reach = COVER.breathBeats * period;
    const near = [p && t - (p.start + p.dur) < reach ? p : null, q && q.start - t < reach ? q : null].filter((x): x is Note => !!x);
    if (!near.length) return null;
    return { midi: Math.max(...near.map((x) => x.midi)) + 1, vel: Math.max(...near.map((x) => x.vel)), end: q ? q.start : Infinity };
  };
  const cand = sortNotes(band.filter((n) => !taken.has(key(n)) && n.midi >= COVER.toneFloor - 5));
  const clusters: Note[][] = [];
  for (const n of cand) {
    const c = clusters[clusters.length - 1];
    if (c && n.start - c[0].start < 0.04) c.push(n);
    else clusters.push([n]);
  }
  const out: Note[] = [];
  let lastT = -Infinity;
  for (let i = 0; i < clusters.length; i++) {
    const c = clusters[i];
    const t = c[0].start;
    const period = beatPeriodAt(tempo.beats, t, tempo.bpm);
    if (t - lastT < period / 2 - 0.05) continue;
    const ref = at(t, period);
    if (!ref) continue;
    const next = clusters[i + 1]?.[0].start ?? Infinity;
    const picked: Note[] = [];
    const opts = c
      .filter((n) => ref.midi - n.midi >= 3 && ref.midi - n.midi <= 19)
      .map((n) => ({ n, s: (CONS[(ref.midi - n.midi) % 12 === 0 ? 12 : ref.midi - n.midi] ?? CONS[(ref.midi - n.midi) % 12] ?? 0.2) + n.vel * 0.5 }))
      .sort((a, b) => b.s - a.s);
    for (const o of opts) {
      if (picked.length >= 2) break;
      if (picked.some((p) => Math.abs(p.midi - o.n.midi) < 3)) continue;
      picked.push(o.n);
    }
    if (!picked.length) continue;
    lastT = t;
    for (const n of picked) {
      const dur = Math.max(0.06, Math.min(n.dur, period, next - t - 0.01, ref.end - t));
      out.push({ id: newNoteId(), midi: n.midi, start: t, dur, vel: Math.max(0.25, Math.min(ref.vel - 0.05, n.vel * 0.9)), hand: 'R' });
    }
  }
  return out;
}

/**
 * Where the right hand would rest for a beat or more inside a chord window (the singer breathes,
 * an instrumental bar), a soft close chord of that window, its top near the last tune note, struck on
 * the 8th grid and held to the end of the rest: covers keep the right hand going like this.
 */
export function rightHandPads(rh: Note[], left: Note[], chords: (Chord | null)[], tempo: TempoInfo): Note[] {
  if (!(COVER.padBeats > 0)) return [];
  const busy = sortNotes(rh).map((n) => [n.start, n.start + n.dur, n.midi, n.vel] as const);
  const out: Note[] = [];
  let last = 72;
  let lastVel = COVER.padVel + 0.15;
  let k = 0;
  for (const c of chords) {
    if (!c) continue;
    const period = beatPeriodAt(tempo.beats, c.start, tempo.bpm);
    const dt = period / 2;
    // the free spans of the right hand inside [c.start, c.end)
    const spans: [number, number][] = [];
    let cur = c.start;
    while (k < busy.length && busy[k][1] <= c.start) {
      last = busy[k][2];
      lastVel = busy[k][3];
      k++;
    }
    for (let j = k; j < busy.length && busy[j][0] < c.end; j++) {
      if (busy[j][0] > cur) spans.push([cur, busy[j][0]]);
      cur = Math.max(cur, busy[j][1]);
    }
    if (cur < c.end) spans.push([cur, c.end]);
    const lhTop = Math.max(-1, ...left.filter((n) => n.start < c.end && n.start + n.dur > c.start).map((n) => n.midi));
    const floor = Math.max(COVER.toneFloor, lhTop + 2);
    const pcs = [c.root, (c.root + c.third) % 12, (c.root + 7) % 12];
    for (const [a, b] of spans) {
      const t = c.start + Math.ceil((a - c.start) / dt - 0.15) * dt;
      if (b - t < COVER.padBeats * period * 0.9) continue;
      // top: a chord tone near the last tune note; then the two other chord tones just below it
      let top = -1;
      const want = Math.min(76, Math.max(floor + 7, last));
      for (let m = floor + 7; m <= 79; m++) if (pcs.includes(m % 12) && (top < 0 || Math.abs(m - want) < Math.abs(top - want))) top = m;
      if (top < 0) continue;
      const notes = [top];
      for (let m = top - 1; m >= floor && notes.length < 3; m--) if (pcs.includes(m % 12) && !notes.some((x) => x % 12 === m % 12)) notes.push(m);
      const vel = Math.max(0.25, Math.min(COVER.padVel, lastVel - 0.12));
      for (const m of notes) out.push({ id: newNoteId(), midi: m, start: t, dur: Math.max(0.1, b - t - 0.02), vel: m === top ? vel + 0.04 : vel, hand: 'R' });
    }
  }
  return out;
}

/**
 * Hard's right hand made tidy: onsets within 40 ms are one strike; each keeps its top note (a sung
 * note first) and at most `rhMaxPerStrike - 1` notes under it within `rhSpan` semitones, never a second
 * apart, chosen by consonance with the top and loudness; blips under `rhMinDur` go (not tune notes);
 * notes stay above the left hand; and when a strike would leave more than `rhMaxHeld` notes sounding,
 * the oldest accompaniment notes are cut there. Velocities are the transcription's own.
 */
export function cleanRightHand(right: Note[], left: Note[]): Note[] {
  const notes = sortNotes(right.filter((n) => n.role === 'melody' || n.dur >= COVER.rhMinDur));
  const lstarts = sortNotes(left);
  const lhTopAt = (t: number) => {
    let top = -1;
    for (const n of lstarts) {
      if (n.start > t + 0.03) break;
      if (n.start + n.dur > t + 0.03) top = Math.max(top, n.midi);
    }
    return top;
  };
  const out: Note[] = [];
  const sounding: Note[] = [];
  for (let i = 0; i < notes.length; ) {
    let j = i + 1;
    while (j < notes.length && notes[j].start - notes[i].start < 0.04) j++;
    const strike = notes.slice(i, j);
    i = j;
    const t = strike[0].start;
    const tunes = strike.filter((n) => n.role === 'melody');
    const top = (tunes.length ? tunes : strike).reduce((a, b) => (b.midi > a.midi ? b : a));
    const floor = lhTopAt(t) + 1;
    const keep = [top];
    const opts = strike
      .filter((n) => n !== top && n.midi < top.midi && top.midi - n.midi <= COVER.rhSpan && n.midi >= floor)
      .map((n) => ({ n, s: (CONS[top.midi - n.midi] ?? 0.2) + n.vel * 0.5 }))
      .sort((a, b) => b.s - a.s);
    for (const o of opts) {
      if (keep.length >= COVER.rhMaxPerStrike) break;
      if (keep.some((k) => Math.abs(k.midi - o.n.midi) < 3)) continue;
      keep.push(o.n);
    }
    if (top.midi < floor && top.role !== 'melody') continue;
    // too many still sounding: cut the oldest accompaniment notes at this strike
    for (let k = sounding.length - 1; k >= 0; k--) if (sounding[k].start + sounding[k].dur <= t + 0.03) sounding.splice(k, 1);
    const excess = sounding.length + keep.length - COVER.rhMaxHeld;
    if (excess > 0) {
      const old = sounding.filter((n) => n.role !== 'melody').sort((a, b) => a.start - b.start).slice(0, excess);
      for (const n of old) {
        n.dur = Math.max(0.05, t - n.start - 0.01);
        sounding.splice(sounding.indexOf(n), 1);
      }
    }
    for (const n of keep) {
      const c = { ...n, id: newNoteId(), hand: 'R' as const };
      out.push(c);
      sounding.push(c);
    }
  }
  return sortNotes(out);
}

export function songKey(notes: Note[]): KeyInfo | undefined {
  return notes.length >= 8 ? detectKey(notes) : undefined;
}
