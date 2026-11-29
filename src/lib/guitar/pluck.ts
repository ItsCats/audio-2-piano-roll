/**
 * A plucked string, written from scratch (no samples): the Karplus-Strong algorithm with a fractional
 * delay (first-order all-pass) so every pitch is in tune, a pick-position comb on the excitation, a
 * brightness that follows the velocity, and a decay time that falls with pitch as on a real guitar.
 * Pure and deterministic (seeded noise), so the same note always renders the same samples. Used by the
 * guitar playback (synth.ts) and by the transcription parity test to make a test clip.
 */

export interface PluckOptions {
  /** 0..1 */
  vel?: number;
  /** length of the rendered sound, s (default: the decay time, at most 4 s) */
  seconds?: number;
  /** noise seed (any integer) */
  seed?: number;
  /** where along the string it is picked, 0..0.5 of its length (default 0.18) */
  pick?: number;
  /** 0..1, extra brightness (drive-ish tone at 1) */
  bright?: number;
}

/** Seconds for the sound to fall by 60 dB: about 7 s on the low E, 1.6 s three octaves up. */
export function decaySeconds(midi: number): number {
  const x = Math.max(0, Math.min(1, (midi - 40) / 36));
  return 7 * Math.pow(1.6 / 7, x);
}

/** A small deterministic generator (mulberry32). */
function rng(seed: number): () => number {
  let a = seed >>> 0 || 0x9e3779b9;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** One plucked note at `sampleRate`, peak about `vel`. */
export function renderPluck(midi: number, sampleRate: number, opts: PluckOptions = {}): Float32Array<ArrayBuffer> {
  const vel = Math.max(0.05, Math.min(1, opts.vel ?? 0.8));
  const f0 = 440 * Math.pow(2, (midi - 69) / 12);
  const t60 = decaySeconds(midi);
  const seconds = opts.seconds ?? Math.min(4, t60);
  const len = Math.max(1, Math.round(seconds * sampleRate));
  const out = new Float32Array(len);
  const period = sampleRate / f0;
  // loop delay: L samples + the averaging filter's half sample + the all-pass's fractional delay
  const L = Math.max(2, Math.floor(period - 0.5));
  const frac = Math.max(0.05, Math.min(0.95, period - 0.5 - L));
  const C = (1 - frac) / (1 + frac);
  // loss per trip round the loop so the sound falls 60 dB in t60 seconds
  const g = Math.pow(10, -3 / (f0 * t60));
  // excitation: one period of noise, low-passed (darker when soft), with the pick-position comb
  const rand = rng(opts.seed ?? midi * 7919 + 1);
  const a = Math.min(0.95, 0.25 + 0.6 * vel + 0.3 * (opts.bright ?? 0));
  const exc = new Float64Array(L);
  let lp = 0;
  for (let i = 0; i < L; i++) {
    lp = a * (rand() * 2 - 1) + (1 - a) * lp;
    exc[i] = lp;
  }
  const pick = Math.max(1, Math.round(Math.max(0.05, Math.min(0.5, opts.pick ?? 0.18)) * L));
  const shaped = new Float64Array(L);
  let mean = 0;
  for (let i = 0; i < L; i++) {
    shaped[i] = exc[i] - (i >= pick ? exc[i - pick] : 0);
    mean += shaped[i];
  }
  mean /= L;
  let peak = 1e-9;
  for (let i = 0; i < L; i++) {
    shaped[i] -= mean;
    peak = Math.max(peak, Math.abs(shaped[i]));
  }
  // the loop: y[n] = excitation + g · allpass(½ (y[n-L] + y[n-L-1]))
  const size = L + 2;
  const y = new Float64Array(size);
  let w = 0;
  let apIn = 0;
  let apOut = 0;
  // DC blocker on the output
  let dcIn = 0;
  let dcOut = 0;
  let outPeak = 1e-9;
  for (let n = 0; n < len; n++) {
    const d1 = y[(w - L + size * 4) % size];
    const d2 = y[(w - L - 1 + size * 4) % size];
    const avg = 0.5 * (d1 + d2);
    const ap = C * avg + apIn - C * apOut;
    apIn = avg;
    apOut = ap;
    const v = (n < L ? shaped[n] / peak : 0) + g * ap;
    y[w] = v;
    w = (w + 1) % size;
    const dc = v - dcIn + 0.995 * dcOut;
    dcIn = v;
    dcOut = dc;
    out[n] = dc;
    if (n < L * 4) outPeak = Math.max(outPeak, Math.abs(dc));
  }
  const scale = vel / outPeak;
  // a short fade at the end so a cut-off render never clicks
  const fade = Math.min(len, Math.round(0.01 * sampleRate));
  for (let n = 0; n < len; n++) {
    let s = out[n] * scale;
    if (n >= len - fade) s *= (len - n) / fade;
    out[n] = s;
  }
  return out;
}

/** Mixes plucked notes into one mono buffer (for tests and offline rendering). */
export function renderNotes(
  notes: readonly { midi: number; start: number; dur: number; vel: number }[],
  sampleRate: number,
  seconds: number,
  opts: { seed?: number; release?: number } = {},
): Float32Array {
  const out = new Float32Array(Math.round(seconds * sampleRate));
  const rel = opts.release ?? 0.08;
  notes.forEach((n, i) => {
    const s0 = Math.round(n.start * sampleRate);
    const audible = Math.min(4, n.dur + rel);
    const buf = renderPluck(n.midi, sampleRate, { vel: n.vel, seconds: audible, seed: (opts.seed ?? 1) * 1000 + i });
    const offAt = Math.round(n.dur * sampleRate);
    const relLen = Math.max(1, Math.round(rel * sampleRate));
    for (let k = 0; k < buf.length && s0 + k < out.length; k++) {
      let s = buf[k];
      // a damped string after the note's end
      if (k >= offAt) s *= Math.max(0, 1 - (k - offAt) / relLen);
      out[s0 + k] += s;
    }
  });
  return out;
}

/**
 * Seconds for an electric guitar string to fall by 60 dB, open string first (low E … high e), from our
 * calibration against real clean electric guitar notes (EGFxSet, CC BY 4.0): a solid body rings far
 * longer than an acoustic, and a fretted note shorter than the open string.
 */
const ELECTRIC_T60_OPEN = [11.6, 14.5, 16.5, 12.6, 10.4, 8.7];
const ELECTRIC_FRET_DIV = 12.3;
/** decay time of the content near 4 kHz (s): highs fade sooner than the note, sooner on wound strings */
const ELECTRIC_HF_T60 = [1.6, 1.8, 2.0, 2.4, 2.6, 2.8];
/** standard open strings, low E first */
const OPEN_LOW_FIRST = [40, 45, 50, 55, 59, 64];

export interface ElectricOptions {
  /** 0..1 */
  vel?: number;
  /** 1 = high e … 6 = low E (default: the lowest string the pitch fits on within 12 frets) */
  string?: number;
  /** length of the rendered sound, s (default 5); the last second fades out smoothly */
  seconds?: number;
  seed?: number;
  /** where it is picked, 0..0.5 of the string from the bridge (default 0.12) */
  pick?: number;
  /** where the pickup sits, 0..0.5 of the string from the bridge (default 0.1, a bridge pickup) */
  pickup?: number;
}

/**
 * One electric guitar note, as the string sounds at the pickup (before any amp): an extended
 * Karplus-Strong string with a three-tap loop filter set from the calibrated decay times (the note and
 * its highs decay at their own rates, with a faster first ~0.1 s), an all-pass fractional delay (in
 * tune), a brighter pick with a short click, and the pickup's comb (where it sits along the string).
 * The pickup's resonance and the amp are added by the player (synth.ts). Deterministic.
 */
export function renderElectric(midi: number, sampleRate: number, opts: ElectricOptions = {}): Float32Array<ArrayBuffer> {
  const vel = Math.max(0.05, Math.min(1, opts.vel ?? 0.8));
  const f0 = 440 * Math.pow(2, (midi - 69) / 12);
  // string (low-first column) and fret
  let col = opts.string ? 6 - Math.max(1, Math.min(6, Math.round(opts.string))) : -1;
  if (col < 0) {
    col = 0;
    for (let c = 0; c < 6; c++) if (midi - OPEN_LOW_FIRST[c] >= 0 && midi - OPEN_LOW_FIRST[c] <= 12) { col = c; break; }
    if (midi - OPEN_LOW_FIRST[col] < 0) col = 0;
    if (midi - OPEN_LOW_FIRST[5] > 12) col = 5;
  }
  const fret = Math.max(0, midi - OPEN_LOW_FIRST[col]);
  const t60 = ELECTRIC_T60_OPEN[col] / (1 + fret / ELECTRIC_FRET_DIV);
  const hfT60 = ELECTRIC_HF_T60[col] / (1 + fret / 15);
  const seconds = Math.max(0.2, opts.seconds ?? 5);
  const len = Math.max(1, Math.round(seconds * sampleRate));
  const out = new Float32Array(len);
  const period = sampleRate / f0;
  // loop delay: L samples (the three-tap filter is centred on L) + the all-pass's fractional delay (0.5..1.5)
  const L = Math.max(3, Math.floor(period - 0.5));
  const frac = Math.max(0.3, Math.min(1.6, period - L));
  const C = (1 - frac) / (1 + frac);
  const gLate = Math.pow(10, -3 / (f0 * t60));
  const gEarly = Math.pow(10, -3 / (f0 * t60 * 0.5));
  const early = Math.round(0.1 * sampleRate);
  // three-tap loop filter [a, 1 - 2a, a]: content near 4 kHz loses extra so it decays in hfT60 seconds
  const w4 = (2 * Math.PI * Math.min(4000, 0.4 * sampleRate)) / sampleRate;
  const Hhf = Math.pow(10, -3 / (f0 * Math.max(0.05, hfT60)));
  const a = Math.max(0, Math.min(0.25, (1 - Hhf) / (2 * (1 - Math.cos(w4)))));
  // excitation: one period of bright noise (a pick, brighter when harder) with the pick-position comb
  const rand = rng(opts.seed ?? midi * 7919 + 3);
  const lpA = Math.min(0.97, 0.45 + 0.5 * vel);
  const exc = new Float64Array(L);
  let lp = 0;
  for (let i = 0; i < L; i++) {
    lp = lpA * (rand() * 2 - 1) + (1 - lpA) * lp;
    exc[i] = lp;
  }
  const pick = Math.max(1, Math.round(Math.max(0.03, Math.min(0.5, opts.pick ?? 0.12)) * L));
  const shaped = new Float64Array(L);
  let mean = 0;
  for (let i = 0; i < L; i++) {
    shaped[i] = exc[i] - (i >= pick ? exc[i - pick] : 0);
    mean += shaped[i];
  }
  mean /= L;
  let peak = 1e-9;
  for (let i = 0; i < L; i++) {
    shaped[i] -= mean;
    peak = Math.max(peak, Math.abs(shaped[i]));
  }
  // the pick's click: a few ms of bright noise, fading fast
  const clickLen = Math.round(0.004 * sampleRate);
  const click = 0.06 * vel;
  const pu = Math.max(1, Math.round(Math.max(0.03, Math.min(0.5, opts.pickup ?? 0.1)) * period));
  const size = L + 4;
  const y = new Float64Array(size);
  const hist = new Float64Array(pu + 1);
  let w = 0;
  let h = 0;
  let apIn = 0;
  let apOut = 0;
  let dcIn = 0;
  let dcOut = 0;
  let outPeak = 1e-9;
  const at = (k: number) => y[(w - k + size * 8) % size];
  for (let n = 0; n < len; n++) {
    const filt = a * at(L - 1) + (1 - 2 * a) * at(L) + a * at(L + 1);
    const ap = C * filt + apIn - C * apOut;
    apIn = filt;
    apOut = ap;
    const g = n < early ? gEarly : gLate;
    const v = (n < L ? shaped[n] / peak : 0) + g * ap;
    y[w] = v;
    w = (w + 1) % size;
    // the pickup hears the string's motion at its spot: a comb (difference of two taps)
    const prev = hist[h];
    hist[h] = v;
    h = (h + 1) % hist.length;
    let s = v - prev;
    if (n < clickLen) s += click * (rand() * 2 - 1) * (1 - n / clickLen);
    const dc = s - dcIn + 0.995 * dcOut;
    dcIn = s;
    dcOut = dc;
    out[n] = dc;
    if (n < L * 4 + clickLen) outPeak = Math.max(outPeak, Math.abs(dc));
  }
  const scale = vel / outPeak;
  // the last second (at most a third of the sound) fades out smoothly, so a long note never stops dead
  const fade = Math.min(Math.round(len / 3), Math.round(sampleRate));
  for (let n = 0; n < len; n++) {
    let s = out[n] * scale;
    if (n >= len - fade) {
      const x = (len - n) / fade;
      s *= x * x * (3 - 2 * x);
    }
    out[n] = s;
  }
  return out;
}
