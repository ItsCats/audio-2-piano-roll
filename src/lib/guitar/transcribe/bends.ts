/**
 * Bends: a string pushed sideways so its note rises (a "half" bend one semitone, a "full" bend two).
 * The tab model only knows frets, so a bent note comes out as its starting fret, or as a chain of
 * notes on the same string (7, 8, 9) where the fret seemed to change without a new pick. Here each
 * note's pitch is followed in the spectrogram (the CQT magnitudes the model heard, 3 bins per
 * semitone, the peak placed between bins by a parabola, using the note's first three harmonics), and a
 * note is marked as bent when its pitch rises by about a semitone or more and stays there.
 *
 * What tells a bend from a slide or a hammer-on: a fretted string can only sound whole semitones (the
 * fret wires), so a slide or a hammer-on jumps from one semitone to the next, while a bend glides
 * through the pitches in between. A rise counts only with at least BEND_GLIDE_FRAMES frames between two
 * semitones. A chain of notes the bend was cut into is merged back into its first note.
 */
import type { CqtMagnitudes } from './cqt';
import { CQT_BINS } from './cqt';
import type { RawGuitarNote } from './decode';
import { FPS } from './decode';

export interface NoteBend {
  /** semitones the note rises: 1 (half), 2 (full) or 3 */
  amount: number;
  /** seconds after the note's start when the rise begins */
  at: number;
  /** seconds after the note's start when it comes back down (released), if it does */
  release?: number;
}

/** a rise must reach this many semitones above the note's start ... */
const RISE = 0.75;
/** ... for this many frames (about 58 ms) */
const HOLD_FRAMES = 5;
/** frames of the rise between two semitones (a glide, not a jump) */
export const BEND_GLIDE_FRAMES = 3;
/**
 * Bends are looked for on the four highest strings (D, G, B, high e) from D3 up: on 22 real recordings
 * (2,427 notes, 2026-12-01) 7 of the 9 bends found were on the two wound low strings at MIDI 46..48,
 * where the long low-frequency analysis windows smear the pitch and real bends are rare.
 */
const BEND_STRINGS = 4;
const BEND_MIN_PITCH = 50;
/** the largest bend looked for (semitones) */
const MAX_BEND = 3;
const BPS = 3;
/** CQT bin of a pitch (bin 0 = E1, MIDI 28) */
const binOf = (midi: number) => (midi - 28) * BPS;
/** the harmonics followed, as semitones over the note */
const HARMONICS = [0, 12, 12 * Math.log2(3)];

type Sounding = { pitch: number; onset: number; offset: number };

/**
 * The note's pitch in frame t, as semitones over `pitch` (fractional), from the harmonics `use`; null
 * when no harmonic has a clear peak in its window.
 */
function offsetAt(c: Float32Array, nBins: number, t: number, pitch: number, use: readonly number[]): number | null {
  const o = t * nBins;
  let best: { dev: number; w: number } | null = null;
  const devs: { dev: number; w: number }[] = [];
  for (const h of use) {
    const hb = binOf(pitch + h);
    const lo = Math.max(1, Math.floor(hb - 2));
    const hi = Math.min(nBins - 2, Math.ceil(hb + BPS * (MAX_BEND + 0.4)));
    if (hi <= lo) continue;
    let k = lo;
    for (let b = lo + 1; b <= hi; b++) if (c[o + b] > c[o + k]) k = b;
    const v = c[o + k];
    if (!(v > 0) || v < c[o + k - 1] || v < c[o + k + 1]) continue;
    const a = Math.log(Math.max(1e-12, c[o + k - 1]));
    const m = Math.log(v);
    const g = Math.log(Math.max(1e-12, c[o + k + 1]));
    const den = a - 2 * m + g;
    const d = den < 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (a - g)) / den)) : 0;
    const dev = (k + d - hb) / BPS;
    devs.push({ dev, w: v });
    if (!best || v > best.w) best = { dev, w: v };
  }
  if (!best) return null;
  // the harmonics that agree with the strongest one
  let sw = 0;
  let sd = 0;
  for (const x of devs) {
    if (Math.abs(x.dev - best.dev) > 0.3) continue;
    sw += x.w;
    sd += x.w * x.dev;
  }
  return sd / sw;
}

/** The harmonics of a note no other sounding note's harmonics fall near (their peaks would pull the reading). */
function freeHarmonics(pitch: number, others: readonly Sounding[]): number[] {
  return HARMONICS.filter((h) => {
    const p = pitch + h;
    return others.every((q) => HARMONICS.every((g) => q.pitch + g < p - 0.7 || q.pitch + g > p + MAX_BEND + 0.4));
  });
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[s.length >> 1];
};

/**
 * The bend of a note heard from frame `a` to frame `b` (exclusive) at `pitch`, or null. `others`: the
 * other notes sounding at the same time.
 */
export function measureBend(m: CqtMagnitudes, pitch: number, a: number, b: number, others: readonly Sounding[], nBins: number = CQT_BINS): NoteBend | null {
  const start = Math.max(0, a + 1);
  const end = Math.min(m.frames, b);
  if (end - start < HOLD_FRAMES + 4) return null;
  const use = freeHarmonics(pitch, others);
  if (!use.length) return null;
  const raw: (number | null)[] = [];
  for (let t = start; t < end; t++) raw.push(offsetAt(m.data, nBins, t, pitch, use));
  // a median of three against single-frame slips
  const dev = raw.map((x, i) => {
    const w = [raw[i - 1], x, raw[i + 1]].filter((y): y is number => y !== null && y !== undefined);
    return w.length >= 2 ? median(w) : x;
  });
  const first = dev.slice(0, 4).filter((x): x is number => x !== null);
  if (first.length < 2) return null;
  const s = median(first);
  // the note starts at its own pitch (a pre-bent note is written at the pitch it sounds)
  if (Math.abs(s) > 0.4) return null;
  // the first run of HOLD_FRAMES frames (one missing allowed) at least RISE over the start
  let runStart = -1;
  let runEnd = -1;
  for (let i = 0; i < dev.length && runStart < 0; i++) {
    if (dev[i] === null || dev[i]! < s + RISE) continue;
    let j = i;
    let miss = 0;
    while (j < dev.length && (dev[j] === null ? ++miss <= 1 : dev[j]! >= s + RISE)) j++;
    if (j - i >= HOLD_FRAMES) [runStart, runEnd] = [i, j];
    else i = j;
  }
  if (runStart < 0) return null;
  const held = dev.slice(runStart, runEnd).filter((x): x is number => x !== null);
  const amount = Math.round(median(held) - s);
  if (amount < 1 || amount > MAX_BEND) return null;
  // the rise: from the last frame near the start pitch to the run; a glide has frames in between
  let riseFrom = runStart;
  while (riseFrom > 0 && (dev[riseFrom - 1] === null || dev[riseFrom - 1]! > s + 0.25)) riseFrom--;
  let glide = 0;
  for (let i = riseFrom; i < runStart + 2 && i < raw.length; i++) {
    const x = raw[i];
    if (x === null) continue;
    const f = x - s - Math.floor(x - s);
    if (x - s > 0.2 && x - s < amount + 0.2 && f >= 0.25 && f <= 0.75) glide++;
  }
  if (glide < BEND_GLIDE_FRAMES) return null;
  const bend: NoteBend = { amount, at: Math.round(((start + riseFrom - a) / FPS) * 1000) / 1000 };
  // released: back near the start pitch for 3 frames after the run
  for (let i = runEnd; i + 2 < dev.length; i++) {
    if ([dev[i], dev[i + 1], dev[i + 2]].every((x) => x !== null && x <= s + 0.35)) {
      bend.release = Math.round(((start + i - a) / FPS) * 1000) / 1000;
      break;
    }
  }
  return bend;
}

/**
 * The notes with their bends marked (`bend` on RawGuitarNote), chains a bend was cut into merged into
 * their first note. Times in the frames of `m` (the recording the model heard).
 */
export function markBends(notes: readonly RawGuitarNote[], m: CqtMagnitudes, nBins: number = CQT_BINS): RawGuitarNote[] {
  const sorted = [...notes].sort((x, y) => x.onset - y.onset || x.string - y.string);
  const gone = new Set<RawGuitarNote>();
  const out: RawGuitarNote[] = [];
  const near = 1.5 / FPS;
  for (let i = 0; i < sorted.length; i++) {
    const n = sorted[i];
    if (gone.has(n)) continue;
    if (n.string > BEND_STRINGS || n.pitch < BEND_MIN_PITCH) {
      out.push(n);
      continue;
    }
    // the chain: the notes that follow on the same string without a gap, within a bend above it
    const chain = [n];
    for (let j = i + 1; j < sorted.length; j++) {
      const q = sorted[j];
      const last = chain[chain.length - 1];
      if (q.onset > last.offset + near) break;
      if (q.string !== n.string || gone.has(q)) continue;
      if (q.pitch < n.pitch || q.pitch > n.pitch + MAX_BEND || Math.abs(q.onset - last.offset) > near) break;
      chain.push(q);
    }
    const onset = n.onset;
    const offset = chain[chain.length - 1].offset;
    const others = sorted.filter((q) => q.string !== n.string && q.onset < offset && q.offset > onset);
    const bend = measureBend(m, n.pitch, Math.round(onset * FPS), Math.round(offset * FPS), others, nBins);
    if (!bend) {
      out.push(n);
      continue;
    }
    // the chain's notes within the bend (its glide, the bent pitch, the release) merge into the first
    let k = 1;
    while (k < chain.length && chain[k].pitch >= n.pitch && chain[k].pitch <= n.pitch + bend.amount) k++;
    for (const q of chain.slice(1, k)) gone.add(q);
    const end = chain[k - 1].offset;
    if (bend.release !== undefined && bend.release >= end - onset) delete bend.release;
    out.push({ ...n, offset: end, bend });
  }
  return out;
}
