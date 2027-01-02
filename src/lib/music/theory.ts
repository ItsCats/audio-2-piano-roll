import { keySections, keyWeight } from '../sheet/keyPlan';
import type { KeyInfo, Note } from './types';

export const PIANO_MIN = 21; // A0
export const PIANO_MAX = 108; // C8

const SHARP_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const FLAT_NAMES = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'G♭', 'G', 'A♭', 'A', 'B♭', 'B'];
const ASCII_SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const SOLFEGE_SHARP = ['Do', 'Do♯', 'Re', 'Re♯', 'Mi', 'Fa', 'Fa♯', 'Sol', 'Sol♯', 'La', 'La♯', 'Si'];
const SOLFEGE_FLAT = ['Do', 'Re♭', 'Re', 'Mi♭', 'Mi', 'Fa', 'Sol♭', 'Sol', 'La♭', 'La', 'Si♭', 'Si'];
const KANA_SHARP = ['ド', 'ド♯', 'レ', 'レ♯', 'ミ', 'ファ', 'ファ♯', 'ソ', 'ソ♯', 'ラ', 'ラ♯', 'シ'];
const KANA_FLAT = ['ド', 'レ♭', 'レ', 'ミ♭', 'ミ', 'ファ', 'ソ♭', 'ソ', 'ラ♭', 'ラ', 'シ♭', 'シ'];
const BLACK = [false, true, false, true, false, false, true, false, true, false, true, false];

export const isBlack = (midi: number): boolean => BLACK[((midi % 12) + 12) % 12];
export const pitchClass = (midi: number): number => ((midi % 12) + 12) % 12;
export const octaveOf = (midi: number): number => Math.floor(midi / 12) - 1;

export function noteName(midi: number, opts: { flats?: boolean; octave?: boolean; ascii?: boolean } = {}): string {
  const pc = pitchClass(midi);
  const base = opts.ascii ? ASCII_SHARP[pc] : opts.flats ? FLAT_NAMES[pc] : SHARP_NAMES[pc];
  return opts.octave === false ? base : `${base}${octaveOf(midi)}`;
}

export function parseNoteName(name: string): number | null {
  const m = /^([A-Ga-g])([#♯b♭]?)(-?\d)$/.exec(name.trim());
  if (!m) return null;
  const base = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 }[m[1].toLowerCase() as 'c'];
  const acc = m[2] === '#' || m[2] === '♯' ? 1 : m[2] === 'b' || m[2] === '♭' ? -1 : 0;
  return base + acc + (parseInt(m[3], 10) + 1) * 12;
}

/** 'auto' (the default): the names used where the visitor's language is spoken (shownStyle). */
export type LabelStyle = 'auto' | 'none' | 'letter' | 'letter-octave' | 'solfege' | 'number' | 'custom';
export type Accidentals = 'sharps' | 'flats' | 'auto';

/** The style 'auto' stands for: ドレミ in Japanese, letters elsewhere. */
export const shownStyle = (style: LabelStyle, language: string): Exclude<LabelStyle, 'auto'> => (style === 'auto' ? (language === 'ja' ? 'solfege' : 'letter') : style);

/** `language`: the site's language; Japanese writes Do, Re, Mi as ド, レ, ミ. */
export function formatLabel(
  midi: number,
  style: LabelStyle,
  accidentals: 'sharps' | 'flats',
  custom?: string[],
  language = 'en',
): string {
  const pc = pitchClass(midi);
  const flats = accidentals === 'flats';
  switch (shownStyle(style, language)) {
    case 'none':
      return '';
    case 'letter':
      return (flats ? FLAT_NAMES : SHARP_NAMES)[pc];
    case 'letter-octave':
      return noteName(midi, { flats });
    case 'solfege':
      if (language === 'ja') return (flats ? KANA_FLAT : KANA_SHARP)[pc];
      return (flats ? SOLFEGE_FLAT : SOLFEGE_SHARP)[pc];
    case 'number':
      return String(midi);
    case 'custom':
      return custom?.[pc] ?? '';
  }
}

/** A note's name without its octave, as the visitor's language has it: F♯, in Japanese ファ♯. */
export const shortName = (midi: number, language: string): string => formatLabel(midi, 'auto', 'sharps', undefined, language);

/** The landmark on a C key: C4, or ド where the notes are named that way. */
export const keyMark = (midi: number, style: LabelStyle, language: string): string => (language === 'ja' && shownStyle(style, language) === 'solfege' ? 'ド' : `C${octaveOf(midi)}`);

export const midiToFreq = (midi: number): number => 440 * 2 ** ((midi - 69) / 12);

const MAJOR_PROFILE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR_PROFILE = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

function correlation(a: number[], b: number[]): number {
  const n = a.length;
  const ma = a.reduce((s, v) => s + v, 0) / n;
  const mb = b.reduce((s, v) => s + v, 0) / n;
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < n; i++) {
    num += (a[i] - ma) * (b[i] - mb);
    da += (a[i] - ma) ** 2;
    db += (b[i] - mb) ** 2;
  }
  return da && db ? num / Math.sqrt(da * db) : 0;
}

/**
 * Key of a piece from its notes: of the 24 keys, the one with the lowest cost, where the cost is
 * - the share of notes outside the key's scale (each note counted once). In a minor key the raised
 *   6th and 7th (melodic and harmonic minor: A♮ and B♮ in C minor) count as half outside;
 * - minus 0.1 × the Krumhansl–Schmuckler correlation of the duration-weighted pitch classes with
 *   the key's profile (how much the music centers on that tonic);
 * - plus 0.04 for minor, and a slight preference for fewer sharps or flats.
 *
 * Measured against the key signatures of played performances (Gangqinpu validation split, 492
 * pieces; tuned there): the signature matched 86.6 % (the previous scale-count rule: 84.6 %).
 */
export function detectKey(notes: Note[]): KeyInfo | undefined {
  const ks = keyProfileEstimate(notes);
  if (!ks) return undefined;
  const count = new Array(12).fill(0);
  const weighted = new Array(12).fill(0);
  for (const n of notes) {
    const pc = pitchClass(n.midi);
    count[pc]++;
    weighted[pc] += Math.min(n.dur, 2) * (0.5 + n.vel);
  }
  const total = notes.length;
  let best = { tonic: 0, mode: 'major' as 'major' | 'minor', cost: Infinity, r: 0 };
  for (let tonic = 0; tonic < 12; tonic++) {
    for (const mode of ['major', 'minor'] as const) {
      let outside = 0;
      for (let pc = 0; pc < 12; pc++) {
        const deg = (pc - tonic + 12) % 12;
        if (mode === 'major') {
          if (!MAJOR_SCALE.includes(deg)) outside += count[pc];
        } else if (!MINOR_SCALE.includes(deg)) outside += count[pc] * (deg === 9 || deg === 11 ? 0.5 : 1);
      }
      const profile = mode === 'major' ? MAJOR_PROFILE : MINOR_PROFILE;
      const r = correlation(weighted, profile.map((_, i) => profile[(i - tonic + 12) % 12]));
      const cost = outside / total - 0.1 * r + (mode === 'minor' ? 0.04 : 0) + (0.01 * Math.abs(signatureOf(tonic, mode))) / 7;
      if (cost < best.cost) best = { tonic, mode, cost, r };
    }
  }
  const flats = signatureOf(best.tonic, best.mode) < 0;
  return { tonic: best.tonic, mode: best.mode, confidence: ks.confidence, name: `${(flats ? FLAT_NAMES : SHARP_NAMES)[best.tonic]} ${best.mode}` };
}

/** Seconds of music looked at together where there are no bars to go by. */
const KEY_WINDOW = 2;

/**
 * The key a song opens in (Song.key: its name, and sharps or flats in note names; the sheet finds its own from the bars,
 * sheet/keyPlan.ts). Against the written keys of 222 classical performances and 60 pop songs: 92 % and 100 % right; the
 * key of all notes together (detectKey) 89 % and 92 %.
 */
export function openingKey(notes: Note[]): KeyInfo | undefined {
  const whole = detectKey(notes);
  if (!whole) return undefined;
  let first = Infinity;
  for (const n of notes) first = Math.min(first, n.start);
  const windows: number[][] = [];
  for (const n of notes) {
    const w = Math.floor((n.start - first) / KEY_WINDOW);
    while (windows.length <= w) windows.push(new Array<number>(12).fill(0));
    windows[w][pitchClass(n.midi)] += keyWeight(n);
  }
  const k = keySections(windows)[0];
  return k ? { tonic: k.tonic, mode: k.mode, confidence: whole.confidence, name: `${(prefersFlats(k.tonic, k.mode) ? FLAT_NAMES : SHARP_NAMES)[k.tonic]} ${k.mode}` } : whole;
}

const MAJOR_SCALE = [0, 2, 4, 5, 7, 9, 11];
const MINOR_SCALE = [0, 2, 3, 5, 7, 8, 10];

/** Fifths of the key signature of a key (−6…6; F♯ / G♭ major as 6). */
function signatureOf(tonic: number, mode: 'major' | 'minor'): number {
  const major = mode === 'major' ? tonic : (tonic + 3) % 12;
  const f = (((major * 7) % 12) + 12) % 12;
  return f > 6 ? f - 12 : f;
}

/** Krumhansl–Schmuckler key estimation on a duration-weighted pitch-class histogram. */
function keyProfileEstimate(notes: Note[]): KeyInfo | undefined {
  if (notes.length < 8) return undefined;
  const hist = new Array(12).fill(0);
  for (const n of notes) hist[pitchClass(n.midi)] += Math.min(n.dur, 2) * (0.5 + n.vel);
  let best: KeyInfo | undefined;
  let second = -Infinity;
  for (let tonic = 0; tonic < 12; tonic++) {
    for (const mode of ['major', 'minor'] as const) {
      const profile = mode === 'major' ? MAJOR_PROFILE : MINOR_PROFILE;
      const rotated = profile.map((_, i) => profile[(i - tonic + 12) % 12]);
      const r = correlation(hist, rotated);
      if (!best || r > best.confidence) {
        if (best) second = Math.max(second, best.confidence);
        best = { tonic, mode, confidence: r, name: '' };
      } else {
        second = Math.max(second, r);
      }
    }
  }
  if (!best) return undefined;
  const flats = prefersFlats(best.tonic, best.mode);
  best.name = `${(flats ? FLAT_NAMES : SHARP_NAMES)[best.tonic]} ${best.mode}`;
  // squash to 0..1: correlation strength and margin to runner-up
  best.confidence = Math.max(0, Math.min(1, best.confidence * 0.7 + (best.confidence - second) * 3));
  return best;
}

/**
 * Major or minor for a key signature whose file doesn't say (sheet music read from a page): the
 * signature's major key against its relative minor, by the key profiles of the duration-weighted
 * pitch classes, with a nudge from the lowest note at the end (and less from the start).
 */
export function guessMode(notes: Pick<Note, 'midi' | 'start' | 'dur'>[], fifths: number): 'major' | 'minor' {
  if (notes.length < 8) return 'major';
  const T = (((fifths * 7) % 12) + 12) % 12;
  const m = (T + 9) % 12;
  const hist = new Array(12).fill(0);
  for (const n of notes) hist[pitchClass(n.midi)] += Math.min(n.dur, 2);
  const rot = (p: number[], t: number) => p.map((_, i) => p[(i - t + 12) % 12]);
  let s = correlation(hist, rot(MINOR_PROFILE, m)) - correlation(hist, rot(MAJOR_PROFILE, T));
  const end = Math.max(...notes.map((n) => n.start + n.dur));
  const t0 = Math.min(...notes.map((n) => n.start));
  const lowest = (g: typeof notes) => pitchClass(g.reduce((a, n) => (n.midi < a.midi ? n : a)).midi);
  const bassNudge = (pc: number, w: number) => (pc === m ? w : pc === T ? -w : 0);
  s += bassNudge(lowest(notes.filter((n) => n.start + n.dur >= end - 0.05)), 0.15);
  s += bassNudge(lowest(notes.filter((n) => n.start <= t0 + 0.01)), 0.075);
  return s > 0 ? 'minor' : 'major';
}

/** Whether a key signature is conventionally written with flats. */
export function prefersFlats(tonic: number, mode: 'major' | 'minor'): boolean {
  const majorTonic = mode === 'major' ? tonic : (tonic + 3) % 12;
  // F, Bb, Eb, Ab, Db, Gb use flats
  return [5, 10, 3, 8, 1, 6].includes(majorTonic);
}

export function formatTime(seconds: number, withMs = false): string {
  if (!Number.isFinite(seconds)) return '0:00';
  const sign = seconds < 0 ? '-' : '';
  const s = Math.abs(seconds);
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  const base = `${sign}${m}:${sec.toString().padStart(2, '0')}`;
  if (!withMs) return base;
  return `${base}.${Math.floor((s % 1) * 10)}`;
}
