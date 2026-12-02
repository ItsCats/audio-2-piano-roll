/**
 * Automatic tuning correction for the guitar transcription. Real recordings are often a little sharp
 * or flat (a guitar tuned by ear, A = 432 Hz, a capo not quite straight), and the tab model reads that
 * badly: training day 14 measured a guitar 20 cents flat losing 0.076 string+fret F1 on the check sets,
 * 30 cents 0.153. So before the model hears the recording, its tuning is measured from the spectrogram
 * and, when it is off by more than a few cents, the audio is resampled into tune (the note times are
 * mapped back afterwards).
 *
 * The measurement: every strong spectral peak of the CQT (3 bins per semitone, bin 0 = E1 at A = 440 Hz)
 * is placed between its bins (a parabola through the log magnitudes) and its distance to the nearest
 * equal-tempered semitone (-50..+50 cents) goes into a magnitude-weighted circular mean (so +49 and -49
 * cents agree). A tuning a whole semitone or more down (E flat tuning, drop tunings) reads as in tune,
 * which is right: those are played as other pitches, not mistuned ones.
 */
import { CQT, CQT_BINS, type CqtMagnitudes } from './cqt';

/**
 * The tuning the models know best (cents from A = 440): their training audio leans a little sharp
 * (measured with estimateTuning: GuitarSet ~+8, the EGFxSet notes of the generated clips ~+6), and on
 * training day 14 +10 cents cost nothing while -10 cents cost 0.024 notes F1. A recording is moved here.
 */
export const TUNE_TARGET_CENTS = 5;
/** closer to the target than this (cents) is left alone (normal recordings, a little sharp or flat) */
export const TUNE_MIN_CENTS = 10;
/** the most it corrects (cents): beyond half a semitone the nearest note is the other one */
export const TUNE_MAX_CENTS = 50;
/** the circular mean's length (0..1) needed to trust the estimate (noise or a drum loop gives ~0) */
export const TUNE_MIN_STRENGTH = 0.35;
/** peaks used per frame: within this many dB of the frame's loudest bin, and above this many dB below the recording's */
const PEAK_DB = 24;
const FLOOR_DB = 50;

export interface TuningEstimate {
  /** how far the recording is from A = 440 equal temperament, in cents (+: sharp) */
  cents: number;
  /** agreement of the peaks, 0..1 */
  strength: number;
  /** peaks used */
  peaks: number;
}

/** The recording's tuning offset from its CQT magnitudes. */
export function estimateTuning(m: CqtMagnitudes, nBins: number = CQT_BINS, binsPerOctave: number = CQT.bins_per_octave): TuningEstimate {
  const c = m.data;
  const centsPerBin = 1200 / binsPerOctave;
  const floor = m.max * Math.pow(10, -FLOOR_DB / 20);
  const near = Math.pow(10, -PEAK_DB / 20);
  let sc = 0;
  let ss = 0;
  let sw = 0;
  let peaks = 0;
  for (let t = 0; t < m.frames; t += 2) {
    const o = t * nBins;
    let top = 0;
    for (let b = 0; b < nBins; b++) if (c[o + b] > top) top = c[o + b];
    const thr = Math.max(floor, top * near);
    if (top <= floor) continue;
    for (let b = 1; b < nBins - 1; b++) {
      const v = c[o + b];
      if (v < thr || v < c[o + b - 1] || v <= c[o + b + 1]) continue;
      const a = Math.log(Math.max(1e-12, c[o + b - 1]));
      const k = Math.log(v);
      const g = Math.log(Math.max(1e-12, c[o + b + 1]));
      const den = a - 2 * k + g;
      const d = den < 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (a - g)) / den)) : 0;
      const cents = (b + d) * centsPerBin;
      const dev = ((((cents % 100) + 150) % 100) + 100) % 100 - 50;
      const ang = (2 * Math.PI * dev) / 100;
      sc += v * Math.cos(ang);
      ss += v * Math.sin(ang);
      sw += v;
      peaks++;
    }
  }
  if (!sw) return { cents: 0, strength: 0, peaks: 0 };
  return { cents: (Math.atan2(ss, sc) * 100) / (2 * Math.PI), strength: Math.hypot(sc, ss) / sw, peaks };
}

/** The correction to apply (cents to take away), or 0 when the recording is close enough or the estimate is unsure. */
export function tuningCorrection(e: TuningEstimate): number {
  const off = e.cents - TUNE_TARGET_CENTS;
  if (e.strength < TUNE_MIN_STRENGTH || Math.abs(off) < TUNE_MIN_CENTS) return 0;
  return Math.max(-TUNE_MAX_CENTS, Math.min(TUNE_MAX_CENTS, off));
}

/**
 * The audio played `rate` times longer (rate > 1: lower pitch), i.e. every frequency divided by `rate`:
 * windowed-sinc interpolation (Lanczos, 8 lobes). A time t in the result is t / rate in the original.
 * Raising the pitch by more than about a semitone (rate < 0.95: a tuning or capo move, retune.ts) also
 * filters out what would land above Nyquist (the kernel stretched by 1 / rate); the small moves of the
 * tuning correction keep the plain kernel (the training kits copy it exactly).
 */
export function resampleBy(y: Float32Array, rate: number): Float32Array {
  const A = 8;
  const n = Math.max(1, Math.round(y.length * rate));
  const out = new Float32Array(n);
  const aa = rate < 0.95;
  // cutoff: the lower of the two Nyquists (in input samples, a kernel `1 / rate` times wider)
  const scale = aa ? rate : 1;
  const half = aa ? Math.ceil(A / rate) : A;
  for (let i = 0; i < n; i++) {
    const x = i / rate;
    const x0 = Math.floor(x);
    let acc = 0;
    let wsum = 0;
    for (let j = x0 - half + 1; j <= x0 + half; j++) {
      if (j < 0 || j >= y.length) continue;
      const d = (x - j) * scale;
      if (Math.abs(d) >= A) continue;
      let w: number;
      if (d === 0) w = 1;
      else {
        const pd = Math.PI * d;
        w = (A * Math.sin(pd) * Math.sin(pd / A)) / (pd * pd);
      }
      acc += y[j] * w;
      wsum += w;
    }
    out[i] = wsum ? acc / wsum : 0;
  }
  return out;
}

/**
 * Evidence that the guitar is tuned below standard: the share of frames whose lowest strong note (a peak
 * with its octave above it, so not a hum or a rumble) is under the standard low E (MIDI 36..39), and the
 * most common such pitch. A standard-tuned guitar alone gives ~0; a half-step-down or drop tuning gives
 * a clear share on songs that use the low string. Measured on the recording before any move.
 */
export function lowNoteEvidence(m: CqtMagnitudes, nBins: number = CQT_BINS): { share: number; midi: number | null } {
  const c = m.data;
  // bin 0 is E1 (MIDI 28), 3 bins per semitone
  const binOf = (midi: number) => (midi - 28) * 3;
  const floor = m.max * Math.pow(10, -45 / 20);
  let frames = 0;
  let below = 0;
  const count = new Map<number, number>();
  for (let t = 0; t < m.frames; t += 2) {
    const o = t * nBins;
    let top = 0;
    for (let b = binOf(34); b < binOf(60); b++) if (c[o + b] > top) top = c[o + b];
    if (top <= floor) continue;
    // the lowest semitone (MIDI 34..55) with a peak within 25 dB of the frame's loudest low bin and its octave present
    for (let midi = 34; midi <= 55; midi++) {
      const b = binOf(midi);
      const v = Math.max(c[o + b - 1], c[o + b], c[o + b + 1]);
      if (v < top * Math.pow(10, -25 / 20) || v < floor) continue;
      // a real peak: 6 dB over the semitones either side (a note's attack is flat across the bins)
      if (v < c[o + b - 2] || v < c[o + b + 2] || v < 2 * Math.max(c[o + b - 3], c[o + b + 3])) continue;
      const oct = Math.max(c[o + b + 35], c[o + b + 36], c[o + b + 37]);
      if (oct < v * Math.pow(10, -30 / 20)) continue;
      frames++;
      if (midi >= 36 && midi <= 39) {
        below++;
        count.set(midi, (count.get(midi) ?? 0) + 1);
      }
      break;
    }
  }
  let midi: number | null = null;
  let most = 0;
  for (const [k, v] of count) if (v > most) [midi, most] = [k, v];
  return { share: frames ? below / frames : 0, midi };
}

/** a recording whose low energy (bandEvidence `low`) reaches this sounds like a full band */
export const BAND_LOW_DB = -15;

/**
 * Evidence of a bass guitar or a kick drum, i.e. of a full song imported as "Guitar only": energy below
 * the lowest note any guitar tuning here plays (under B1, MIDI 35), after taking away each low bin's
 * steady level (mains hum, rumble). `low`: the 75th percentile, over the loud frames, of that energy
 * against the rest (dB). Measured 2026-12-01: 126 guitar-only clips (acoustic and electric, clean and
 * 56 of them through heavy distortion, whose power chords add tones an octave under the root) reach at
 * most -18.1 dB; two band mixes and their accompaniment stems -11.1..-12.0 dB. Only two songs: so the
 * result is a tip, never a change to the import.
 */
export function bandEvidence(m: CqtMagnitudes, nBins: number = CQT_BINS): { low: number; likely: boolean } {
  const c = m.data;
  const split = (35 - 28) * 3;
  const energy = new Float32Array(Math.ceil(m.frames / 2));
  let emax = 0;
  for (let t = 0, k = 0; t < m.frames; t += 2, k++) {
    const o = t * nBins;
    let e = 0;
    for (let b = 0; b < nBins; b++) e += c[o + b] * c[o + b];
    energy[k] = e;
    if (e > emax) emax = e;
  }
  const loud: number[] = [];
  for (let t = 0, k = 0; t < m.frames; t += 2, k++) if (emax && energy[k] >= emax * 1e-3) loud.push(t);
  if (loud.length < 20) return { low: -Infinity, likely: false };
  // the steady part of each low bin (mains hum, rumble): its median over the loud frames, taken away
  const steady = new Float32Array(split);
  const col = new Float32Array(loud.length);
  for (let b = 0; b < split; b++) {
    loud.forEach((t, i) => (col[i] = c[t * nBins + b]));
    col.sort();
    steady[b] = col[col.length >> 1];
  }
  const lows: number[] = [];
  for (const t of loud) {
    const o = t * nBins;
    let lo = 0;
    let hi = 0;
    for (let b = 0; b < nBins; b++) {
      if (b < split) {
        const v = Math.max(0, c[o + b] - steady[b]);
        lo += v * v;
      } else hi += c[o + b] * c[o + b];
    }
    lows.push(10 * Math.log10((lo + 1e-20) / (hi + 1e-20)));
  }
  lows.sort((a, b) => a - b);
  const low = lows[Math.floor(lows.length * 0.75)];
  return { low, likely: low >= BAND_LOW_DB };
}
