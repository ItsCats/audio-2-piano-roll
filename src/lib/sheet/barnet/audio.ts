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
 * - bars: the model's downbeat activation at the beats, averaged per (beats per bar, phase), for the
 *   tracker's beats per bar and the family the model's decoder chose. Where that says little (an even
 *   melody without accents), what most music does counts: it starts on beat 1 (START), and it is in 4
 *   (FOUR). A file with a steady tempo whose bars count from 0 s was exported from a music program
 *   (EXPORTED): its first bar starts right there.
 *   (Set 2027-01 on half of 239 POP909 songs, their melodies alone, 174 written scores and 120 made-up
 *   melodies; on the other half, downbeat F: songs 0.65 → 0.68, scores 0.46 → 0.53, one-note-a-beat
 *   melodies 0.35 → 0.69, melodies alone 0.39 → 0.38.)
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
/** What speaks for a bar line besides the model, in units of downbeat contrast (mean activation on bar starts minus elsewhere): */
/** the music's first note is on it, */
export const START = 0.1;
/** it is where the file starts, and the file looks exported from a music program, */
export const EXPORTED = 0.4;
/** bars of 4. */
export const FOUR = 0.08;
/** Exported: beats this close to an even pulse (standard deviation, in beats) … */
const STEADY = 0.02;
/** … with one at 0 s (this close, s), and music from the first beats on (bars). */
const AT_ZERO = 0.05;
const FIRST_BARS = 0.3;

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

/** The beat (an index, may be before the first) at 0 s of a file exported from a music program; null: it doesn't look like one. */
export function exportedStart(beats: number[], firstNote: number): number | null {
  const n = beats.length;
  if (n < 8) return null;
  const mi = (n - 1) / 2;
  const mt = beats.reduce((a, b) => a + b, 0) / n;
  let sxy = 0;
  let sxx = 0;
  for (let i = 0; i < n; i++) {
    sxy += (i - mi) * (beats[i] - mt);
    sxx += (i - mi) ** 2;
  }
  const ibi = sxy / sxx;
  const t0 = mt - mi * ibi;
  const off = Math.sqrt(beats.reduce((a, b, i) => a + (b - t0 - i * ibi) ** 2, 0) / n);
  if (!(ibi > 0) || off > STEADY * ibi || firstNote > FIRST_BARS * 4 * ibi) return null;
  const k = Math.round(-t0 / ibi);
  return Math.abs(t0 + k * ibi) < AT_ZERO ? k || 0 : null;
}

/**
 * The tracker's tempo with the model's beat 1, beats per bar and (when clearly better) beats.
 * `bars`: the model's decoded bars (decodeBars), when already made.
 */
export function refineTempo(tracker: TempoInfo, act: Activations, firstNote: number, bars?: BarResult, o: { beatGain?: number; beatAgree?: number } = {}): Refined {
  const { beatGain = BEAT_GAIN, beatAgree = BEAT_AGREE } = o;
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
  const ibi = medianIbi(beats);
  let first = 0;
  for (let i = 1; i < beats.length; i++) if (Math.abs(beats[i] - firstNote) < Math.abs(beats[first] - firstNote)) first = i;
  const onBeat = Math.abs(beats[first] - firstNote) < 0.25 * ibi;
  const zero = exportedStart(beats, firstNote);
  // the model's meter family (3-like or 4-like) for the candidates
  const fam = r.beatsPerBar % 3 === 0 ? 3 : 4;
  let m = oldM;
  let p = oldP;
  let best = -Infinity;
  for (const cm of fam === oldM ? [oldM] : [oldM, fam])
    for (let cp = 0; cp < cm; cp++) {
      const c = contrast(d, cm, cp) + (onBeat && first % cm === cp ? START : 0) + (zero !== null && (zero - cp) % cm === 0 ? EXPORTED : 0) + (cm === 4 ? FOUR : 0);
      if (c > best) {
        best = c;
        m = cm;
        p = cp;
      }
    }
  if (m !== oldM) why.push('meter');
  if (p !== oldP || m !== oldM) why.push('phase');
  if (!why.length) return { tempo: tracker, why: 'kept' };
  const bpm = sameBeats ? tracker.bpm : Math.round((60 / ibi) * 10) / 10;
  return { tempo: { ...tracker, beats: [...beats], bpm, beatsPerBar: m, downbeatIndex: p }, why: why.join('+') };
}
