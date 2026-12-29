/**
 * The guitar model's input feature: log-magnitude constant-Q spectrogram, 36 bins per octave from E1
 * (288 bins, up to ~10.5 kHz), 22.05 kHz, hop 256 (11.6 ms), scaled to [0, 1] per recording (0 = 80 dB
 * below the loudest bin) and rounded to float16 like the Python feature.
 *
 * Ported to TypeScript from Guitab's browser version (docs/js/dsp.js, commit b2537dc), which matches
 * guitab/audio.py compute_cqt (librosa.cqt + amplitude_to_db) byte for byte on 22.05 kHz audio; the
 * constants (one octave's sparse CQT filter basis, the filter lengths and an FIR filter matching
 * librosa's soxr_hq 2:1 resampler) are Guitab's assets/dsp.json, cut down to what this needs
 * (cqtConstants.json).
 *
 * Guitab: Copyright (c) 2026 Daniele Morotti, MIT License (LICENSE-guitab.txt next to this file).
 * Changes for Piano2Vision: TypeScript; less memory (octaves written straight into one Float32 array,
 * the dB scaling in place, the halving filter without a full-length buffer); a cancel check.
 */
import constants from './cqtConstants.json';

export interface CqtConstants {
  sr: number;
  hop: number;
  n_bins: number;
  bins_per_octave: number;
  cqt: { n_fft: number; rows: number[]; cols: number[]; re: number[]; im: number[]; lengths: number[] };
  halving: { taps: number[] };
}

export const CQT: CqtConstants = constants as CqtConstants;
export const CQT_SR = CQT.sr;
export const CQT_HOP = CQT.hop;
export const CQT_BINS = CQT.n_bins;
/** frames per second of the feature (and of the model's outputs) */
export const CQT_FPS = CQT_SR / CQT_HOP;

/** In-place radix-2 complex FFT of a fixed power-of-two size. */
export class FFT {
  private rev: Uint32Array;
  private cos: Float64Array;
  private sin: Float64Array;
  constructor(readonly n: number) {
    this.rev = new Uint32Array(n);
    const bits = Math.log2(n);
    for (let i = 0; i < n; i++) {
      let r = 0;
      for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
      this.rev[i] = r;
    }
    this.cos = new Float64Array(n / 2);
    this.sin = new Float64Array(n / 2);
    for (let i = 0; i < n / 2; i++) {
      this.cos[i] = Math.cos((2 * Math.PI * i) / n);
      this.sin[i] = -Math.sin((2 * Math.PI * i) / n);
    }
  }

  forward(re: Float64Array, im: Float64Array): void {
    const n = this.n;
    const rev = this.rev;
    for (let i = 0; i < n; i++) {
      const j = rev[i];
      if (j > i) {
        let t = re[i];
        re[i] = re[j];
        re[j] = t;
        t = im[i];
        im[i] = im[j];
        im[j] = t;
      }
    }
    for (let size = 2; size <= n; size <<= 1) {
      const half = size >> 1;
      const step = n / size;
      for (let start = 0; start < n; start += size) {
        for (let k = 0; k < half; k++) {
          const wr = this.cos[k * step];
          const wi = this.sin[k * step];
          const a = start + k;
          const b = a + half;
          const xr = re[b] * wr - im[b] * wi;
          const xi = re[b] * wi + im[b] * wr;
          re[b] = re[a] - xr;
          im[b] = im[a] - xi;
          re[a] += xr;
          im[a] += xi;
        }
      }
    }
  }

  inverse(re: Float64Array, im: Float64Array): void {
    for (let i = 0; i < this.n; i++) im[i] = -im[i];
    this.forward(re, im);
    for (let i = 0; i < this.n; i++) {
      re[i] /= this.n;
      im[i] = -im[i] / this.n;
    }
  }
}

/**
 * Zero-phase FIR low-pass (matching librosa's soxr_hq 2:1 resampler), then every other sample, times
 * sqrt(2) (librosa.resample(..., scale=True)). Overlap-add FFT convolution in blocks, written straight
 * into the half-length output (no full-length buffer: the same sums as accumulating one).
 */
function halve(y: ArrayLike<number>, taps: readonly number[]): Float64Array {
  const L = taps.length;
  const delay = (L - 1) / 2;
  const nfft = 1 << 15;
  const block = nfft - L + 1;
  const fft = new FFT(nfft);
  const hr = new Float64Array(nfft);
  const hi = new Float64Array(nfft);
  hr.set(taps);
  fft.forward(hr, hi);
  const out = new Float64Array(Math.ceil(y.length / 2));
  const re = new Float64Array(nfft);
  const im = new Float64Array(nfft);
  // what earlier blocks added to the first L - 1 positions of this one
  const tail = new Float64Array(L - 1);
  for (let start = 0; start < y.length; start += block) {
    re.fill(0);
    im.fill(0);
    const len = Math.min(block, y.length - start);
    for (let i = 0; i < len; i++) re[i] = y[start + i];
    fft.forward(re, im);
    for (let k = 0; k < nfft; k++) {
      const r = re[k] * hr[k] - im[k] * hi[k];
      im[k] = re[k] * hi[k] + im[k] * hr[k];
      re[k] = r;
    }
    fft.inverse(re, im);
    for (let i = 0; i < L - 1; i++) re[i] += tail[i];
    const last = start + block >= y.length;
    // positions before the next block's start get nothing more (the last block: all it reaches)
    const final = last ? len + L - 1 : block;
    for (let i = 0; i < final; i++) {
      const p = start + i - delay;
      if (p >= 0 && (p & 1) === 0 && p >> 1 < out.length) out[p >> 1] = re[i] * Math.SQRT2;
    }
    if (!last) for (let i = 0; i < L - 1; i++) tail[i] = re[block + i];
  }
  return out;
}

/** Round to the nearest float16 value (the Python feature is stored as float16). */
export function toHalf(x: number): number {
  if (x === 0) return 0;
  const a = Math.abs(x);
  const e = Math.max(Math.floor(Math.log2(a)), -14);
  const step = Math.pow(2, e - 10);
  let q = a / step;
  const f = Math.floor(q);
  const d = q - f;
  q = d > 0.5 || (d === 0.5 && f % 2 === 1) ? f + 1 : f;
  return Math.sign(x) * q * step;
}

/**
 * How loud is "full scale" for the feature. 'global': guitab.audio.compute_cqt's own scale, one
 * reference for the whole recording (the loudest bin), as the models were trained. 'agc': a slow
 * automatic gain (day 14 of the training, "X1"): the reference follows the music's level over a few
 * seconds, so a quiet part after a loud one is not heard 20 dB too quiet; never turned up more than
 * 40 dB over the whole-recording scale. Measured on the check sets for both models: a part turned down
 * 20 dB got back +0.03 notes F1 / +0.03 string+fret; normal clips unchanged.
 */
export type Loudness = 'global' | 'agc';

/** the slow automatic gain's settings (training day 14, config_day14.json: cap_db, agc_half_frames, agc_smooth_frames) */
export const AGC = { capDb: 40, half: 216, smooth: 108 } as const;

export interface CqtMagnitudes {
  /** |CQT|, T × 288 frame-major (before the dB step) */
  data: Float32Array;
  frames: number;
  /** the largest magnitude */
  max: number;
}

/**
 * guitab.audio.compute_cqt for mono 22.05 kHz audio: { data: T × 288 frame-major, frames: T }.
 * `progress` gets 0..1 per octave; `aborted` is checked between octaves. `loudness`: see Loudness.
 *
 * Memory: each octave is written straight into the one Float32 result (T × 288, 4.6 MB per minute of
 * audio) and the dB scaling is done in place; besides the caller's audio, only the current octave's
 * half-rate signal is kept (float64, 4 bytes per input sample at most). Measured in Node on a 10-minute
 * input: peak +161 MB (+304 MB before this layout); the result differs from the earlier layout in 0.016 %
 * of the values, by one float16 step (rounding of the float32 intermediate).
 */
export function cqtFeature(
  y: Float32Array,
  progress: (f: number) => void = () => {},
  aborted: () => boolean = () => false,
  dsp: CqtConstants = CQT,
  loudness: Loudness = 'global',
): { data: Float32Array; frames: number } {
  return cqtScale(cqtMagnitudes(y, progress, aborted, dsp), loudness, dsp.n_bins);
}

/** The CQT magnitudes (compute_cqt before its dB step). */
export function cqtMagnitudes(
  y: Float32Array,
  progress: (f: number) => void = () => {},
  aborted: () => boolean = () => false,
  dsp: CqtConstants = CQT,
): CqtMagnitudes {
  const { n_fft: nfft, rows, cols, re: bre, im: bim, lengths } = dsp.cqt;
  const bpo = dsp.bins_per_octave;
  const nBins = dsp.n_bins;
  const octaves = nBins / bpo;
  // frames: the fewest any octave has (each octave halves the signal and the hop)
  let T = Infinity;
  for (let k = 0, len = y.length, hop = dsp.hop; k < octaves; k++) {
    T = Math.min(T, 1 + Math.floor(len / hop));
    len = Math.ceil(len / 2);
    hop /= 2;
  }
  const c = new Float32Array(T * nBins);
  const fft = new FFT(nfft);
  const re = new Float64Array(nfft);
  const im = new Float64Array(nfft);
  const accR = new Float64Array(bpo);
  const accI = new Float64Array(bpo);
  const norm = new Float64Array(bpo);
  let sig: ArrayLike<number> = y;
  let hop = dsp.hop;
  let max = 0;
  for (let k = 0; k < octaves; k++) {
    if (aborted()) throw new DOMException('Canceled', 'AbortError');
    const base = (octaves - 1 - k) * bpo;
    const scale = Math.sqrt(2 ** k);
    for (let r = 0; r < bpo; r++) norm[r] = Math.sqrt(lengths[base + r]);
    const half = nfft / 2;
    const n = sig.length;
    for (let t = 0; t < T; t++) {
      const s0 = t * hop - half;
      for (let i = 0; i < nfft; i++) {
        const j = s0 + i;
        re[i] = j >= 0 && j < n ? sig[j] : 0;
        im[i] = 0;
      }
      fft.forward(re, im);
      accR.fill(0);
      accI.fill(0);
      for (let z = 0; z < rows.length; z++) {
        const r = rows[z];
        const cc = cols[z];
        accR[r] += bre[z] * re[cc] - bim[z] * im[cc];
        accI[r] += bre[z] * im[cc] + bim[z] * re[cc];
      }
      const o = t * nBins + base;
      for (let r = 0; r < bpo; r++) {
        const v = (Math.hypot(accR[r], accI[r]) * scale) / norm[r];
        c[o + r] = v;
        if (v > max) max = v;
      }
    }
    progress((k + 1) / octaves);
    if (k < octaves - 1) {
      sig = halve(sig, dsp.halving.taps);
      hop /= 2;
    }
  }
  sig = new Float64Array(0);
  return { data: c, frames: T, max };
}

/** The per-frame reference of the slow automatic gain (Loudness 'agc'), as training day 14 measured it. */
export function agcReference(m: CqtMagnitudes, nBins: number = CQT.n_bins): Float64Array {
  const T = m.frames;
  const c = m.data;
  const peak = new Float64Array(T);
  for (let t = 0; t < T; t++) {
    let v = 0;
    for (let f = 0, o = t * nBins; f < nBins; f++) if (c[o + f] > v) v = c[o + f];
    peak[t] = v;
  }
  // g[t]: the loudest frame within ±half frames (a sliding maximum, O(T))
  const g = new Float64Array(T);
  const dq = new Int32Array(T);
  let head = 0;
  let tail = 0;
  for (let t = 0, j = 0; t < T; t++) {
    const hi = Math.min(T - 1, t + AGC.half);
    for (; j <= hi; j++) {
      while (tail > head && peak[dq[tail - 1]] <= peak[j]) tail--;
      dq[tail++] = j;
    }
    while (dq[head] < t - AGC.half) head++;
    g[t] = peak[dq[head]];
  }
  // r[t]: the mean of g over ±smooth frames (the frames that exist)
  const cs = new Float64Array(T + 1);
  for (let t = 0; t < T; t++) cs[t + 1] = cs[t] + g[t];
  const floor = m.max * Math.pow(10, -AGC.capDb / 20);
  const ref = new Float64Array(T);
  for (let t = 0; t < T; t++) {
    const lo = Math.max(0, t - AGC.smooth);
    const hi = Math.min(T, t + AGC.smooth + 1);
    ref[t] = Math.max((cs[hi] - cs[lo]) / (hi - lo), floor) + 1e-9;
  }
  return ref;
}

/** The magnitudes in dB, scaled to [0, 1] and rounded to float16 like the Python feature (in place). */
export function cqtScale(m: CqtMagnitudes, loudness: Loudness = 'global', nBins: number = CQT.n_bins): { data: Float32Array; frames: number } {
  const c = m.data;
  const amin = 1e-5;
  if (loudness === 'agc') {
    // v = clip((20 log10(max(amin, c)) - 20 log10(max(amin, ref[t])) + 80) / 80, 0, 1)
    const ref = agcReference(m, nBins);
    for (let t = 0; t < m.frames; t++) {
      const r = 20 * Math.log10(Math.max(amin, ref[t]));
      for (let f = 0, o = t * nBins; f < nBins; f++) {
        const v = (20 * Math.log10(Math.max(amin, c[o + f])) - r + 80) / 80;
        c[o + f] = toHalf(v < 0 ? 0 : v > 1 ? 1 : v);
      }
    }
    return { data: c, frames: m.frames };
  }
  // librosa.amplitude_to_db(c, ref=max + 1e-9, top_db=80), then (db + 80) / 80, float16-rounded
  const ref = 20 * Math.log10(Math.max(amin, m.max + 1e-9));
  let top = -Infinity;
  for (let i = 0; i < c.length; i++) {
    const db = 20 * Math.log10(Math.max(amin, c[i])) - ref;
    c[i] = db;
    if (db > top) top = db;
  }
  const floor = top - 80;
  for (let i = 0; i < c.length; i++) c[i] = toHalf((Math.max(c[i], floor) + 80) / 80);
  return { data: c, frames: m.frames };
}
