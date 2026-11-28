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
