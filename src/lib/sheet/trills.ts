/**
 * Trills for the sheet: two neighboring notes that swap faster than 16ths are written as one note with "tr", the way a
 * printed score has them. Only the writing changes: the song keeps every note, and they all belong to the written one.
 *
 * Measured on 222 classical performances against their printed scores: of the trills long enough to hear as one (0.35 s), half
 * are found; what is found beyond the printed signs is nearly always a trill written out in small notes.
 */
import type { RawNote } from './quantize';

/** At least this many notes, swapping. */
export const MIN_NOTES = 5;
/** Longest time between two of them (s), and their mean distance on the page (divisions; a 16th is 3). */
const MAX_GAP = 0.17;
const MAX_STEP = 2.5;
/** Notes the same hand plays meanwhile, per note of the trill (a tremolo of chords is not a trill). */
const MAX_OTHERS = 0.34;
const NEAR = 14;
/** Notes struck this close together (s) are one chord. */
const TOGETHER = 0.03;
/** The written note lasts to the next note of the hand when that comes this soon (s). */
const CLOSE = 0.25;

/** A raw note with the time it is played at. */
export interface PlayedNote extends RawNote {
  start: number;
  end: number;
}

export interface Trill {
  /** Song ids of all its notes, in order. */
  ids: number[];
  /** The written note, and how many semitones above it the other one is. */
  midi: number;
  up: number;
  /** Where its first note is played (divisions, not rounded). */
  on: number;
}

/** The notes with every trill as one note, and the trills by the id of their first note. */
export function joinTrills(notes: PlayedNote[]): { notes: RawNote[]; trills: Map<number, Trill> } {
  const trills = new Map<number, Trill>();
  const out: RawNote[] = [];
  for (const staff of [1, 2] as const) {
    const hand = notes.filter((n) => n.staff === staff).sort((a, b) => a.start - b.start || a.midi - b.midi);
    const used = new Set<number>();
    for (let i = 0; i < hand.length; i++) {
      if (used.has(i)) continue;
      const run = [1, 2, -1, -2].map((d) => swaps(hand, i, d, used)).find((r) => r !== null);
      if (!run) continue;
      const midi = Math.min(hand[run[0]].midi, hand[run[1]].midi);
      const up = Math.abs(hand[run[0]].midi - hand[run[1]].midi);
      turn(hand, run, midi, used);
      // a turn in the middle of it, or right before its last note
      for (let k = run[0] + 1; k < run[run.length - 1]; k++) if (!run.includes(k) && below(hand, k, midi, used) && hand[k].end - hand[k].start < CLOSE) run.push(k);
      run.sort((a, b) => a - b);
      for (const k of run) used.add(k);
      const last = hand[run[run.length - 1]];
      const next = hand.find((n, k) => k > run[run.length - 1] && !used.has(k) && n.start > last.start + TOGETHER);
      const ids = run.flatMap((k) => hand[k].ids ?? []);
      out.push({ midi, on: hand[run[0]].on, off: next && next.start - last.end < CLOSE ? next.on : Math.max(...run.map((k) => hand[k].off)), staff, ids });
      if (ids.length) trills.set(ids[0], { ids, midi, up, on: hand[run[0]].on });
    }
    hand.forEach((n, k) => {
      if (!used.has(k)) out.push(n);
    });
  }
  return trills.size ? { notes: out, trills } : { notes, trills };
}

/** The notes from i on that swap between its pitch and the one d semitones away, when they make a trill. */
function swaps(hand: PlayedNote[], i: number, d: number, used: Set<number>): number[] | null {
  const a = hand[i].midi;
  if (hand[i].pin) return null;
  const run = [i];
  for (;;) {
    const cur = run[run.length - 1];
    const want = run.length % 2 ? a + d : a;
    let found = -1;
    for (let j = cur + 1; j < hand.length && hand[j].start - hand[cur].start <= MAX_GAP; j++) {
      if (used.has(j)) continue;
      if (hand[j].midi === hand[cur].midi) break;
      if (hand[j].midi === want && !hand[j].pin) {
        found = j;
        break;
      }
    }
    if (found < 0) break;
    run.push(found);
  }
  if (run.length < MIN_NOTES) return null;
  const last = run[run.length - 1];
  if ((hand[last].on - hand[i].on) / (run.length - 1) > MAX_STEP) return null;
  const mine = new Set(run);
  let others = 0;
  for (let j = i + 1; j < hand.length && hand[j].start <= hand[last].start + 0.01; j++) if (!mine.has(j) && hand[j].start > hand[i].start + TOGETHER && Math.abs(hand[j].midi - a) <= NEAR) others++;
  return others > MAX_OTHERS * run.length ? null : run;
}

/** Whether note k is the one below the main note. */
const below = (hand: PlayedNote[], k: number, midi: number, used: Set<number>) => k >= 0 && k < hand.length && !used.has(k) && !hand[k].pin && (hand[k].midi === midi - 1 || hand[k].midi === midi - 2);

/** The little turn a trill often begins or ends with (the note below, and the main note again) belongs to it. */
function turn(hand: PlayedNote[], run: number[], midi: number, used: Set<number>): void {
  const first = run[0];
  if (below(hand, first - 1, midi, used) && hand[first].start - hand[first - 1].start <= MAX_GAP && hand[first].start - hand[first - 1].start > TOGETHER) run.unshift(first - 1);
  const last = run[run.length - 1];
  const a = last + 1;
  const b = last + 2;
  if (!below(hand, a, midi, used) || hand[a].start - hand[last].start > MAX_GAP || b >= hand.length || hand[b].start - hand[a].start > MAX_GAP * 1.5) return;
  run.push(a);
  if (hand[b].midi === midi && !used.has(b) && !hand[b].pin && b + 1 < hand.length && hand[b + 1].start - hand[b].start <= MAX_GAP) run.push(b);
}
