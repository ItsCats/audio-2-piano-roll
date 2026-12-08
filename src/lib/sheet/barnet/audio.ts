/**
 * The barline model on a song made from audio: the beat tracker (music/beats.ts estimateTempo) keeps
 * its beats when the model agrees with them; the model decides where beat 1 is (the downbeat phase,
 * and with it the pickup) and the beats per bar, and replaces the beats where it hears them better.
 *
 * Rules (first set on the odd BabySlakh tracks, checked on the even ones; re-tuned for the round-2
 * model on transcribed-looking versions of the Gangqinpu validation songs, checked on BabySlakh):
 * - beats: the model's beats replace the tracker's when both are at the same tempo level (within
 *   15 %), they disagree (beat F < BEAT_AGREE at ±70 ms) and the model's own beat activation is
 *   at least as high on its beats as on the tracker's (BEAT_GAIN);
 * - bars: the model's downbeat activation at the beats, averaged per (beats per bar, phase); the
 *   best phase replaces the tracker's when it is clearly more bar-like (DOWNBEAT_GAIN) — the
 *   tracker's own bar guess from bass and onset accents is often a beat off;
 * - beats per bar: 3 or 4 only when the model's decoder chose that family (it is nudged toward the
 *   tracker's) and its contrast beats the tracker's meter clearly as well.
 * Pure functions on the model's activations: swapping public/models/barnet/barnet.onnx for a newer
 * model with the same input and output is all a model update needs.
 */
import type { TempoInfo } from '../../music/types';
import { atBeats, decodeBars, type BarResult } from './decode';

/** Beat F between the tracker's and the model's beats below this: they disagree. */
export const BEAT_AGREE = 0.95;
/** Mean beat activation on the model's beats over the tracker's by at least this: the model's beats. */
export const BEAT_GAIN = 0;
/** Tempo levels within this ratio count as the same level. */
const SAME_LEVEL = 0.15;
/** Downbeat contrast gain (mean activation on bar starts minus elsewhere) needed to move beat 1. */
export const DOWNBEAT_GAIN = 0.04;

export type Activations = [Float32Array, Float32Array, Float32Array];

export interface Refined {
  tempo: TempoInfo;
  /** What changed, for logs and tests: 'kept', or a list of 'beats', 'phase', 'meter'. */
  why: string;
}

/** F-measure of two beat lists at ±tol seconds (one-to-one matches). */
export function beatF(est: number[], ref: number[], tol = 0.07): number {
  if (!est.length || !ref.length) return 0;
  let i = 0;
  let j = 0;
  let hit = 0;
  while (i < est.length && j < ref.length) {
    const d = est[i] - ref[j];
    if (Math.abs(d) <= tol) {
      hit++;
      i++;
      j++;
    } else if (d < 0) i++;
    else j++;
  }
  const p = hit / est.length;
  const r = hit / ref.length;
  return p + r ? (2 * p * r) / (p + r) : 0;
}

function medianIbi(b: number[]): number {
  const d = b.slice(1).map((t, i) => t - b[i]).sort((x, y) => x - y);
  return d[d.length >> 1] ?? NaN;
}

/** Mean of the largest activation within ±2 frames of each time. */
function meanAt(a: Float32Array, ts: number[]): number {
  if (!ts.length) return 0;
  return atBeats(a, ts).reduce((s, x) => s + x, 0) / ts.length;
}

/** Downbeat contrast of a (beats per bar, phase): mean activation on bar starts minus on the other beats. */
function contrast(d: number[], m: number, p: number): number {
  let on = 0;
  let cOn = 0;
  let off = 0;
  let cOff = 0;
  for (let i = 0; i < d.length; i++) {
    if ((((i - p) % m) + m) % m === 0) {
      on += d[i];
      cOn++;
    } else {
      off += d[i];
      cOff++;
    }
  }
  return (cOn ? on / cOn : 0) - (cOff ? off / cOff : 0);
}

/**
 * The tracker's tempo with the model's beat 1, beats per bar and (when clearly better) beats.
 * `bars`: the model's decoded bars (decodeBars), when already made.
 */
export function refineTempo(tracker: TempoInfo, act: Activations, firstNote: number, bars?: BarResult, o: { beatGain?: number; downbeatGain?: number; beatAgree?: number } = {}): Refined {
  const { beatGain = BEAT_GAIN, downbeatGain = DOWNBEAT_GAIN, beatAgree = BEAT_AGREE } = o;
  const r = bars ?? decodeBars(act, firstNote, { hintBeatsPerBar: tracker.beatsPerBar });
  if (!r || tracker.beats.length < 8 || r.beats.length < 8) return { tempo: tracker, why: 'kept' };
  const why: string[] = [];
  let beats = tracker.beats;
  const trIbi = medianIbi(tracker.beats);
  const bnIbi = medianIbi(r.beats);
  if (Math.abs(trIbi / bnIbi - 1) < SAME_LEVEL && beatF(tracker.beats, r.beats) < beatAgree && meanAt(act[0], r.beats) - meanAt(act[0], tracker.beats) >= beatGain) {
    beats = r.beats;
    why.push('beats');
  }
  const d = atBeats(act[1], beats);
  const oldM = tracker.beatsPerBar === 3 ? 3 : 4;
  const sameBeats = beats === tracker.beats;
  // the tracker's bars on these beats (its own phase when the beats are its own)
  let oldP = 0;
  if (sameBeats) oldP = ((tracker.downbeatIndex % oldM) + oldM) % oldM;
  else {
    const t0 = tracker.beats[Math.max(0, Math.min(tracker.beats.length - 1, tracker.downbeatIndex))];
    let k = 0;
    for (let i = 1; i < beats.length; i++) if (Math.abs(beats[i] - t0) < Math.abs(beats[k] - t0)) k = i;
    oldP = k % oldM;
  }
  const oldC = contrast(d, oldM, oldP);
  // the model's meter family (3-like or 4-like) for the candidates
  const fam = r.beatsPerBar % 3 === 0 ? 3 : 4;
  const metersToTry = fam === oldM ? [oldM] : [oldM, fam];
  let best = { m: oldM, p: oldP, c: oldC };
  for (const m of metersToTry)
    for (let p = 0; p < m; p++) {
      const c = contrast(d, m, p);
      if (c > best.c) best = { m, p, c };
    }
  let m = oldM;
  let p = oldP;
  if (best.c - oldC >= downbeatGain) {
    if (best.m !== oldM) why.push('meter');
    if (best.p !== oldP || best.m !== oldM) why.push('phase');
    m = best.m;
    p = best.p;
  }
  if (!why.length) return { tempo: tracker, why: 'kept' };
  const ibi = medianIbi(beats);
  const bpm = sameBeats ? tracker.bpm : Math.round((60 / ibi) * 10) / 10;
  return { tempo: { ...tracker, beats: [...beats], bpm, beatsPerBar: m, downbeatIndex: p }, why: why.join('+') };
}
