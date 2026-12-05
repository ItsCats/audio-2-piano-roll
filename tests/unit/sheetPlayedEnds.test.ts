import { describe, expect, it } from 'vitest';
import type { Note, SheetGridLock, TempoInfo } from '../../src/lib/music/types';
import { regularBeats } from '../../src/lib/music/beats';
import { gridParams, SHEET_RHYTHM } from '../../src/lib/sheet/grid';
import { buildScore } from '../../src/lib/sheet/score';
import { validSheet } from '../../src/lib/sheet/sanitize';
import { assignVoices } from '../../src/lib/sheet/voices';
import { LEVEL_RULES, PLAYED_HARD, type Chord, type QNote } from '../../src/lib/sheet/types';

// 120 BPM: a quarter is 0.5 s
const tempo = (source: TempoInfo['source']): TempoInfo => ({ bpm: 120, beats: regularBeats(120, 0, 30), beatsPerBar: 4, downbeatIndex: 0, confidence: 1, source });
const Q = 0.5;
let nid = 1;
const note = (midi: number, q: number, lenQ: number, hand: Note['hand'] = 'R'): Note => ({ id: nid++, midi, start: q * Q, dur: lenQ * Q, vel: 0.7, hand });

/** The right-hand chord holding `midi`, written in the Hard sheet. */
function chordOf(notes: Note[], source: TempoInfo['source'], midi: number, lock?: SheetGridLock): Chord {
  const s = buildScore({ notes, tempo: tempo(source), duration: 20, level: 'hard', lock });
  return s.staves[0].voices.flat().find((c) => c.midis.includes(midi))!;
}

describe('Hard on played timing: note ends before rests', () => {
  // a 16th and an 8th-and-a-bit, then a rest until beat 3
  const run = () => [note(60, 0, 0.25), note(62, 0.25, 0.45), note(64, 2, 1), note(48, 0, 4, 'L')];

  it('end on the 8th grid before a rest (no 16th rest), only for played timing', () => {
    expect(chordOf(run(), 'estimated', 62).off).toBe(12); // dotted 8th from the 2nd 16th: no 16th rest after it
    expect(chordOf(run(), 'midi', 62).off).toBe(9); // a written-out file keeps its exact ends
  });

  it('close an 8th rest when the note then reads as one plain value', () => {
    // a quarter played a little short (an 8th note + an 8th rest at 16th precision), the next note on beat 2
    const notes = [note(60, 0, 0.45), note(62, 1, 1), note(48, 0, 0.5, 'L'), note(50, 0.5, 0.5, 'L')];
    expect(chordOf(notes, 'estimated', 60)).toMatchObject({ on: 0, off: 12 });
    expect(chordOf(notes, 'midi', 60)).toMatchObject({ on: 0, off: 6 });
  });

  it('never makes a dotted or tied note to close a rest', () => {
    // from the "and" of beat 1 to the "and" of beat 2, then an 8th rest: closing it would make a
    // dotted quarter off the beat (an 8th tied to a quarter), so the rest stays
    const notes = [note(60, 0.5, 0.95), note(62, 2, 1), note(48, 0, 0.5, 'L'), note(50, 1.5, 0.5, 'L')];
    expect(chordOf(notes, 'estimated', 60)).toMatchObject({ on: 6, off: 18 });
  });

  it('keeps the old rules on sheets edited before them (a grid lock without `rhythm`)', () => {
    const notes = run();
    const lock = gridParams(tempo('estimated'), 20, notes);
    expect(lock.rhythm).toBe(SHEET_RHYTHM);
    expect(chordOf(notes, 'estimated', 62, lock).off).toBe(12);
    const { rhythm: _, ...old } = lock;
    expect(chordOf(notes, 'estimated', 62, old).off).toBe(9);
  });

  it('only on Hard', () => {
    const notes = run();
    const s = buildScore({ notes, tempo: tempo('estimated'), duration: 20, level: 'medium' });
    const t = buildScore({ notes, tempo: tempo('midi'), duration: 20, level: 'medium' });
    expect(s.staves).toEqual(t.staves);
  });
});

describe('plain fill (voices)', () => {
  const ctx = (plain?: (on: number, off: number) => boolean) => ({ beatLen: 12, isBeat: (p: number) => p % 12 === 0, tripletQuarters: new Set<number>(), plain });
  const q = (midi: number, on: number, off: number): QNote => ({ midi, on, off, staff: 1 });
  const rules = { ...LEVEL_RULES.hard, ...PLAYED_HARD };

  it('closes a gap up to plainFill only when the note is then one plain value', () => {
    const notes = [q(60, 0, 6), q(62, 12, 24)];
    expect(assignVoices(notes, 1, rules, ctx(() => true))[0][0].off).toBe(12);
    expect(assignVoices(notes, 1, rules, ctx(() => false))[0][0].off).toBe(6);
    expect(assignVoices(notes, 1, rules, ctx())[0][0].off).toBe(6);
    expect(assignVoices(notes, 1, LEVEL_RULES.hard, ctx(() => true))[0][0].off).toBe(6);
  });

  it('leaves a rest that starts on a beat', () => {
    const notes = [q(60, 0, 12), q(62, 18, 24)];
    expect(assignVoices(notes, 1, rules, ctx(() => true))[0][0].off).toBe(12);
  });
});

describe('grid lock from storage', () => {
  const lock = { v: 1, grid: { beats: [0, 0.5, 1], db: 0, bpm: 120, beatsPerBar: 4, beatUnit: 4, originQ: 0, pickup: 0 } };

  it('keeps swing and the rhythm rules', () => {
    expect(validSheet({ ...lock, grid: { ...lock.grid, swing: 0.66, rhythm: 1 } })!.grid).toMatchObject({ swing: 0.66, rhythm: 1 });
  });

  it('drops damaged values (the lock itself stays)', () => {
    const g = validSheet({ ...lock, grid: { ...lock.grid, swing: 3, rhythm: 'x' } })!.grid;
    expect(g.swing).toBeUndefined();
    expect(g.rhythm).toBeUndefined();
    expect(validSheet(lock)!.grid).toEqual(lock.grid);
  });
});
