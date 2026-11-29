/**
 * The pitch rescue: a second pass after the normal note extraction, for models with a pitch-axis branch
 * (two extra outputs, pitch_onset and pitch_frame [frames × 48], index k = MIDI 40 + k). Where the model
 * hears a pitch start that no string onset explains, a note is added on the string that fits best; the
 * normal notes are never changed. Ported from the training kit's Python (pab12.rescue_notes, day 12; the
 * settings were tuned on check sets there and travel with the model's file). The rule:
 *
 *  1. candidates: every local maximum over time of pitch_onset[:, k] at or above `thr` (p[t] >= thr,
 *     p[t] >= p[t-1], p[t] > p[t+1]; never the last frame), pitch 40 + k >= `min_pitch`, strongest first
 *     (ties: earlier frame, then lower pitch);
 *  2. skipped when a normal or already rescued note of the same pitch starts within ±`near_frames` frames;
 *     with block 'sounding' also when a normal note of that pitch is sounding there;
 *  3. the string: among those that can play the pitch at frets 0..C-2, the one with the highest mean tab
 *     probability of that fret over `fret_frames` frames from the peak (ties: the lower string number in
 *     the tab's own order, low E first); with place 'free_first', strings with no note sounding at the
 *     peak are tried first;
 *  4. the end: the first later frame where pitch_frame[:, k] < `frame_thr`, at least `min_frames` and at
 *     most `max_frames` frames long, cut at the next normal note's start on the same string.
 */
import { FPS, roundHalfEven, type RawGuitarNote } from './decode';

export interface RescueSettings {
  thr: number;
  min_pitch: number;
  block: 'onset' | 'sounding';
  place: 'posterior' | 'free_first';
  near_frames: number;
  fret_frames: number;
  frame_thr: number;
  min_frames: number;
  max_frames: number;
  /** MIDI pitch of index 0 of the pitch outputs */
  pitch_lo: number;
}

export const RESCUE_DEFAULT: RescueSettings = {
  thr: 0.5,
  min_pitch: 40,
  block: 'onset',
  place: 'posterior',
  near_frames: 3,
  fret_frames: 4,
  frame_thr: 0.5,
  min_frames: 3,
  max_frames: 430,
  pitch_lo: 40,
};

/** The model's rescue settings from its manifest entry (null: the model has none, no rescue). */
export function rescueSettings(raw: unknown): RescueSettings | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const num = (k: keyof RescueSettings, lo: number, hi: number) => {
    const v = r[k];
    return typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : (RESCUE_DEFAULT[k] as number);
  };
  return {
    thr: num('thr', 0, 1),
    min_pitch: num('min_pitch', 0, 127),
    block: r.block === 'sounding' ? 'sounding' : 'onset',
    place: r.place === 'free_first' ? 'free_first' : 'posterior',
    near_frames: Math.round(num('near_frames', 0, 50)),
    fret_frames: Math.max(1, Math.round(num('fret_frames', 1, 50))),
    frame_thr: num('frame_thr', 0, 1),
    min_frames: Math.max(1, Math.round(num('min_frames', 1, 1000))),
    max_frames: Math.max(1, Math.round(num('max_frames', 1, 100000))),
    pitch_lo: Math.round(num('pitch_lo', 0, 127)),
  };
}

export interface PitchProbs {
  /** frames × 6 × classes (string order low E … high e), as TabProbs.tab */
  tab: Float32Array;
  /** frames × bins */
  pitchOnset: Float32Array;
  pitchFrame: Float32Array | null;
  frames: number;
  classes: number;
  bins: number;
}

/** Local maxima over time of pitch_onset at or above thr: [frame, bin, probability]. */
export function pitchPeaks(pon: Float32Array, frames: number, bins: number, thr: number): [number, number, number][] {
  const out: [number, number, number][] = [];
  // compared in 32-bit floats, as NumPy compares a float32 array with a threshold (a peak of exactly 0.9 passes 0.9)
  thr = Math.fround(thr);
  for (let t = 0; t < frames; t++) {
    if (frames > 1 && t === frames - 1) continue;
    for (let k = 0; k < bins; k++) {
      const p = pon[t * bins + k];
      if (p < thr) continue;
      const prev = pon[Math.max(0, t - 1) * bins + k];
      const next = pon[Math.min(frames - 1, t + 1) * bins + k];
      if (p >= prev && p > next) out.push([t, k, p]);
    }
  }
  return out;
}

/** Standard tuning's open strings, low E first (the tab's column order). */
const OPENS = [40, 45, 50, 55, 59, 64];

/** The notes the rescue adds (the base notes are not changed), sorted by onset then string. */
export function rescueNotes(base: readonly RawGuitarNote[], probs: PitchProbs, settings: Partial<RescueSettings> = {}): (RawGuitarNote & { rescued: true })[] {
  const s = { ...RESCUE_DEFAULT, ...settings };
  const T = probs.frames;
  const C = probs.classes;
  const K = probs.bins;
  const top = C - 2;
  const starts = new Set<string>();
  const sounding = s.block === 'sounding' ? new Set<string>() : null;
  const occ = new Uint8Array((T + 1) * 6);
  const colOn: number[][] = [[], [], [], [], [], []];
  const key = (pitch: number, t: number) => `${pitch}|${t}`;
  for (const n of base) {
    const a = roundHalfEven(n.onset * FPS);
    const b = roundHalfEven(n.offset * FPS);
    const col = 6 - n.string;
    if (col < 0 || col > 5) continue;
    starts.add(key(n.pitch, a));
    for (let t = Math.max(a, 0); t < Math.max(Math.min(b, T), 0); t++) occ[t * 6 + col] = 1;
    colOn[col].push(a);
    if (sounding) for (let t = a + 1; t < Math.min(b, T); t++) sounding.add(key(n.pitch, t));
  }
  for (const c of colOn) c.sort((x, y) => x - y);
  const peaks = pitchPeaks(probs.pitchOnset, T, K, s.thr).sort((x, y) => y[2] - x[2] || x[0] - y[0] || x[1] - y[1]);
  const out: (RawGuitarNote & { rescued: true })[] = [];
  for (const [t, k, pr] of peaks) {
    const pitch = s.pitch_lo + k;
    if (pitch < s.min_pitch) continue;
    let near = false;
    for (let d = -s.near_frames; d <= s.near_frames && !near; d++) near = starts.has(key(pitch, t + d));
    if (near) continue;
    if (sounding?.has(key(pitch, t))) continue;
    let cands: [number, number][] = [];
    for (let col = 0; col < 6; col++) {
      const f = pitch - OPENS[col];
      if (f >= 0 && f <= top) cands.push([col, f]);
    }
    if (!cands.length) continue;
    if (s.place === 'free_first') {
      const free = cands.filter(([col]) => !occ[t * 6 + col]);
      if (free.length) cands = free;
    }
    // the string whose fret the tab head believes most over the next frames (ties: the first, the lower fret)
    const segEnd = Math.min(T, t + s.fret_frames);
    let best: [number, number] | null = null;
    let bestMean = -Infinity;
    for (const [col, f] of cands) {
      let sum = 0;
      for (let u = t; u < segEnd; u++) sum += probs.tab[(u * 6 + col) * C + f + 1];
      const mean = segEnd > t ? sum / (segEnd - t) : NaN;
      if (mean > bestMean || (mean === bestMean && best && f < best[1])) {
        best = [col, f];
        bestMean = mean;
      }
    }
    if (!best) continue;
    const [col, fret] = best;
    let end = t + 1;
    const lim = Math.min(T, t + s.max_frames);
    const frameThr = Math.fround(s.frame_thr);
    while (end < lim && (end - t < s.min_frames || (probs.pitchFrame !== null && probs.pitchFrame[end * K + k] >= frameThr))) end++;
    // cut at the next normal note on that string
    const on = colOn[col];
    let lo = 0;
    let hi = on.length;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (on[m] <= t) lo = m + 1;
      else hi = m;
    }
    if (lo < on.length) end = Math.max(t + 1, Math.min(end, on[lo]));
    out.push({ onset: t / FPS, offset: end / FPS, string: 6 - col, fret, pitch, score: pr, fretConf: bestMean, rescued: true });
    starts.add(key(pitch, t));
    for (let u = t; u < end; u++) occ[u * 6 + col] = 1;
  }
  return out.sort((a, b) => a.onset - b.onset || a.string - b.string);
}
