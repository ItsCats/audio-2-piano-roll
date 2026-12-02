/** Guitar constants: tuning, string names and colors. Strings are 1 (high e) … 6 (low E). */

/** Standard tuning, string 1 first: E4 B3 G3 D3 A2 E2. */
export const STANDARD_TUNING: readonly number[] = [64, 59, 55, 50, 45, 40];

/**
 * Tunings a recording can be transcribed in (the Import page's "Tuning"). The model hears standard
 * tuning; the recording is moved so its lowest string sounds as a standard low E, and the notes are
 * placed back on the real tuning (transcribe/retune.ts). All are standard-shaped from the A string up,
 * so the model's fingering carries over; the drop tunings lower the low string a whole step more.
 */
export interface TuningPreset {
  id: string;
  /** "Half step down (Eb)" */
  name: string;
  /** MIDI of each open string, string 1 first */
  tuning: readonly number[];
}

export const TUNING_PRESETS: readonly TuningPreset[] = [
  { id: 'standard', name: 'Standard (E A D G B E)', tuning: [64, 59, 55, 50, 45, 40] },
  { id: 'half-down', name: 'Half step down (Eb)', tuning: [63, 58, 54, 49, 44, 39] },
  { id: 'whole-down', name: 'Whole step down (D)', tuning: [62, 57, 53, 48, 43, 38] },
  { id: 'drop-d', name: 'Drop D', tuning: [64, 59, 55, 50, 45, 38] },
  { id: 'drop-cs', name: 'Drop C#', tuning: [63, 58, 54, 49, 44, 37] },
  { id: 'drop-c', name: 'Drop C', tuning: [62, 57, 53, 48, 43, 36] },
];

/** The preset with this tuning (null: another tuning). */
export function tuningPreset(tuning: readonly number[]): TuningPreset | null {
  return TUNING_PRESETS.find((p) => p.tuning.length === tuning.length && p.tuning.every((m, i) => m === tuning[i])) ?? null;
}

/** the highest capo the Import page offers */
export const MAX_CAPO = 9;
export const STRING_COUNT = 6;
/** Highest fret the app places notes on (the models output frets 0..19, or 0..23 for some). */
export const MAX_FRET = 24;

/** Short names, string 1 first. Lowercase e for the high string, as in tab. */
export const STRING_NAMES: readonly string[] = ['e', 'B', 'G', 'D', 'A', 'E'];
/** Long names for sentences ("the G string"). */
export const STRING_LONG_NAMES: readonly string[] = ['high E', 'B', 'G', 'D', 'A', 'low E'];

/**
 * String colors (Okabe-Ito, color-blind safe; the low E is lightened for the dark background) and an
 * ink color for text on each, picked for at least 4.5:1 contrast. Colors are never the only cue: every
 * lane has its string name and every note its fret number.
 */
export const STRING_COLORS: readonly { fill: string; ink: string }[] = [
  { fill: '#56B4E9', ink: '#06121c' }, // e
  { fill: '#CC79A7', ink: '#1b0713' }, // B
  { fill: '#F0E442', ink: '#1c1a02' }, // G
  { fill: '#009E73', ink: '#02140e' }, // D
  { fill: '#E69F00', ink: '#1d1300' }, // A
  { fill: '#2B84C6', ink: '#06121c' }, // E
];

/** Open-string pitch of `string` (1-based) with the capo. */
export function openPitch(tuning: readonly number[], string: number, capo = 0): number {
  return (tuning[string - 1] ?? STANDARD_TUNING[string - 1]) + capo;
}

/** Every (string, fret) that plays `midi`, lowest fret first. */
export function positionsFor(midi: number, tuning: readonly number[] = STANDARD_TUNING, capo = 0, maxFret = MAX_FRET): { string: number; fret: number }[] {
  const out: { string: number; fret: number }[] = [];
  for (let s = 1; s <= tuning.length; s++) {
    const f = midi - openPitch(tuning, s, capo);
    if (f >= 0 && f <= maxFret) out.push({ string: s, fret: f });
  }
  return out.sort((a, b) => a.fret - b.fret || b.string - a.string);
}

/** Lowest and highest pitch the guitar can play. */
export function guitarRange(tuning: readonly number[] = STANDARD_TUNING, capo = 0, maxFret = MAX_FRET): { lo: number; hi: number } {
  return { lo: Math.min(...tuning) + capo, hi: Math.max(...tuning) + capo + maxFret };
}

/**
 * Below this fret confidence (GuitarNote.conf: the model's mean posterior of the chosen fret) a note gets
 * the "check this note" edge. Measured 2026-11-28: on three GuitarSet recordings 0-5 % of the notes fall
 * below it; on the synthetic test clip most notes at a wrong pitch do.
 */
export const UNSURE_CONF = 0.5;

export function ordinal(n: number): string {
  const s = n % 100 >= 11 && n % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
  return `${n}${s}`;
}
