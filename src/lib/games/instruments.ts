/**
 * The free-play instruments in "Play a game while you wait" (a mini piano and a guitar): their layout
 * and key maps. No audio here (lib/games/instrumentAudio.ts plays them), so it can be tested on its own.
 */

export type InstrumentId = 'piano' | 'guitar';

const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
/** semitones that are black keys */
const BLACK = new Set([1, 3, 6, 8, 10]);

export const isBlack = (midi: number) => BLACK.has(((midi % 12) + 12) % 12);
/** "C4" (middle C = MIDI 60) */
export const noteName = (midi: number) => `${NAMES[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 1}`;

// ---------------------------------------------------------------- piano

/** the lowest and highest note the mini piano reaches (the upright samples' range) */
export const PIANO_LO = 24;
export const PIANO_HI = 108;
/** narrowest white key on screen (CSS px): a comfortable finger */
export const MIN_WHITE_PX = 44;

/** How many white keys fit in `width` CSS px: at least an octave and a note (C to C), at most three octaves. */
export function whiteKeysFor(width: number): number {
  return Math.max(8, Math.min(22, Math.floor(width / MIN_WHITE_PX)));
}

export interface PianoKey {
  midi: number;
  black: boolean;
  /** white keys: index from the left; black keys: the white key to their left */
  slot: number;
}

/** The keys from `start` (a white key) over `whites` white keys, with the black keys between them. */
export function pianoKeys(start: number, whites: number): PianoKey[] {
  const out: PianoKey[] = [];
  let slot = -1;
  for (let m = isBlack(start) ? start - 1 : start; ; m++) {
    if (isBlack(m)) {
      // a black key only between two white keys on screen
      if (slot >= 0 && slot < whites - 1) out.push({ midi: m, black: true, slot });
      continue;
    }
    slot++;
    if (slot >= whites) break;
    out.push({ midi: m, black: false, slot });
  }
  return out;
}

/** The highest note of a keyboard from `start` over `whites` white keys. */
export function pianoTop(start: number, whites: number): number {
  const keys = pianoKeys(start, whites);
  return keys.length ? Math.max(...keys.map((k) => k.midi)) : start;
}

/** The first note shown: a C, moved by octaves, kept inside the piano's range. */
export function clampPianoStart(start: number, whites: number): number {
  let s = start;
  while (s > PIANO_LO && pianoTop(s, whites) > PIANO_HI) s -= 12;
  return Math.max(PIANO_LO, s);
}

/**
 * The computer keyboard as a piano (the usual layout in music apps): the A row is the white keys from
 * the first C shown, the Q row above it the black keys.
 */
export const PIANO_COMPUTER_KEYS: Record<string, number> = {
  a: 0,
  w: 1,
  s: 2,
  e: 3,
  d: 4,
  f: 5,
  t: 6,
  g: 7,
  y: 8,
  h: 9,
  u: 10,
  j: 11,
  k: 12,
  o: 13,
  l: 14,
  p: 15,
  ';': 16,
  "'": 17,
};

/** The semitone (from the first C shown) of a key press, or null. */
export function pianoKeyOffset(key: string): number | null {
  const v = PIANO_COMPUTER_KEYS[key.toLowerCase()];
  return v === undefined ? null : v;
}

// ---------------------------------------------------------------- guitar

/** open strings in standard tuning, string 1 (high e) first */
export const GUITAR_OPEN = [64, 59, 55, 50, 45, 40];
export const GUITAR_STRING_NAMES = ['e', 'B', 'G', 'D', 'A', 'E'];
/** the highest fret the guitar shows */
export const GUITAR_MAX_FRET = 20;
/** the fretboard's narrowest fret column (CSS px) */
export const MIN_FRET_PX = 46;
/** the open-string column's width (CSS px) */
export const OPEN_COL_PX = 48;

export const guitarMidi = (string: number, fret: number) => GUITAR_OPEN[string - 1] + fret;

/** How many fretted columns fit next to the open strings in `width` CSS px (4 to 12). */
export function fretsFor(width: number): number {
  return Math.max(4, Math.min(12, Math.floor((width - OPEN_COL_PX) / MIN_FRET_PX)));
}

/** The first fret shown, kept between 1 and the last one that still shows `count` frets. */
export function clampFretStart(first: number, count: number): number {
  return Math.max(1, Math.min(GUITAR_MAX_FRET - count + 1, Math.round(first)));
}

/** fret-board dots (single; 12 has two) */
export const FRET_DOTS = [3, 5, 7, 9, 12, 15, 17, 19];

export interface Chord {
  name: string;
  /** frets, string 1 (high e) first; null = not played */
  frets: (number | null)[];
}

/** open chords anyone can play first */
export const CHORDS: Chord[] = [
  { name: 'Em', frets: [0, 0, 0, 2, 2, 0] },
  { name: 'G', frets: [3, 0, 0, 0, 2, 3] },
  { name: 'C', frets: [0, 1, 0, 2, 3, null] },
  { name: 'D', frets: [2, 3, 2, 0, null, null] },
  { name: 'Am', frets: [0, 1, 2, 2, 0, null] },
  { name: 'E', frets: [0, 0, 1, 2, 2, 0] },
  { name: 'A', frets: [0, 2, 2, 2, 0, null] },
  { name: 'Dm', frets: [1, 3, 2, 0, null, null] },
];

/** A down-strum: the chord's notes from the lowest string up, `gap` seconds apart. */
export function strum(chord: Chord, gap = 0.018): { string: number; fret: number; delay: number }[] {
  const out: { string: number; fret: number; delay: number }[] = [];
  for (let s = 6; s >= 1; s--) {
    const f = chord.frets[s - 1];
    if (f === null || f === undefined) continue;
    out.push({ string: s, fret: f, delay: out.length * gap });
  }
  return out;
}
