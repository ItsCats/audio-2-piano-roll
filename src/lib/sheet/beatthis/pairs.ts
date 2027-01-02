/**
 * Bars that belong together in pairs. The third beat of 4/4 is strong too, so a piece in 4/4 is often counted in two, with
 * an extra bar line in the middle of every bar. Most pieces start on beat 1, and that settles best which half comes first
 * (17 of 18 pieces where both are known); how strongly each bar line sounds and how low its bass is settle the rest.
 */
import type { Bars } from './tempo';
import { FPS } from './decode';

/** What speaks for a half, in mean log-odds of the bar strength: the piece starts on it; its bass is two octaves lower. */
const START = 1.2;
const BASS = 2;
/** A count of three faster than this is a count of eighths: 6/8, or 3/4 in eighths. */
const FAST_THREE_BPM = 195;

export function pairBars(r: Bars, down: Float32Array, notes: readonly { start: number; midi: number }[], inThrees: boolean): Bars {
  const { beats, downs, beatsPerBar: m } = r;
  if (downs.length < 4) return r;
  const lines = downs.map((i) => beats[i]);
  const bar = (lines[lines.length - 1] - lines[0]) / (lines.length - 1);
  const bpm = (60 * m) / bar;
  // 6/8 is counted in two
  if (!(m === 2 && !inThrees) && !(m === 3 && bpm >= FAST_THREE_BPM)) return r;
  const say = [0, 0];
  const n = [0, 0];
  lines.forEach((t, k) => {
    const f = Math.round(t * FPS);
    let x = 0.01;
    for (let i = Math.max(0, f - 2); i <= f + 2 && i < down.length; i++) x = Math.max(x, down[i]);
    x = Math.min(0.999, x);
    let low = 64;
    for (const q of notes) if (Math.abs(q.start - t) < 0.06 && q.midi < low) low = q.midi;
    say[k % 2] += Math.log(x / (1 - x)) + (BASS * (64 - low)) / 24;
    n[k % 2]++;
  });
  // the bar line the piece starts on (or right after, when it starts with a short rest)
  let first = Infinity;
  for (const q of notes) first = Math.min(first, q.start);
  const s = lines.findIndex((t) => Math.abs(t - first) < 0.3 * bar);
  const half = [0, 1].map((h) => say[h] / n[h] + (s >= 0 && s % 2 === h ? START : 0));
  const keep = half[1] > half[0] ? 1 : 0;
  return { beats, downs: downs.filter((_, k) => k % 2 === keep), beatsPerBar: 2 * m };
}
