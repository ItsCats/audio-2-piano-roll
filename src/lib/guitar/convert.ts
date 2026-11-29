/**
 * Guitar notes ↔ piano notes. A guitar part shows on the piano roll and the sheet as ordinary piano
 * notes (guitarToPiano, hands split by pitch as for any transcription); the song's piano notes become a
 * guitar part with partFromPiano (moved into the guitar's range by octaves, then fingered).
 */
import type { Difficulty, Note, Song } from '../music/types';
import type { GuitarNote, GuitarPart, GuitarSource } from './types';
import { assignFingering, assignFingers, FINGERING_PRESETS, type FingeringStyle } from './fingering';
import { STANDARD_TUNING, guitarRange, openPitch } from './tuning';
import { assignHands } from '../music/hands';
import { newNoteId, sortNotes } from '../music/cleanup';
import { newId } from '../storage/db';

/** The guitar notes as piano notes (new ids, hands by pitch). */
export function guitarToPiano(notes: readonly GuitarNote[], duration: number): Note[] {
  const raw: Note[] = notes.map((n) => ({ id: newNoteId(), midi: n.midi, start: n.start, dur: n.dur, vel: n.vel, hand: 'R' }));
  return sortNotes(assignHands(sortNotes(raw), duration));
}

/**
 * The notes the player plays for a guitar part: Note-shaped, with the guitar note's id (the synth
 * looks the string up by it) and all in one "hand", so hand muting never silences the guitar.
 */
export function guitarPlayNotes(notes: readonly GuitarNote[]): Note[] {
  return notes.map((n) => ({ id: n.id, midi: n.midi, start: n.start, dur: n.dur, vel: n.vel, hand: 'R' as const }));
}

/** Moves a pitch into [lo, hi] by octaves (null: no octave fits, which cannot happen for a 2-octave range). */
function intoRange(midi: number, lo: number, hi: number): number | null {
  let m = midi;
  while (m < lo) m += 12;
  while (m > hi) m -= 12;
  return m >= lo ? m : null;
}

/**
 * A guitar part from piano notes: pitches outside the guitar's range move by octaves into it, exact
 * duplicates that creates are merged, at most six notes sound together (the highest and the lowest
 * are kept first), then every note gets a string and fret.
 */
export function partFromNotes(
  piano: readonly Pick<Note, 'midi' | 'start' | 'dur' | 'vel'>[],
  source: GuitarSource,
  opts: { tuning?: readonly number[]; capo?: number; style?: FingeringStyle; name?: string } = {},
): GuitarPart {
  const tuning = [...(opts.tuning ?? STANDARD_TUNING)];
  const capo = opts.capo ?? 0;
  const { lo, hi } = guitarRange(tuning, capo, 19);
  const moved: { midi: number; start: number; dur: number; vel: number }[] = [];
  const seen = new Set<string>();
  for (const n of [...piano].sort((a, b) => a.start - b.start || a.midi - b.midi)) {
    const m = intoRange(n.midi, lo, hi);
    if (m === null) continue;
    const key = `${m}@${Math.round(n.start * 50)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    moved.push({ midi: m, start: n.start, dur: Math.max(0.03, n.dur), vel: n.vel });
  }
  const fing = assignFingering(moved, tuning, capo, FINGERING_PRESETS[opts.style ?? 'follow']);
  let id = 1;
  const notes: GuitarNote[] = [];
  moved.forEach((n, i) => {
    const p = fing[i];
    if (!p) return;
    notes.push({ id: id++, midi: n.midi, start: n.start, dur: n.dur, vel: n.vel, string: p.string, fret: p.fret });
  });
  return {
    v: 1,
    id: newId(),
    name: opts.name ?? 'Guitar',
    tuning,
    capo,
    source,
    estimated: false,
    notes: assignFingers(notes),
    createdAt: Date.now(),
  };
}

/** "Show as guitar": a guitar part from one level of the song's piano notes. */
export function partFromPiano(song: Pick<Song, 'arrangements' | 'transcription'>, level: Difficulty, style: FingeringStyle = 'follow'): GuitarPart {
  const part = partFromNotes(song.arrangements[level].notes, { kind: 'from-piano', level }, { style });
  part.estimated = song.transcription.estimated;
  return part;
}

/** Re-fingers a part (keeping notes the user fixed) after a change of style, tuning or capo. */
export function refinger(part: GuitarPart, style: FingeringStyle = 'follow'): GuitarPart {
  const fing = assignFingering(part.notes, part.tuning, part.capo, FINGERING_PRESETS[style]);
  // a note the search could not place keeps its string and fret
  const notes = part.notes.map((n, i) => {
    const f = fing[i];
    return f && (f.string !== n.string || f.fret !== n.fret) ? withHeard(part, n, f.string, f.fret) : n;
  });
  return { ...part, notes: assignFingers(notes) };
}

/**
 * A note moved to another string and fret. In a transcribed part the note remembers where the model
 * heard it (`heard`, set once), so "Back to what the model heard" can put it back.
 */
export function withHeard(part: Pick<GuitarPart, 'source'>, n: GuitarNote, string: number, fret: number): GuitarNote {
  const out: GuitarNote = { ...n, string, fret };
  if (part.source.kind === 'transcribed' && !n.heard) out.heard = { string: n.string, fret: n.fret };
  return out;
}

/** Every moved note back on the string and fret the model heard it on (deleted notes stay deleted). */
export function backToHeard(part: GuitarPart): GuitarPart {
  const notes = part.notes.map((n) => {
    if (!n.heard) return n;
    const { heard, fixed: _f, ...rest } = n;
    void _f;
    return { ...rest, string: heard.string, fret: heard.fret };
  });
  return { ...part, notes: assignFingers(notes) };
}

/** Other ways to play the same pitch: every string where the fret is 0..maxFret. */
export function alternatives(part: Pick<GuitarPart, 'tuning' | 'capo'>, n: Pick<GuitarNote, 'midi'>, maxFret = 24): { string: number; fret: number }[] {
  const out: { string: number; fret: number }[] = [];
  for (let s = 1; s <= part.tuning.length; s++) {
    const f = n.midi - openPitch(part.tuning, s, part.capo);
    if (f >= 0 && f <= maxFret) out.push({ string: s, fret: f });
  }
  return out;
}
