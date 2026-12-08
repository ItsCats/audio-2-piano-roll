/**
 * Write mode on the sheet: notes typed at a cursor, one per key press (A–G), like a notation
 * program's note input. Pure operations on the Song notes, as in edit.ts: each returns the edit
 * (one undo step, or null when the notes don't change) and where the cursor goes next.
 *
 * The cursor is a written position (divisions) per hand: the right hand writes on the treble staff,
 * the left hand on the bass staff. Writing overwrites: the hand's notes starting under the new note
 * go, and a note still sounding into it is cut where it starts. When the cursor reaches the last
 * bar, four more empty bars are added in the same step.
 */
import type { Hand, Note } from '../music/types';
import { newNoteId } from '../music/cleanup';
import { cutAt, finish, placeAt, spanOf, velocityNear, type SheetCtx, type SheetEditResult } from './edit';
import { keyAt } from './keys';
import { diatonicToMidi } from './pitch';
import { diatonic, keyAlter, spell, STEPS, type Step } from './spelling';

export type WriteHand = 'R' | 'L';
export type Letter = Step;

export interface WriteResult {
  /** The edit to run (one undo step), or null: the notes and bars stay as they are. */
  edit: SheetEditResult | null;
  /** Where the hand's cursor goes. */
  cursor: number;
}

/** Bars added at once when the cursor reaches the last bar. */
export const GROW_BARS = 4;

/** Where the first note of a hand is written near: C5 (treble staff) and C3 (bass staff). */
export const FIRST_NEAR: Record<WriteHand, number> = { R: 72, L: 48 };

const PIANO_LO = 21;
const PIANO_HI = 108;

/** The key signature in force at a position (fifths, and the minor tonic for spelling). */
function keyHere(ctx: SheetCtx, pos: number) {
  return keyAt(ctx.score, Math.min(ctx.score.measureCount - 1, ctx.score.time.measureOf(pos)));
}

/** A letter's MIDI number in a diatonic octave, with the key signature's sharp or flat. */
function letterIn(letter: Letter, octave: number, fifths: number): number {
  const step = STEPS.indexOf(letter);
  return diatonicToMidi(octave * 7 + step, keyAlter(step, fifths));
}

/** Moves a pitch by octaves onto the piano (A0–C8). */
const onPiano = (midi: number) => {
  let m = midi;
  while (m < PIANO_LO) m += 12;
  while (m > PIANO_HI) m -= 12;
  return m;
};

/**
 * The note a letter means: the key signature's sharp or flat on it (F in G major is F♯), in the
 * octave that puts it closest (in letters, at most a fourth away) to the previous note of the hand,
 * or to C5 (right hand) / C3 (left hand) for its first note.
 */
export function letterToMidi(letter: Letter, prevMidi: number | null, fifths: number, hand: WriteHand, minorTonic?: number): number {
  const ref = prevMidi ?? FIRST_NEAR[hand];
  const refDn = diatonic(spell(ref, fifths, minorTonic));
  const step = STEPS.indexOf(letter);
  // the letter's diatonic numbers around the reference: the nearest one (never a tie: 7 letters)
  let best = refDn - (((refDn - step) % 7) + 7) % 7;
  if (refDn - best > 3) best += 7;
  return onPiano(diatonicToMidi(best, keyAlter(step, fifths)));
}

/** A chord tone added by letter: the nearest one above `below` (the chord's last added note). */
export function chordToneMidi(letter: Letter, below: number, fifths: number): number {
  for (let oct = -1; oct <= 9; oct++) {
    const m = letterIn(letter, oct, fifths);
    if (m > below) return m <= PIANO_HI ? m : onPiano(m);
  }
  return onPiano(letterIn(letter, 4, fifths));
}

const handNotes = (ctx: SheetCtx, hand: WriteHand) => ctx.song.arrangements[ctx.level].notes.filter((n) => n.hand === hand);

/**
 * The hand's notes with [from, to) cleared: notes starting inside go, a note sounding into `from`
 * is cut there. `touched` gets the cut ones.
 */
function clearSpan(ctx: SheetCtx, hand: WriteHand, from: number, to: number, touched: Set<number>): Note[] {
  const out: Note[] = [];
  for (const n of ctx.song.arrangements[ctx.level].notes) {
    if (n.hand !== hand) {
      out.push(n);
      continue;
    }
    const s = spanOf(ctx, n);
    if (s.on >= from && s.on < to) continue;
    if (s.on < from && s.off > from) {
      out.push(cutAt(ctx, n, s, from));
      touched.add(n.id);
      continue;
    }
    out.push(n);
  }
  return out;
}

/** Four more bars when `cursor` is in (or past) the last bar: the bar count and the song's new length. */
function grow(ctx: SheetCtx, cursor: number, res: SheetEditResult | null): SheetEditResult | null {
  const t = ctx.score.time;
  const count = Math.max(ctx.score.measureCount, res?.bars ?? 0);
  if (t.measureOf(cursor) < count - 1) return res;
  const bars = count + GROW_BARS;
  const end = t.posToTime(t.measureStart(bars));
  const duration = Math.max(res?.duration ?? ctx.song.duration, end);
  return { ...(res ?? { notes: ctx.song.arrangements[ctx.level].notes }), bars, ...(duration > ctx.song.duration + 1e-9 ? { duration } : {}) };
}

/**
 * A new note of the hand at written positions (pinned there; the end fitted to the grid). `vel`: how
 * hard it was played (a MIDI keyboard), else the loudness of the music around it.
 */
function newNote(ctx: SheetCtx, hand: WriteHand, midi: number, on: number, off: number, vel?: number): Note {
  const start = ctx.score.time.posToTime(on);
  const v = vel !== undefined ? Math.max(0.01, Math.min(1, vel)) : velocityNear(ctx, start, hand as Hand, on);
  const base: Note = { id: newNoteId(), midi: onPiano(midi), start, dur: 0.1, vel: v, hand };
  return placeAt(ctx, base, on, off);
}

/**
 * Writes a note at the cursor: the hand's notes under it are replaced, and the cursor moves past it
 * (the note is selected afterwards).
 */
export function writeOp(ctx: SheetCtx, at: { cursor: number; hand: WriteHand; midi: number; len: number; vel?: number }): WriteResult {
  const on = Math.max(0, at.cursor);
  const n = newNote(ctx, at.hand, at.midi, on, on + Math.max(1, at.len), at.vel);
  const touched = new Set<number>([n.id]);
  const notes = clearSpan(ctx, at.hand, on, n.pin!.off, touched);
  const res = finish(ctx, [...notes, n], touched, [n.id]);
  const cursor = n.pin!.off;
  return { edit: grow(ctx, cursor, res), cursor };
}

/** The hand's last chord ending exactly at the cursor (the notes that start latest among those), or none. */
export function chordEndingAt(ctx: SheetCtx, hand: WriteHand, cursor: number): { on: number; notes: Note[] } | null {
  let on = -1;
  let notes: Note[] = [];
  for (const n of handNotes(ctx, hand)) {
    const s = spanOf(ctx, n);
    if (s.off !== cursor || s.on >= cursor) continue;
    if (s.on > on) {
      on = s.on;
      notes = [n];
    } else if (s.on === on) notes.push(n);
  }
  return notes.length ? { on, notes } : null;
}

/**
 * Adds a tone to the chord just written (the hand's chord ending at the cursor), with its start and
 * length; the cursor stays. Null when no chord ends there (the caller writes a note instead).
 * `midi` null: the tone is the letter's nearest above `below`.
 */
export function chordOp(ctx: SheetCtx, at: { cursor: number; hand: WriteHand; letter: Letter; below?: number | null }): (WriteResult & { midi: number }) | null {
  const chord = chordEndingAt(ctx, at.hand, at.cursor);
  if (!chord) return null;
  const k = keyHere(ctx, chord.on);
  const top = chord.notes.reduce((a, b) => (b.midi > a.midi ? b : a)).midi;
  const below = at.below !== undefined && at.below !== null && chord.notes.some((n) => n.midi === at.below) ? at.below : top;
  const midi = chordToneMidi(at.letter, below, k.fifths);
  if (chord.notes.some((n) => n.midi === midi)) return { edit: null, cursor: at.cursor, midi };
  const n = newNote(ctx, at.hand, midi, chord.on, at.cursor);
  const res = finish(ctx, [...ctx.song.arrangements[ctx.level].notes, n], new Set([n.id]), [...chord.notes.map((x) => x.id), n.id]);
  return { edit: res, cursor: at.cursor, midi };
}

/**
 * Adds a tone of an exact pitch (an on-screen piano key) to the chord just written; the cursor
 * stays. Null when no chord of the hand ends at the cursor.
 */
export function chordPitchOp(ctx: SheetCtx, at: { cursor: number; hand: WriteHand; midi: number; vel?: number }): WriteResult | null {
  const chord = chordEndingAt(ctx, at.hand, at.cursor);
  if (!chord) return null;
  const midi = onPiano(at.midi);
  if (chord.notes.some((n) => n.midi === midi)) return { edit: null, cursor: at.cursor };
  const n = newNote(ctx, at.hand, midi, chord.on, at.cursor, at.vel);
  return { edit: finish(ctx, [...ctx.song.arrangements[ctx.level].notes, n], new Set([n.id]), [...chord.notes.map((x) => x.id), n.id]), cursor: at.cursor };
}

/**
 * A piano key at the cursor: that exact pitch (no key-signature guess), written like a letter, or
 * added to the chord just written (`chord`: Shift+click, or the Chord toggle on a phone). With no
 * chord ending at the cursor a chord tone is written as a new note. `chord` in the result: it was
 * added to a chord.
 */
export function writePitchOp(ctx: SheetCtx, at: { cursor: number; hand: WriteHand; midi: number; len: number; chord?: boolean; vel?: number }): WriteResult & { chord: boolean } {
  if (at.chord) {
    const r = chordPitchOp(ctx, at);
    if (r) return { ...r, chord: true };
  }
  return { ...writeOp(ctx, { cursor: at.cursor, hand: at.hand, midi: onPiano(at.midi), len: at.len, vel: at.vel }), chord: false };
}

/**
 * The first key (a C) of the on-screen piano for a hand: the right hand from C4 (to C6 with two
 * octaves), the left hand from C2 (to C4); a narrow piano (about an octave) starts the left hand
 * at C3, around the bass staff. With `near` (the hand's last note): the octave that shows it.
 */
export function pianoStartFor(hand: WriteHand, whites: number, near?: number | null): number {
  const base = hand === 'R' ? 60 : whites >= 14 ? 36 : 48;
  if (near === null || near === undefined) return base;
  const span = Math.max(1, Math.floor(whites / 7)) * 12;
  let s = base;
  while (near < s && s > 24) s -= 12;
  while (near >= s + span && s + 12 <= 96) s += 12;
  return s;
}

/** A rest at the cursor: the hand's notes in its span go (a note sounding into it is cut); the cursor moves past it. */
export function restOp(ctx: SheetCtx, at: { cursor: number; hand: WriteHand; len: number }): WriteResult {
  const on = Math.max(0, at.cursor);
  const cursor = on + Math.max(1, at.len);
  const touched = new Set<number>();
  const before = ctx.song.arrangements[ctx.level].notes;
  const notes = clearSpan(ctx, at.hand, on, cursor, touched);
  const changed = notes.length !== before.length || touched.size > 0;
  const res = changed ? { ...finish(ctx, notes, touched, []), deletes: true as const } : null;
  return { edit: grow(ctx, cursor, res), cursor };
}

/**
 * Backspace: the hand's chord ending at the cursor (the last thing written) goes and the cursor
 * moves to its start; with none there the cursor moves back by `len`.
 */
export function backspaceOp(ctx: SheetCtx, at: { cursor: number; hand: WriteHand; len: number }): WriteResult {
  const chord = chordEndingAt(ctx, at.hand, at.cursor);
  if (!chord) return { edit: null, cursor: Math.max(0, at.cursor - Math.max(1, at.len)) };
  const ids = new Set(chord.notes.map((n) => n.id));
  return { edit: { notes: ctx.song.arrangements[ctx.level].notes.filter((n) => !ids.has(n.id)), select: [], deletes: true }, cursor: chord.on };
}

/** The cursor moved by a length (← / →), never before the start. */
export const cursorStep = (cursor: number, len: number, dir: 1 | -1): number => Math.max(0, cursor + dir * Math.max(1, len));

/** The cursor at the previous / next bar start (Shift+← / →): back goes to this bar's start first. */
export function barStep(ctx: SheetCtx, cursor: number, dir: 1 | -1): number {
  const t = ctx.score.time;
  const m = t.measureOf(cursor);
  if (dir > 0) return t.measureStart(m + 1);
  const a = t.measureStart(m);
  return cursor > a ? a : t.measureStart(Math.max(0, m - 1));
}

/**
 * Where a click on the staff writes a note of `len`: on that length's grid in the bar (8ths for an
 * 8th, beats for a quarter or longer, 16ths otherwise), counted from the bar line, or back from it in
 * a pickup bar. A click within half a step of the hand's cursor writes at the cursor.
 */
export function snapForLength(ctx: SheetCtx, pos: number, len: number, cursor?: number): number {
  const t = ctx.score.time;
  const m = t.measureOf(pos);
  const a = t.measureStart(m);
  const end = a + t.measureLenAt(m);
  const mt = t.meterAt(m);
  const step = len >= mt.beatLen ? mt.beatLen : len >= 12 ? (mt.compound ? 6 : 12) : len === 6 || len === 4 || len === 3 ? len : len === 8 ? 4 : 3;
  if (cursor !== undefined && cursor >= a && cursor < end && Math.abs(pos - cursor) < step / 2) return cursor;
  // the grid runs from the bar line; a short (pickup) bar's grid ends at its closing bar line
  const anchor = t.measureLenAt(m) < mt.measureLen && m === 0 ? end : a;
  let p = anchor + Math.round((pos - anchor) / step) * step;
  while (p < a) p += step;
  while (p >= end) p -= step;
  return p >= a ? p : pos;
}

/** Where a hand's cursor starts: after its last note (the start when it has none). */
export function cursorStart(ctx: SheetCtx, hand: WriteHand): number {
  let end = 0;
  for (const n of handNotes(ctx, hand)) end = Math.max(end, spanOf(ctx, n).off);
  return end;
}

/** The pitch the next letter of a hand is written near: its note starting last before the cursor (top note right, bottom note left). */
export function prevMidiAt(ctx: SheetCtx, hand: WriteHand, cursor: number): number | null {
  let on = -1;
  let midi: number | null = null;
  for (const n of handNotes(ctx, hand)) {
    const s = spanOf(ctx, n);
    if (s.on >= cursor) continue;
    if (s.on > on || (s.on === on && midi !== null && (hand === 'R' ? n.midi > midi : n.midi < midi))) {
      on = s.on;
      midi = n.midi;
    }
  }
  return midi;
}

/** The written length of the next note: `base` (a palette value), as a triplet (8th and quarter only, not in 6/8 …). */
export function writeLength(ctx: SheetCtx | null, base: number, triplet: boolean, at = 0): number {
  if (!triplet || (base !== 6 && base !== 12)) return base;
  if (ctx && (ctx.level === 'easy' || ctx.score.time.compound || (ctx.score.time.changes && ctx.score.time.meterAt(ctx.score.time.measureOf(at)).compound))) return base;
  return (base * 2) / 3;
}

/** Dotted lengths of the palette and their plain values. */
export const DOTTED: Record<number, number> = { 9: 6, 18: 12, 36: 24, 72: 48 };
/** "." on a length: dotted on or off (a 16th has no dotted value here). */
export function toggleDot(len: number): number {
  if (DOTTED[len]) return DOTTED[len];
  return len === 6 || len === 12 || len === 24 || len === 48 ? len * 1.5 : len;
}

/** Bar and beat of a position (bar numbers as on the sheet: a pickup is bar 0), for the status line. */
export function barBeat(ctx: SheetCtx, pos: number): { bar: number; beat: string } {
  const t = ctx.score.time;
  const m = t.measureOf(pos);
  const mt = t.meterAt(m);
  // a pickup counts its beats as the end of a full bar (a one-beat pickup in 4/4 is beat 4)
  const start = m === 0 && t.pickup ? t.pickup - mt.measureLen : t.measureStart(m);
  const x = (pos - start) / mt.beatLen;
  const whole = Math.floor(x + 1e-9);
  const frac = x - whole;
  const FR: [number, string][] = [
    [1 / 4, '¼'],
    [1 / 3, '⅓'],
    [1 / 2, '½'],
    [2 / 3, '⅔'],
    [3 / 4, '¾'],
  ];
  const f = frac < 1e-6 ? '' : (FR.find(([v]) => Math.abs(v - frac) < 1e-6)?.[1] ?? '+');
  return { bar: m + (t.pickup ? 0 : 1), beat: `${whole + 1}${f}` };
}

