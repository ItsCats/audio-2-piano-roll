/**
 * "Piano cover" arrangement of a song transcribed from a whole band (difficulty.ts generateCover):
 * what a person making a piano cover plays, instead of every instrument the band model heard.
 *
 *  RIGHT HAND — the tune (the sung melody, or the instruments' tune line where nobody sings) as one
 *               line in the right-hand register, with one chord tone under it on the strong beats.
 *  LEFT HAND  — a steady broken-chord pattern (root, fifth, octave, tenth) that follows the chords
 *               found in the band's notes every half bar.
 *
 * Real piano covers (Gangqinpu, 499 songs of the validation split, per hand): ~1.2 notes held at
 * once, ~1.1–1.3 notes per strike, ~2.1 strikes per second. The band's own notes on Hard held ~3
 * notes at once in the right hand with ~1.7 notes per strike, the chord pads of every instrument.
 *
 * Measured on the 19 Slakh band test songs (band-model app runs, Hard → cover; left / right hand):
 * notes held at once 1.74 / 2.97 → 0.95 / 1.11, notes per strike 1.32 / 1.67 → 1.00 / 1.31, strikes
 * per second 3.2 / 4.0 → 2.3 / 1.7. The left hand's root on a chord is the band's bass note 76 % of
 * the time (`bassRoot` 0.5; 0: 71 %, the gain held on the odd and the even songs alone). The right
 * hand's tune is Easy's line: it finds 39 % of the lead instrument's notes (pitch class), Medium 52 %
 * (Medium also keeps chord tops, which catch more lead notes but stack up under the tune).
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
  /** Eighth-note pattern while it stays at or below this many strikes per second, else quarters. */
  maxEighthsPerSecond: 3.4,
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
export function findChords(notes: Note[], windows: [number, number][], key: KeyInfo | undefined): (Chord | null)[] {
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
      if (bassTotal > 0) fit += COVER.bassRoot * (bw[t.off] / bassTotal);
      if (diatonic.has(`${t.off}:${t.third}`)) fit += COVER.diatonic;
      const c: Chord = { start: s, end: e, root: t.off, third: t.third };
      if (prev && prev.root === t.off && prev.third === t.third) prevFit = fit;
      if (!best || fit > best.fit) best = { c, fit };
    }
    if (!best || best.fit < COVER.minFit) {
      out.push(null);
      prev = null;
      continue;
    }
    const c: Chord = prev && prevFit + COVER.hold >= best.fit ? { ...prev, start: s, end: e } : best.c;
    out.push(c);
    prev = c;
  }
  return out;
}

/** Left hand: a broken chord on every 8th (quarters at fast tempos) through each chord window. */
export function leftHandPattern(chords: (Chord | null)[], tempo: TempoInfo): Note[] {
  const out: Note[] = [];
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
    // root, fifth, octave, tenth, octave, fifth: rising then falling, carried on while the chord stays
    const shape = [0, 7, 12, 12 + c.third, 12, 7];
    for (let i = 0; i < steps; i++, phase++) {
      const midi = root + shape[phase % shape.length];
      out.push({ id: newNoteId(), midi, start: c.start + i * dt, dur: dt * 0.95, vel: phase % shape.length === 0 ? 0.72 : 0.56, hand: 'L' });
    }
  }
  return out;
}

/**
 * Right hand: the tune line (monophonic, its notes cut at the next one), each note on a chord
 * window's first beat with one chord tone a third to a sixth below it.
 */
export function rightHandWithTones(line: Note[], chords: (Chord | null)[]): Note[] {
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
    if (!c || Math.abs(m.start - c.start) > 0.08 || m.midi < COVER.toneFloor) continue;
    const tones = [c.root, (c.root + c.third) % 12, (c.root + 7) % 12];
    let pick = -1;
    for (let iv = 3; iv <= 9; iv++) {
      const t = m.midi - iv;
      if (tones.includes(((t % 12) + 12) % 12)) {
        pick = t;
        break;
      }
    }
    if (pick < 0) continue;
    out.push({ id: newNoteId(), midi: pick, start: m.start, dur: Math.min(m.dur, c.end - c.start), vel: Math.max(0.3, m.vel - 0.15), hand: 'R' });
  }
  return out;
}

export function songKey(notes: Note[]): KeyInfo | undefined {
  return notes.length >= 8 ? detectKey(notes) : undefined;
}
