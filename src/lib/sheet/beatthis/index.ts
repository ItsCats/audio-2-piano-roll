/**
 * The beats and bars of a piano recording, heard in the sound itself ("Beat This!", public/models/beatthis/README.md) and
 * decoded for people who play with a free tempo (decode.ts). The song's beat grid comes from them; when anything fails the
 * beats are worked out from the notes, as before.
 */
import type { Note, TempoInfo } from '../../music/types';
import { decodeToRate, mixToMono } from '../../transcription/decode';
import { runBarnetWorker } from '../barnet/run';
import { decodeBeats, withNotes } from './decode';
import { BEAT_RATE } from './mel';
import { pairBars } from './pairs';
import { runBeatModel } from './run';
import { onNotes, tempoOfBars } from './tempo';

/** Longer recordings keep the beats from the notes (memory on phones). */
const MAX_SECONDS = 20 * 60;
const MIN_NOTES = 16;

export async function heardTempo(blob: Blob, notes: Note[], duration: number, signal?: AbortSignal): Promise<TempoInfo | null> {
  if (notes.length < MIN_NOTES || duration > MAX_SECONDS) return null;
  const act = await runBeatModel(mixToMono(await decodeToRate(blob, BEAT_RATE)), signal);
  const fromNotes = await barlineStrengths(notes, struck(notes)[0], signal);
  return tempoFrom(act.beat, fromNotes ? withNotes(act.downbeat, fromNotes) : act.downbeat, notes);
}

/** The beat grid from the strengths (50 a second) and the notes. */
export function tempoFrom(beat: Float32Array, down: Float32Array, notes: readonly { start: number; midi: number }[]): TempoInfo | null {
  const onsets = struck(notes);
  const bars = decodeBeats(beat, down, onsets);
  if (!bars) return null;
  // counted in two, thirds mean 6/8; a count of three or four needs clear thirds (a waltz played freely is still in 3/4)
  const threes = thirds(bars.beats, onsets) > (bars.beatsPerBar === 2 ? 0 : CLEAR_THIRDS);
  return tempoOfBars({ ...pairBars(bars, down, notes, threes), beats: onNotes(bars.beats, onsets) }, threes);
}

/** What the barline model makes of the notes; null when it can't run (the sound alone decides). */
async function barlineStrengths(notes: Note[], firstNote: number, signal?: AbortSignal): Promise<Float32Array | null> {
  try {
    const r = await runBarnetWorker({ notes: notes.map((n) => ({ midi: n.midi, start: n.start, dur: n.dur, vel: n.vel })), pedal: [], firstNote, strengths: true }, signal, 60_000);
    return r.downbeat ?? null;
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') throw err;
    return null;
  }
}

/** When notes are struck, chords once. */
export function struck(notes: readonly { start: number }[]): number[] {
  const out: number[] = [];
  for (const t of notes.map((n) => n.start).sort((a, b) => a - b)) if (!out.length || t - out[out.length - 1] > 0.05) out.push(t);
  return out;
}

/** Places inside a beat divided in two (and four) or in three (and six), with how usual each is. */
const IN_TWO: readonly [number, number][] = [[0.5, 0.5], [0.25, 0.25], [0.75, 0.25]];
const IN_THREE: readonly [number, number][] = [[1 / 3, 0.38], [2 / 3, 0.38], [1 / 6, 0.08], [0.5, 0.08], [5 / 6, 0.08]];
const CLEAR_THIRDS = 0.5;
/** How far from its place a note is played (share of a beat). */
const LOOSE = 0.05;

/**
 * How much better the notes between the beats fit thirds than halves and quarters: above 0, the beats are divided in three
 * all along (6/8, 9/8, 12/8, or triplets throughout). Mean log-likelihood ratio per note; −1 when too few notes say.
 */
export function thirds(beats: number[], onsets: number[]): number {
  const like = (x: number, grid: readonly [number, number][]) => grid.reduce((s, [p, w]) => s + w * Math.exp(-0.5 * ((x - p) / LOOSE) ** 2), 0.02);
  let sum = 0;
  let n = 0;
  let i = 0;
  for (const t of onsets) {
    while (i + 1 < beats.length && beats[i + 1] <= t) i++;
    if (i + 1 >= beats.length || t < beats[i]) continue;
    const x = (t - beats[i]) / (beats[i + 1] - beats[i]);
    if (x < 0.1 || x > 0.9) continue;
    sum += Math.log(like(x, IN_THREE) / like(x, IN_TWO));
    n++;
  }
  return n >= 0.3 * beats.length ? sum / n : -1;
}

