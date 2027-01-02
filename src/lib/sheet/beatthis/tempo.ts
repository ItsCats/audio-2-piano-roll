/** Decoded beats and bars → the song's beat grid (TempoInfo: the same number of beats in every bar). */
import type { TempoInfo } from '../../music/types';

export interface Bars {
  /** Seconds. */
  beats: number[];
  /** Indices into `beats` of the bar lines. */
  downs: number[];
  beatsPerBar: number;
}

/** The time at a fractional index of `beats`. */
function at(beats: number[], x: number): number {
  const i = Math.max(0, Math.min(beats.length - 2, Math.floor(x)));
  return beats[i] + (x - i) * (beats[i + 1] - beats[i]);
}

/**
 * Every bar with exactly `beatsPerBar` beats: the bar lines stay where they are, and a bar with too few or too many beats
 * gets its beats anew, spread over it at the speed it was played. A stretch as long as several bars becomes several bars.
 * Beats before the first bar line (a pickup) and after the last one stay.
 */
export function evenBars({ beats, downs, beatsPerBar: m }: Bars): { beats: number[]; first: number } {
  if (!downs.length) return { beats, first: 0 };
  // at most one bar of beats before the first bar line
  const lead = beats.slice(Math.max(0, downs[0] - m + 1), downs[0]);
  const out = [...lead];
  for (let k = 0; k + 1 < downs.length; k++) {
    const n = downs[k + 1] - downs[k];
    const want = n === m ? m : Math.max(1, Math.round(n / m)) * m;
    for (let i = 0; i < want; i++) out.push(at(beats, downs[k] + (i * n) / want));
  }
  out.push(...beats.slice(downs[downs.length - 1]));
  return { beats: out, first: lead.length };
}

/** The model hears beats to 1/50 s; the notes are known better: a beat with a struck note this near (s) is where the note is. */
const ON_NOTE = 0.045;

export function onNotes(beats: number[], onsets: readonly number[]): number[] {
  let i = 0;
  const out = beats.map((t) => {
    while (i + 1 < onsets.length && Math.abs(onsets[i + 1] - t) <= Math.abs(onsets[i] - t)) i++;
    return onsets.length && Math.abs(onsets[i] - t) <= ON_NOTE ? onsets[i] : t;
  });
  return out.every((t, k) => !k || t > out[k - 1]) ? out : beats;
}

/** The usual beat: the mean of the middle half of the beat lengths (steadier than the median of rounded ones). */
function usualBeat(beats: number[]): number {
  const d = beats.slice(1).map((t, i) => t - beats[i]).sort((a, b) => a - b);
  const mid = d.slice(Math.floor(d.length / 4), Math.ceil((3 * d.length) / 4));
  return mid.reduce((a, b) => a + b, 0) / mid.length;
}

const median = (x: number[]): number => [...x].sort((a, b) => a - b)[x.length >> 1];

/** The song's beat grid from decoded bars. `compound`: the beats are dotted quarters (6/8, 9/8, 12/8), written as eighths. */
export function tempoOfBars(r: Bars, compound: boolean): TempoInfo | null {
  let { beats, first } = evenBars(r);
  let m = r.beatsPerBar;
  if (beats.length < 4) return null;
  if (m === 8) {
    // counted in eighths: 4/4
    beats = beats.filter((_, i) => (i - first) % 2 === 0);
    first = Math.floor(first / 2);
    m = 4;
  }
  let unit: 4 | 8 = 4;
  // six quick beats in a bar: 6/8
  if (m === 6 && median(beats.slice(1).map((t, i) => t - beats[i])) < 60 / 150) unit = 8;
  else if (compound && m <= 4) {
    beats = beats.flatMap((t, i) => (i + 1 < beats.length ? [t, t + (beats[i + 1] - t) / 3, t + (2 * (beats[i + 1] - t)) / 3] : [t]));
    first *= 3;
    m *= 3;
    unit = 8;
  }
  return { bpm: Math.round(600 / usualBeat(beats)) / 10, beats, beatsPerBar: m, beatUnit: unit, downbeatIndex: first, confidence: 0.9, source: 'estimated', heard: true };
}
