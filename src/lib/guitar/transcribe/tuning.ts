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
 */
export function resampleBy(y: Float32Array, rate: number): Float32Array {
  const A = 8;
  const n = Math.max(1, Math.round(y.length * rate));
  const out = new Float32Array(n);
  // lowering a frequency needs no filter; raising it (rate < 1) by at most 3 % keeps the content far below Nyquist in practice
  for (let i = 0; i < n; i++) {
    const x = i / rate;
    const x0 = Math.floor(x);
    let acc = 0;
    let wsum = 0;
    for (let j = x0 - A + 1; j <= x0 + A; j++) {
      if (j < 0 || j >= y.length) continue;
      const d = x - j;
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
