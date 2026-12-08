/**
 * What the sheet shows besides the notes and the markings written on it (Settings → Sheet music):
 * dynamics read from how loud the notes are, chord symbols, and the pedal used for playback. All
 * of them are display only: they never change the notes or the sound. A tiny module without
 * imports, so the settings store can set it without loading the sheet maker. The app sets it from
 * the settings (dynamics on, chords and pedal off); until then everything is off (tests, tools).
 */
export interface SheetDisplay {
  /** Dynamics (p, mf, f …) and hairpins inferred from the notes' loudness (autoDynamics.ts). */
  dynamics: boolean;
  /** Chord symbols above the treble staff (chordSymbols.ts). */
  chords: boolean;
  /** The arrangement's pedal (what playback uses) written as pedal marks. */
  pedal: boolean;
}

export const SHEET_DISPLAY_OFF: SheetDisplay = { dynamics: false, chords: false, pedal: false };

let current: SheetDisplay = SHEET_DISPLAY_OFF;

/** The options in force (a new object only when something changed: buildSheet caches by it). */
export const sheetDisplay = (): SheetDisplay => current;

export function setSheetDisplay(patch: Partial<SheetDisplay>): void {
  const next = { ...current, ...patch };
  if (next.dynamics !== current.dynamics || next.chords !== current.chords || next.pedal !== current.pedal) current = next;
}
