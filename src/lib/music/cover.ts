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
 *               its first bass note (with its octave) ringing for half the window. Where the band's
 *               bass plays the same figure over two or more chords (a riff), the left hand plays
 *               that figure instead (riffWindows). The chords follow mid-song key changes
 *               (windowKeys).
 *
 * Target texture, a real YouTube piano cover of a sung pop song (left / right hand): notes held at
 * once while playing 1.73 / 2.03, notes per strike 1.33 / 1.37, the right hand silent 7 % of the time.
 * A user's song arranged by the band model: Hard 1.63 / 2.00 held; the first version of this cover
 * 1.00 / 1.24 (too thin: it lost the band's figures and the dynamics); this one 1.63 / 1.80.
 *
 * On the 19 Slakh band test songs (band-model app runs; Hard → cover; left / right hand): notes held
 * at once 1.74 / 2.97 → 1.39 / 2.23; lead-instrument notes found (octave-free onset match) 0.71 →
 * 0.65 (the tune-line version 0.61, Medium 0.52; odd and even songs agree); right-hand notes in the
 * band's harmony 0.99 both. The left hand's root is the band's bass note 61 % of the time; with
 * the riffs 63 / 64 % (odd / even songs), and in the bass's octave 38 → 54 % / 51 → 59 %.
 *
 * Cover v2 (tuneOnTopV2, coverChords.ts, coverSections.ts, coverStyles.ts): the tune on top of every
 * right-hand strike and louder, the left hand under it following the band's bass, 7th / sus / slash
 * chords voted across repeated sections, choruses louder, a clean intro and final chord, each hand
 * within reach. Odd / even songs, before → after (Auto): tune note on top at its onset 0.21 → 0.27 /
 * 0.33 → 0.41; left hand's lowest note on the band's bass 0.63 → 0.67 / 0.64 → 0.73 (Pop 0.72 /
 * 0.80); bass onsets matched 0.54 → 0.73 / 0.59 → 0.69; pitch-class note F 0.73 → 0.77 / 0.72 → 0.74;
 * right-hand strikes wider than an octave 1.9 → 0 % / 2.1 → 0 %. The tune is the exact top note of
 * the band's own notes only 44 / 68 % of the time, which bounds the first number.
 */
import type { KeyInfo, Note, TempoInfo } from './types';
import { beatPeriodAt, beatToTime, timeToBeat } from './beats';
import { newNoteId, sortNotes } from './cleanup';
import { detectKey } from './theory';
import { autoKeySections } from '../sheet/keyPlan';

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
  /**
   * The diatonic bonus follows mid-song key changes (windowKeys). Slakh songs with their last 40 %
   * moved up: chords matching the unmoved song's 95.8 → 98.6 % (a half step up), 94.8 → 97.5 % (a
   * whole step), 97.0 → 96.0 % (a 4th: the keys share six notes); unchanged songs' covers score the
   * same.
   */
  keyChanges: true,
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
  /** play the band's own bass line in windows where it is a riff (a moving figure that repeats) */
  riffBass: true,
  riffLow: 55,
  riffMinRepeats: 2,
  /**
   * Auto style: a moving bass figure heard this many times is played as the band plays it (1: the
   * band's bass line wherever it moves). Odd / even Slakh songs: left-hand root = the band's bass
   * 0.646 / 0.717 with 2, 0.672 / 0.726 with 1; bass notes matched 0.60 / 0.64 → 0.73 / 0.69.
   */
  autoBassLine: 1,
  /** share of the chord window the first bass note rings for (0: until the next left-hand note) */
  lhRootRing: 1,
  /** 'hard': the right hand is Hard's (every note) right hand, cleaned; 'tune': built from the tune line */
  rhFrom: 'hard' as 'hard' | 'tune',
  rhMaxPerStrike: 3,
  rhMaxHeld: 3,
  rhSpan: 12,
  rhMinDur: 0.07,
  /**
   * With nobody singing, the instruments' tune line (Easy's) is the top of the right hand. Off: on
   * the Slakh songs it changed neither how often the lead is in the right hand (0.705 → 0.707 odd,
   * 0.792 → 0.799 even) nor how often it is the top note (0.210 → 0.203, 0.333 both).
   */
  rhTuneTop: false,
  /** right-hand chords where the tune rests at least this many beats (0 = off) */
  padBeats: 1,
  padVel: 0.42,
  /** The right-hand line is moved onto the 16th grid. */
  quantizeLine: true,
  // ---- cover v2 (tuned on the odd Slakh band songs, confirmed on the even ones)
  /** Chords are found from the mean sound of each place in repeated sections (coverSections.ts). */
  voteRepeats: true,
  /** The tune (the right hand's top line) this much louder (velocity, 0..1). */
  tuneBoost: 0.06,
  /** Notes under the tune at most this much softer than it… */
  accompGap: 0.1,
  /** A right-hand note still held above the tune when a new tune note starts is let go there. */
  cutHeldAbove: true,
  /**
   * The left hand's bass note is the band's own bass note where one sounds (held at least
   * `bassMinDur` s), and it moves where the band's bass moves inside a chord.
   */
  followBass: true,
  bassMinDur: 0.12,
  /** Choruses this much louder, the last chorus this much more. */
  chorusBoost: 0.05,
  lastChorusBoost: 0.04,
  /** No stray notes before the song's first chord; the cover ends on a held chord. */
  cleanIntro: true,
  finalChord: true,
  /** Widest a hand holds at once (semitones; Hard's limit for band songs is a ninth). */
  rhReach: 12,
  lhReach: 14,
};

export interface Chord {
  start: number;
  end: number;
  /** Pitch class of the root. */
  root: number;
  /** 3 = minor, 4 = major. */
  third: 3 | 4;
  /** A 7th over the triad (semitones above the root: 10 = ♭7, 11 = major 7th). */
  seventh?: 10 | 11;
  /** Suspended: a 2nd (2) or a 4th (5) instead of the third. */
  sus?: 2 | 5;
  /** Pitch class of the band's bass note when it isn't the root (a slash chord, C/E). */
  bass?: number;
}

/** The chord's tones as semitones above its root (root, third or sus note, fifth, 7th). */
export function chordIntervals(c: Pick<Chord, 'third' | 'seventh' | 'sus'>): number[] {
  return [0, c.sus ?? c.third, 7, ...(c.seventh ? [c.seventh] : [])];
}

/** The chord's pitch classes (chordIntervals over the root). */
export function chordPcs(c: Pick<Chord, 'root' | 'third' | 'seventh' | 'sus'>): number[] {
  return chordIntervals(c).map((i) => (c.root + i) % 12);
}

/** The left hand's lowest note's pitch class: the slash bass, else the root. */
export const bassPc = (c: Chord): number => c.bass ?? c.root;

const TRIADS: { off: number; third: 3 | 4 }[] = [];
for (let r = 0; r < 12; r++) for (const third of [4, 3] as const) TRIADS.push({ off: r, third });

export function diatonicTriads(key: KeyInfo | undefined): Set<string> {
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
  return chordWindowBeats(tempo, duration).map(([s, e]) => [s, e]);
}

/** chordWindows with the beat (index into tempo.beats, may be negative) each window starts on. */
export function chordWindowBeats(tempo: TempoInfo, duration: number): [number, number, number][] {
  const per = tempo.beatsPerBar >= 4 && tempo.beatsPerBar % 2 === 0 ? tempo.beatsPerBar / 2 : Math.max(1, tempo.beatsPerBar);
  const beats = tempo.beats;
  const first = beats.length ? tempo.downbeatIndex % per : 0;
  const out: [number, number, number][] = [];
  const endBeat = timeToBeat(beats, duration, tempo.bpm);
  // the window before the first full one (a pickup) starts at time 0
  let b = first - per;
  while (b < endBeat) {
    const s = Math.max(0, beatToTime(beats, b, tempo.bpm));
    const e = Math.min(duration, beatToTime(beats, b + per, tempo.bpm));
    if (e - s > 0.05) out.push([s, e, b]);
    b += per;
  }
  return out;
}

/**
 * What sounds in a chord window: a pitch-class profile weighted by how long and loud each note sounds
 * there (`w`, low notes counted double as the bass), the low notes' own profile (`bw`, under E3), and
 * the lowest note sounding for a good part of it.
 */
export interface WindowProfile {
  w: number[];
  bw: number[];
  total: number;
  bassTotal: number;
  lowest: number;
}

export function windowProfiles(notes: Note[], windows: [number, number][]): WindowProfile[] {
  const sorted = sortNotes(notes);
  const out: WindowProfile[] = [];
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
    out.push({ w, bw, total: w.reduce((a, b) => a + b, 0), bassTotal: bw.reduce((a, b) => a + b, 0), lowest });
  }
  return out;
}

export type ChordTune = Partial<Pick<typeof COVER, 'minFit' | 'hold' | 'diatonic' | 'bassRoot'>>;

/** How well the triad (root, third) explains a window's sound (see findChords). */
export function triadFit(p: WindowProfile, root: number, third: 3 | 4, diatonic: Set<string>, tune: ChordTune = {}): number {
  const P = { ...COVER, ...tune };
  if (!(p.total > 0)) return -Infinity;
  const tones = [root, (root + third) % 12, (root + 7) % 12];
  let fit = (p.w[tones[0]] + p.w[tones[1]] + p.w[tones[2]]) / p.total;
  // the root carries the chord (a bare third + fifth is more often the next chord's root missing)
  fit += 0.1 * (p.w[tones[0]] / p.total);
  if (p.lowest < Infinity && p.lowest % 12 === root) fit += 0.05;
  if (p.bassTotal > 0) fit += P.bassRoot * (p.bw[root] / p.bassTotal);
  if (diatonic.has(`${root}:${third}`)) fit += P.diatonic;
  return fit;
}

/**
 * The chord of each window from the notes sounding in it (a pitch-class profile weighted by how long
 * and loud each note sounds there, low notes counted double as the bass), matched to the 24 major and
 * minor triads. Windows with too little sound, or no triad that explains enough of it, get no chord.
 */
export function findChords(
  notes: Note[],
  windows: [number, number][],
  /** The song's key, or one per window (key changes: windowKeys). */
  key: KeyInfo | undefined | (KeyInfo | undefined)[],
  /** Other weights (sheet chord symbols: inversions, so less pull to the bass note as the root). */
  tune: ChordTune = {},
): (Chord | null)[] {
  return chordsFromProfiles(windowProfiles(notes, windows), windows, key, tune);
}

/** The diatonic triads ("root:third") of each window's key. */
export function diatonicAt(key: KeyInfo | undefined | (KeyInfo | undefined)[]): (i: number) => Set<string> {
  const of = new Map<KeyInfo | undefined, Set<string>>();
  return (i: number) => {
    const k = Array.isArray(key) ? key[i] : key;
    if (!of.has(k)) of.set(k, diatonicTriads(k));
    return of.get(k)!;
  };
}

/** findChords on profiles already measured (the cover votes them across repeated sections first). */
export function chordsFromProfiles(profiles: WindowProfile[], windows: [number, number][], key: KeyInfo | undefined | (KeyInfo | undefined)[], tune: ChordTune = {}): (Chord | null)[] {
  const P = { ...COVER, ...tune };
  const diatonicOf = diatonicAt(key);
  const out: (Chord | null)[] = [];
  let prev: Chord | null = null;
  for (const [wi, [s, e]] of windows.entries()) {
    const p = profiles[wi];
    const diatonic = diatonicOf(wi);
    if (p.total < 0.15 * (e - s)) {
      out.push(null);
      prev = null;
      continue;
    }
    let best: { c: Chord; fit: number } | null = null;
    let prevFit = -Infinity;
    for (const t of TRIADS) {
      const fit = triadFit(p, t.off, t.third, diatonic, tune);
      const c: Chord = { start: s, end: e, root: t.off, third: t.third };
      if (prev && prev.root === t.off && prev.third === t.third) prevFit = fit;
      if (!best || fit > best.fit) best = { c, fit };
    }
    if (!best || best.fit < P.minFit) {
      out.push(null);
      prev = null;
      continue;
    }
    const c: Chord = prev && prevFit + P.hold >= best.fit ? { start: s, end: e, root: prev.root, third: prev.third } : best.c;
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
 * The band's bass line where it is a RIFF: in a chord window, the lowest band notes (under `riffLow`,
 * one per onset) form a figure of at least 3 notes that moves (not only the root) and the same
 * figure (8th-grid rhythm and pitches against the chord root) comes back in `riffMinRepeats` windows
 * or more. Those windows play the band's figure instead of the generic pattern: a cover keeps a
 * song's signature bass riff. Returns the windows' indexes with their bass notes.
 */
export function riffWindows(chords: (Chord | null)[], band: Note[], tempo: TempoInfo, minRepeats = COVER.riffMinRepeats): Map<number, Note[]> {
  const low: Note[] = [];
  for (const n of sortNotes(band.filter((x) => x.midi < COVER.riffLow))) {
    const last = low[low.length - 1];
    if (last && n.start - last.start < 0.04) {
      if (n.midi < last.midi) low[low.length - 1] = n;
    } else low.push(n);
  }
  const sigs: (string | null)[] = [];
  const notesOf: Note[][] = [];
  let k = 0;
  for (const c of chords) {
    if (!c) {
      sigs.push(null);
      notesOf.push([]);
      continue;
    }
    const dt = beatPeriodAt(tempo.beats, c.start, tempo.bpm) / 2;
    while (k < low.length && low[k].start < c.start - dt / 2) k++;
    const ns: Note[] = [];
    for (let j = k; j < low.length && low[j].start < c.end - dt / 2; j++) ns.push(low[j]);
    notesOf.push(ns);
    const pcs = new Set(ns.map((n) => (n.midi - c.root + 120) % 12));
    if (ns.length < 3 || pcs.size < 2) {
      sigs.push(null);
      continue;
    }
    sigs.push(ns.map((n) => `${Math.round((n.start - c.start) / dt)}:${(n.midi - c.root + 120) % 12}`).join(','));
  }
  const count = new Map<string, number>();
  for (const g of sigs) if (g) count.set(g, (count.get(g) ?? 0) + 1);
  const out = new Map<number, Note[]>();
  sigs.forEach((g, i) => {
    if (g && (count.get(g) ?? 0) >= minRepeats) out.set(i, notesOf[i]);
  });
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
    const tones = chordPcs(c);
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
    const pcs = chordPcs(c);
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
export function cleanRightHand(right: Note[], left: Note[], tune: Note[] = []): Note[] {
  const key = (n: Note) => `${n.midi}@${Math.round(n.start * 1000)}`;
  const tuneKeys = new Set(tune.map(key));
  const isTune = (n: Note) => n.role === 'melody' || tuneKeys.has(key(n));
  const notes = sortNotes(right.filter((n) => isTune(n) || n.dur >= COVER.rhMinDur));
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
    const tunes = strike.filter(isTune);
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
    if (top.midi < floor && !isTune(top)) continue;
    // too many still sounding: cut the oldest accompaniment notes at this strike
    for (let k = sounding.length - 1; k >= 0; k--) if (sounding[k].start + sounding[k].dur <= t + 0.03) sounding.splice(k, 1);
    const excess = sounding.length + keep.length - COVER.rhMaxHeld;
    if (excess > 0) {
      const old = sounding.filter((n) => !isTune(n)).sort((a, b) => a.start - b.start).slice(0, excess);
      for (const n of old) {
        n.dur = Math.max(0.05, t - n.start - 0.01);
        sounding.splice(sounding.indexOf(n), 1);
      }
    }
    for (const n of keep) {
      const c = { ...n, id: newNoteId(), hand: 'R' as const, ...(isTune(n) && !n.role ? { role: 'melody' as const } : {}) };
      out.push(c);
      sounding.push(c);
    }
  }
  return tuneOnTop(sortNotes(out), lhTopAt);
}

/**
 * Nothing in the right hand sounds above the tune: an accompaniment note above a tune note it overlaps
 * goes down by octaves until it is under it (dropped when that puts it under the left hand or on
 * another note), so the melody is the top line a listener follows.
 */
function tuneOnTop(notes: Note[], lhTopAt: (t: number) => number): Note[] {
  const tune = notes.filter((n) => n.role === 'melody');
  if (!tune.length) return notes;
  const starts = tune.map((n) => n.start);
  const over = (a: number, b: number) => {
    // the tune notes overlapping [a, b)
    let lo = 0;
    let hi = starts.length;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (starts[m] < b) lo = m + 1;
      else hi = m;
    }
    const r: Note[] = [];
    for (let i = lo - 1; i >= 0 && i >= lo - 8; i--) if (tune[i].start + tune[i].dur > a + 0.03) r.push(tune[i]);
    return r;
  };
  const out: Note[] = [];
  for (const n of notes) {
    if (n.role === 'melody') {
      out.push(n);
      continue;
    }
    const tops = over(n.start + 0.01, n.start + Math.min(n.dur, 0.25));
    if (!tops.length) {
      out.push(n);
      continue;
    }
    const ceil = Math.min(...tops.map((x) => x.midi));
    let m = n.midi;
    while (m >= ceil) m -= 12;
    if (m === n.midi) {
      out.push(n);
      continue;
    }
    if (m <= lhTopAt(n.start) || ceil - m < 3 || out.some((x) => x.midi === m && Math.abs(x.start - n.start) < 0.04)) continue;
    out.push({ ...n, midi: m });
  }
  return sortNotes(out);
}

// ---------------------------------------------------------------- cover v2: tune on top, dynamics, intro and ending

/** Time-sorted strikes of `notes` (onsets within 40 ms). */
function strikesOf(notes: Note[]): Note[][] {
  const sorted = sortNotes(notes);
  const out: Note[][] = [];
  for (const n of sorted) {
    const last = out[out.length - 1];
    if (last && n.start - last[0].start < 0.04) last.push(n);
    else out.push([n]);
  }
  return out;
}

/**
 * Tune on top (cover v2): the right hand's top line IS the tune. At each right-hand strike its top note
 * is the tune note, unless a sung note (role 'melody') still sounds above it (the band strikes under
 * the singer). Notes still held above a new tune note are let go there (`cutHeldAbove`), so nothing
 * hides the tune; the tune plays `tuneBoost` louder and the notes struck under it at least `accompGap`
 * softer. Returns copies of the notes and the tune notes' ids.
 */
export function tuneOnTopV2(rh: Note[]): { notes: Note[]; tune: Set<number> } {
  const notes = sortNotes(rh.map((n) => ({ ...n })));
  const tune = new Set<number>();
  const sounding: Note[] = [];
  for (const strike of strikesOf(notes)) {
    const t = strike[0].start;
    for (let k = sounding.length - 1; k >= 0; k--) if (sounding[k].start + sounding[k].dur <= t + 0.03) sounding.splice(k, 1);
    const top = strike.reduce((a, b) => (b.midi > a.midi ? b : a));
    const sung = top.role !== 'melody' && sounding.some((n) => n.role === 'melody' && n.midi > top.midi);
    if (!sung) {
      tune.add(top.id);
      if (COVER.cutHeldAbove) for (const h of sounding) if (h.midi >= top.midi && h.role !== 'melody') h.dur = Math.max(0.05, Math.min(h.dur, t - h.start - 0.01));
      const vel = Math.min(1, top.vel + COVER.tuneBoost);
      top.vel = vel;
      for (const n of strike) if (n !== top) n.vel = Math.max(0.2, Math.min(n.vel, vel - COVER.accompGap));
    }
    for (const n of strike) if (n.role === 'melody') tune.add(n.id);
    sounding.push(...strike);
  }
  return { notes, tune };
}

/** Sounding-note lookup: the notes of `notes` that sound at time t (start <= t < end). */
function soundingAt(notes: Note[]): (t: number) => Note[] {
  const sorted = sortNotes(notes);
  const starts = sorted.map((n) => n.start);
  let maxDur = 0;
  for (const n of sorted) maxDur = Math.max(maxDur, n.dur);
  return (t: number) => {
    let a = 0;
    let b = starts.length;
    while (a < b) {
      const m = (a + b) >> 1;
      if (starts[m] <= t) a = m + 1;
      else b = m;
    }
    const out: Note[] = [];
    for (let k = a - 1; k >= 0 && starts[k] >= t - maxDur; k--) if (sorted[k].start + sorted[k].dur > t) out.push(sorted[k]);
    return out;
  };
}

/**
 * The left hand's ceiling under the right hand at time t: its lowest tune note sounding, or its lowest
 * other note from G3 up (lower accompaniment notes make way for the left hand instead: dropUnderLeft).
 */
export function rightHandCeiling(rh: Note[], tune: Set<number>): (t: number) => number {
  const at = soundingAt(rh);
  return (t: number) => {
    let c = 128;
    for (const n of at(t)) if (tune.has(n.id) || n.midi >= 55) c = Math.min(c, n.midi);
    return c;
  };
}

/** Right-hand notes (not the tune) at or under the left hand's top note sounding at their start go. */
export function dropUnderLeft(rh: Note[], left: Note[], tune: Set<number>): Note[] {
  const at = soundingAt(left);
  return rh.filter((n) => {
    if (tune.has(n.id)) return true;
    let top = -1;
    for (const l of at(n.start + 0.02)) top = Math.max(top, l.midi);
    return n.midi > top + 1;
  });
}

/** Every note starting in a chorus window `chorusBoost` louder (the last chorus `lastChorusBoost` more). */
export function chorusDynamics(notes: Note[], windows: [number, number][], chorus: boolean[], lastChorus: boolean[]): Note[] {
  if (!chorus.some(Boolean)) return notes;
  const starts = windows.map((w) => w[0]);
  return notes.map((n) => {
    let a = 0;
    let b = starts.length;
    while (a < b) {
      const m = (a + b) >> 1;
      if (starts[m] <= n.start + 0.01) a = m + 1;
      else b = m;
    }
    const i = a - 1;
    if (i < 0 || !chorus[i]) return n;
    const add = COVER.chorusBoost + (lastChorus[i] ? COVER.lastChorusBoost : 0);
    return { ...n, vel: Math.min(1, n.vel + add) };
  });
}

/** Median length of the windows that have a chord. */
function typicalWindow(chords: (Chord | null)[]): number {
  const ls = chords.filter((c): c is Chord => !!c).map((c) => c.end - c.start).sort((a, b) => a - b);
  return ls.length ? ls[ls.length >> 1] : 0;
}

/**
 * A clean start: the left hand begins on the first full chord window (no fragment of a pattern in a
 * pickup), and before it the right hand plays only its top line (the tune's pickup notes).
 */
export function cleanIntro(notes: Note[], chords: (Chord | null)[], tune: Set<number>): Note[] {
  const len = typicalWindow(chords);
  const first = chords.find((c) => !!c && c.end - c.start >= 0.75 * len);
  if (!first) return notes;
  const t0 = first.start - 0.02;
  return notes.filter((n) => n.start >= t0 || (n.hand === 'R' && tune.has(n.id)));
}

/**
 * A clean final chord: from the last full chord (its first window, at most a bar back) the cover holds
 * that chord until the end (at most 4 s): the root, fifth and octave in the left hand, a close chord in
 * the right with its top a chord tone near the tune's last note (the root when it's close). Notes after
 * it go; notes still sounding are let go there.
 */
export function finalChord(notes: Note[], chords: (Chord | null)[], duration: number, perBar: number): Note[] {
  const len = typicalWindow(chords);
  let L = -1;
  for (let i = chords.length - 1; i >= 0; i--) {
    const c = chords[i];
    if (c && c.end - c.start >= 0.6 * len) {
      L = i;
      break;
    }
  }
  if (L < 0) return notes;
  const c = chords[L]!;
  let i0 = L;
  while (i0 > 0 && L - i0 + 1 < perBar) {
    const p = chords[i0 - 1];
    if (!p || p.root !== c.root || p.third !== c.third || Math.abs(p.end - chords[i0]!.start) > 0.05) break;
    i0--;
  }
  const t0 = chords[i0]!.start;
  const end = Math.min(duration > t0 + 0.5 ? duration : t0 + 2, t0 + 4);
  if (end - t0 < 0.4) return notes;
  const before = notes.filter((n) => n.start < t0 - 0.03).map((n) => (n.start + n.dur > t0 ? { ...n, dur: Math.max(0.05, t0 - n.start - 0.01) } : n));
  const pcs = chordPcs(c);
  // the right hand's last top note (the tune's last note)
  let last = 72;
  let lastT = -Infinity;
  for (const n of before) if (n.hand === 'R' && (n.start > lastT + 0.04 || (Math.abs(n.start - lastT) <= 0.04 && n.midi > last))) [last, lastT] = [n.midi, n.start];
  let top = -1;
  for (let m = 60; m <= 84; m++) if (pcs.includes(m % 12) && (top < 0 || Math.abs(m - last) < Math.abs(top - last))) top = m;
  for (let m = 60; m <= 84; m++) if (m % 12 === c.root && Math.abs(m - last) <= 4) top = m;
  const rh = [top];
  for (let m = top - 3; m >= top - 12 && rh.length < 3; m--) if (pcs.includes(m % 12) && !rh.some((x) => x % 12 === m % 12 || Math.abs(x - m) < 3)) rh.push(m);
  let root = -1;
  for (let m = COVER.bassLow; m <= COVER.bassHigh; m++) if (m % 12 === c.root && (root < 0 || Math.abs(m - 43) < Math.abs(root - 43))) root = m;
  const dur = end - t0 - 0.05;
  const chord: Note[] = [
    ...rh.map((m, k) => ({ id: newNoteId(), midi: m, start: t0, dur, vel: k === 0 ? 0.62 : 0.5, hand: 'R' as const })),
    ...[root, root + 7, root + 12].map((m) => ({ id: newNoteId(), midi: m, start: t0, dur, vel: 0.52, hand: 'L' as const })),
  ];
  return [...before, ...chord];
}

/**
 * Each hand within reach: when a strike would leave the hand holding notes further apart than
 * `span` semitones, the held notes furthest from the new strike are let go there.
 */
export function limitReach(notes: Note[], hand: 'L' | 'R', span: number): Note[] {
  const mine = sortNotes(notes.filter((n) => n.hand === hand).map((n) => ({ ...n })));
  const sounding: Note[] = [];
  for (const strike of strikesOf(mine)) {
    const t = strike[0].start;
    for (let k = sounding.length - 1; k >= 0; k--) if (sounding[k].start + sounding[k].dur <= t + 0.03) sounding.splice(k, 1);
    const lo = Math.min(...strike.map((n) => n.midi));
    const hi = Math.max(...strike.map((n) => n.midi));
    for (const h of [...sounding].sort((a, b) => Math.max(Math.abs(b.midi - lo), Math.abs(b.midi - hi)) - Math.max(Math.abs(a.midi - lo), Math.abs(a.midi - hi)))) {
      const all = [...strike, ...sounding];
      if (Math.max(...all.map((n) => n.midi)) - Math.min(...all.map((n) => n.midi)) <= span) break;
      h.dur = Math.max(0.05, Math.min(h.dur, t - h.start - 0.01));
      sounding.splice(sounding.indexOf(h), 1);
    }
    sounding.push(...strike);
  }
  return [...notes.filter((n) => n.hand !== hand), ...mine];
}

export function songKey(notes: Note[]): KeyInfo | undefined {
  return notes.length >= 8 ? detectKey(notes) : undefined;
}

/** Key-signature fifths of a key (−5…6). */
function fifthsOf(key: KeyInfo): number {
  const major = key.mode === 'major' ? key.tonic : (key.tonic + 3) % 12;
  const f = (major * 7) % 12;
  return f > 6 ? f - 12 : f;
}

/**
 * The key of each chord window: the song's key, except in a long passage that reads in another
 * key (a modulation, such as a last chorus a step up), found the way the sheet maker places key
 * changes (sheet/keyPlan.ts autoKeySections: per bar, a change costs as much as 20 notes outside
 * the key and lasts at least 8 bars). A passage keeps the song's mode (a minor song stays minor).
 * `perBar`: chord windows per bar.
 */
export function windowKeys(notes: Note[], windows: [number, number][], key: KeyInfo | undefined, perBar: number): (KeyInfo | undefined)[] {
  if (!key || !windows.length) return windows.map(() => key);
  const bars = Math.ceil(windows.length / perBar);
  const counts = Array.from({ length: bars }, () => new Array(12).fill(0));
  const sorted = sortNotes(notes);
  let k = 0;
  for (const [wi, [s, e]] of windows.entries()) {
    while (k < sorted.length && sorted[k].start < s) k++;
    for (; k < sorted.length && sorted[k].start < e; k++) counts[Math.floor(wi / perBar)][sorted[k].midi % 12]++;
  }
  const home = fifthsOf(key);
  const sections = autoKeySections(counts, home, key.mode === 'minor' ? key.tonic : undefined);
  if (sections.length < 2) return windows.map(() => key);
  const keyOf = new Map<number, KeyInfo>([[home, key]]);
  return windows.map((_, wi) => {
    const bar = Math.floor(wi / perBar);
    let f = home;
    for (const [m, fifths] of sections) if (m <= bar) f = fifths;
    if (!keyOf.has(f)) {
      const major = (((f * 7) % 12) + 12) % 12;
      const tonic = key.mode === 'major' ? major : (major + 9) % 12;
      keyOf.set(f, { tonic, mode: key.mode, name: '', confidence: key.confidence });
    }
    return keyOf.get(f);
  });
}

/** Chord windows per bar (see chordWindows). */
export function windowsPerBar(tempo: TempoInfo): number {
  return tempo.beatsPerBar >= 4 && tempo.beatsPerBar % 2 === 0 ? 2 : 1;
}
