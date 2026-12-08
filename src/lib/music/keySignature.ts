/** A song key from a key signature (sharps > 0, flats < 0) and mode, named as it is written. */
import type { KeyInfo } from './types';
import { prefersFlats } from './theory';

const MAJOR_TONIC = (fifths: number) => (((fifths * 7) % 12) + 12) % 12;
const NAMES_SHARP = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const NAMES_FLAT = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'G♭', 'G', 'A♭', 'A', 'B♭', 'B'];

export function keyFromSignature(fifths: number, mode: 'major' | 'minor'): KeyInfo {
  const tonic = mode === 'minor' ? (MAJOR_TONIC(fifths) + 9) % 12 : MAJOR_TONIC(fifths);
  const flats = fifths < 0 || (fifths === 0 && prefersFlats(tonic, mode));
  // seven flats in major is C♭ (its tonic is B's pitch class), seven sharps in minor A♯
  const name = fifths === -7 && mode === 'major' ? 'C♭' : (flats ? NAMES_FLAT : NAMES_SHARP)[tonic];
  return { tonic, mode, name: `${name} ${mode}`, confidence: 1, fifths };
}
