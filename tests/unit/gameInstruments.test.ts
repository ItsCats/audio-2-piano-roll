import { describe, expect, it } from 'vitest';
import {
  CHORDS,
  clampFretStart,
  clampPianoStart,
  fretsFor,
  GUITAR_MAX_FRET,
  guitarMidi,
  isBlack,
  noteName,
  pianoKeyOffset,
  pianoKeys,
  pianoTop,
  PIANO_HI,
  PIANO_LO,
  strum,
  whiteKeysFor,
} from '../../src/lib/games/instruments';

describe('mini piano layout', () => {
  it('names notes with middle C as C4', () => {
    expect(noteName(60)).toBe('C4');
    expect(noteName(61)).toBe('C#4');
    expect(noteName(21)).toBe('A0');
  });

  it('fits at least C to C and at most three octaves', () => {
    expect(whiteKeysFor(320)).toBe(8);
    expect(whiteKeysFor(44 * 15)).toBe(15);
    expect(whiteKeysFor(5000)).toBe(22);
  });

  it('lays out one octave plus a note: 8 white keys, the 5 black keys between them', () => {
    const k = pianoKeys(60, 8);
    expect(k.filter((x) => !x.black).map((x) => x.midi)).toEqual([60, 62, 64, 65, 67, 69, 71, 72]);
    expect(k.filter((x) => x.black).map((x) => [x.midi, x.slot])).toEqual([
      [61, 0],
      [63, 1],
      [66, 3],
      [68, 4],
      [70, 5],
    ]);
    expect(pianoTop(60, 8)).toBe(72);
    // no black key hangs off the right edge
    expect(pianoKeys(60, 6).some((x) => x.midi === 70)).toBe(false); // C..A: no A# past the last key
    expect(pianoKeys(60, 7).some((x) => x.midi === 70)).toBe(true);
  });

  it('keeps the keyboard inside the piano range', () => {
    expect(clampPianoStart(PIANO_HI, 8)).toBeLessThanOrEqual(PIANO_HI - 12);
    expect(pianoTop(clampPianoStart(PIANO_HI, 22), 22)).toBeLessThanOrEqual(PIANO_HI);
    expect(clampPianoStart(0, 8)).toBe(PIANO_LO);
    expect(isBlack(clampPianoStart(100, 15))).toBe(false);
  });

  it('maps the computer keyboard (A row white, Q row black)', () => {
    expect(pianoKeyOffset('a')).toBe(0);
    expect(pianoKeyOffset('W')).toBe(1);
    expect(pianoKeyOffset('k')).toBe(12);
    expect(pianoKeyOffset('q')).toBeNull();
    // every white-key letter lands on a white key from C
    for (const c of ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l', ';']) expect(isBlack(60 + pianoKeyOffset(c)!)).toBe(false);
    for (const c of ['w', 'e', 't', 'y', 'u', 'o', 'p']) expect(isBlack(60 + pianoKeyOffset(c)!)).toBe(true);
  });
});

describe('guitar', () => {
  it('pitches from string and fret (standard tuning, string 1 = high e)', () => {
    expect(guitarMidi(1, 0)).toBe(64);
    expect(guitarMidi(6, 0)).toBe(40);
    expect(guitarMidi(6, 5)).toBe(guitarMidi(5, 0));
  });

  it('shows 4 to 12 frets and keeps the window on the neck', () => {
    expect(fretsFor(320)).toBe(5);
    expect(fretsFor(100)).toBe(4);
    expect(fretsFor(2000)).toBe(12);
    expect(clampFretStart(0, 5)).toBe(1);
    expect(clampFretStart(30, 5)).toBe(GUITAR_MAX_FRET - 4);
  });

  it('strums chords from the lowest played string up, skipping muted strings', () => {
    const c = CHORDS.find((x) => x.name === 'C')!;
    const s = strum(c, 0.02);
    expect(s.map((n) => n.string)).toEqual([5, 4, 3, 2, 1]);
    expect(s.map((n) => n.delay)).toEqual([0, 0.02, 0.04, 0.06, 0.08]);
    // the C chord's notes are C, E, G
    expect(new Set(s.map((n) => guitarMidi(n.string, n.fret) % 12))).toEqual(new Set([0, 4, 7]));
  });

  it('every chord has the notes its name says', () => {
    const want: Record<string, number[]> = { Em: [4, 7, 11], G: [7, 11, 2], C: [0, 4, 7], D: [2, 6, 9], Am: [9, 0, 4], E: [4, 8, 11], A: [9, 1, 4], Dm: [2, 5, 9] };
    for (const c of CHORDS) {
      const pcs = new Set(strum(c).map((n) => guitarMidi(n.string, n.fret) % 12));
      expect([...pcs].sort(), c.name).toEqual([...new Set(want[c.name])].sort());
    }
  });
});
