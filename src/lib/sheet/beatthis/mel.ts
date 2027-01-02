/**
 * Sound → input of the beat model "Beat This!" (public/models/beatthis/README.md): 50 frames per second of 128 mel
 * bands, log(1 + 1000 × magnitude), as torchaudio's MelSpectrogram makes them (22.05 kHz mono, FFT 1024, hop 441,
 * Hann window, centered with reflection, divided by √1024, slaney mel bands from 30 to 11,000 Hz).
 */
import { RealFFT, reflectIndex } from '../../separation/dsp';

export const BEAT_RATE = 22050;
export const MEL_BANDS = 128;
const N_FFT = 1024;
const HOP = 441;
const [F_MIN, F_MAX] = [30, 11000];
const LOG_GAIN = 1000;

/** Hz → mel and back, slaney style: linear below 1 kHz, logarithmic above. */
const STEP = 200 / 3;
const LOG_STEP = Math.log(6.4) / 27;
const toMel = (hz: number): number => (hz < 1000 ? hz / STEP : 15 + Math.log(hz / 1000) / LOG_STEP);
const toHz = (mel: number): number => (mel < 15 ? mel * STEP : 1000 * Math.exp(LOG_STEP * (mel - 15)));

interface Band {
  from: number;
  weights: Float64Array;
}

let bands: Band[] | null = null;
function melBands(): Band[] {
  if (bands) return bands;
  const [a, b] = [toMel(F_MIN), toMel(F_MAX)];
  const edges = Array.from({ length: MEL_BANDS + 2 }, (_, i) => toHz(a + ((b - a) * i) / (MEL_BANDS + 1)));
  const binHz = BEAT_RATE / N_FFT;
  bands = Array.from({ length: MEL_BANDS }, (_, m) => {
    const [lo, mid, hi] = [edges[m], edges[m + 1], edges[m + 2]];
    const from = Math.max(0, Math.ceil(lo / binHz));
    const to = Math.min(N_FFT / 2, Math.floor(hi / binHz));
    const weights = new Float64Array(Math.max(0, to - from + 1));
    for (let k = 0; k < weights.length; k++) {
      const f = (from + k) * binHz;
      weights[k] = Math.max(0, Math.min((f - lo) / (mid - lo), (hi - f) / (hi - mid)));
    }
    return { from, weights };
  });
  return bands;
}

/** Row-major [frames][128]. */
export function beatMel(audio: Float32Array): { data: Float32Array; frames: number } {
  const n = audio.length;
  const frames = Math.floor(n / HOP) + 1;
  const data = new Float32Array(frames * MEL_BANDS);
  if (n < 2) return { data, frames };
  const fft = new RealFFT(N_FFT);
  const win = Float64Array.from({ length: N_FFT }, (_, i) => (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N_FFT)) / Math.sqrt(N_FFT));
  const x = new Float64Array(N_FFT);
  const re = new Float64Array(N_FFT / 2 + 1);
  const im = new Float64Array(N_FFT / 2 + 1);
  const fb = melBands();
  for (let t = 0; t < frames; t++) {
    const s = t * HOP - N_FFT / 2;
    for (let i = 0; i < N_FFT; i++) {
      let k = s + i;
      if (k < 0 || k >= n) k = Math.max(0, Math.min(n - 1, reflectIndex(k, n)));
      x[i] = audio[k] * win[i];
    }
    fft.forward(x, re, im);
    for (let m = 0; m < MEL_BANDS; m++) {
      const { from, weights } = fb[m];
      let sum = 0;
      for (let k = 0; k < weights.length; k++) sum += weights[k] * Math.hypot(re[from + k], im[from + k]);
      data[t * MEL_BANDS + m] = Math.log1p(LOG_GAIN * sum);
    }
  }
  return { data, frames };
}
