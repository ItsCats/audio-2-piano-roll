/**
 * The synthetic test clip for the guitar transcription parity check: an original made-up riff (single
 * notes, a slide-like run and a few open chords on all six strings) rendered with the app's own
 * plucked-string synth (src/lib/guitar/pluck.ts) at 22.05 kHz. Deterministic, so the browser/Node port
 * and the Python reference (tests/guitar/parity_ref.py) hear exactly the same samples. No audio file
 * is stored anywhere: the clip is rebuilt from these notes.
 */
import { renderNotes } from '../../src/lib/guitar/pluck';
import { STANDARD_TUNING } from '../../src/lib/guitar/tuning';

export const CLIP_SR = 22050;
export const CLIP_SECONDS = 14;

/** [string (1 = high e), fret, start (s), length (s), velocity] */
const RIFF: [number, number, number, number, number][] = [
  // bar 1: open E5 power chord, then a walk up the low strings
  [6, 0, 0.3, 0.9, 0.9],
  [5, 2, 0.3, 0.9, 0.85],
  [4, 2, 0.3, 0.9, 0.8],
  [6, 3, 1.3, 0.35, 0.8],
  [5, 0, 1.7, 0.35, 0.8],
  [5, 2, 2.1, 0.35, 0.8],
  [5, 3, 2.5, 0.6, 0.85],
  // bar 2: a melody on the G and B strings around the 5th fret
  [3, 5, 3.3, 0.4, 0.8],
  [3, 7, 3.75, 0.4, 0.8],
  [2, 5, 4.2, 0.4, 0.85],
  [2, 8, 4.65, 0.5, 0.85],
  [1, 5, 5.2, 0.7, 0.9],
  [2, 8, 6.0, 0.3, 0.75],
  [2, 5, 6.35, 0.3, 0.75],
  [3, 7, 6.7, 0.6, 0.8],
  // bar 3: open chords (C, then G)
  [5, 3, 7.6, 1.2, 0.85],
  [4, 2, 7.62, 1.2, 0.8],
  [3, 0, 7.64, 1.2, 0.8],
  [2, 1, 7.66, 1.2, 0.8],
  [1, 0, 7.68, 1.2, 0.8],
  [6, 3, 9.0, 1.3, 0.9],
  [5, 2, 9.02, 1.3, 0.85],
  [4, 0, 9.04, 1.3, 0.8],
  [3, 0, 9.06, 1.3, 0.8],
  [2, 0, 9.08, 1.3, 0.8],
  [1, 3, 9.1, 1.3, 0.85],
  // bar 4: a high run and a long low note
  [1, 7, 10.6, 0.3, 0.85],
  [1, 8, 10.95, 0.3, 0.85],
  [1, 10, 11.3, 0.3, 0.9],
  [1, 12, 11.65, 0.8, 0.9],
  [6, 5, 12.5, 1.2, 0.9],
];

export interface ClipNote {
  string: number;
  fret: number;
  midi: number;
  start: number;
  dur: number;
  vel: number;
}

export const CLIP_NOTES: ClipNote[] = RIFF.map(([string, fret, start, dur, vel]) => ({ string, fret, midi: STANDARD_TUNING[string - 1] + fret, start, dur, vel }));

/** The clip's samples (mono, 22.05 kHz), with a little seeded noise like a real recording's floor. */
export function parityClip(): Float32Array {
  const y = renderNotes(CLIP_NOTES, CLIP_SR, CLIP_SECONDS, { seed: 7 });
  let a = 12345;
  for (let i = 0; i < y.length; i++) {
    a = (Math.imul(a, 1103515245) + 12345) >>> 0;
    y[i] = y[i] * 0.45 + ((a / 4294967296) * 2 - 1) * 0.0005;
  }
  return y;
}

/** 32-bit float mono WAV of `y` (for handing the clip to the Python reference). */
export function wavFloat32(y: Float32Array, sr: number): Uint8Array {
  const buf = new ArrayBuffer(44 + y.length * 4);
  const v = new DataView(buf);
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF');
  v.setUint32(4, 36 + y.length * 4, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 3, true); // IEEE float
  v.setUint16(22, 1, true);
  v.setUint32(24, sr, true);
  v.setUint32(28, sr * 4, true);
  v.setUint16(32, 4, true);
  v.setUint16(34, 32, true);
  str(36, 'data');
  v.setUint32(40, y.length * 4, true);
  for (let i = 0; i < y.length; i++) v.setFloat32(44 + i * 4, y[i], true);
  return new Uint8Array(buf);
}
