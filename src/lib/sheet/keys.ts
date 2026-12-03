/** Key signatures of a Score by measure (Song.sheet.keys), and their minor-key tonic. */
import { spellChord, type Spelled } from './spelling';
import type { KeySig, Score } from './types';

/** The pitch class of the tonic of a minor key with this signature. */
export const minorTonicOf = (fifths: number): number => ((((fifths * 7) % 12) + 12 + 9) % 12);

/** The key signature in force in measure m. */
export function keyAt(score: Pick<Score, 'keys' | 'fifths' | 'mode' | 'minorTonic'>, m: number): KeySig {
  const ks = score.keys;
  if (!ks || ks.length <= 1) return ks?.[0] ?? { measure: 0, fifths: score.fifths, mode: score.mode, minorTonic: score.minorTonic };
  let lo = 0;
  let hi = ks.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (ks[mid].measure <= m) lo = mid;
    else hi = mid - 1;
  }
  return ks[lo];
}

const inScale = (pc: number, fifths: number) => [0, 2, 4, 5, 7, 9, 11].includes((((pc - fifths * 7) % 12) + 12) % 12);

/**
 * Spelling of a chord starting in measure m: as in the measure's key signature, except that a note
 * outside it which belongs to the nearby key the measure borrows from (Score.spellKeys) is spelled
 * as in that key (A♭ rather than G♯ next to an E♭). Other notes keep their usual spelling, so a
 * diminished chord or a bass note from another chord is not respelled.
 */
export function spellChordAt(score: Pick<Score, 'keys' | 'fifths' | 'mode' | 'minorTonic' | 'spellKeys'>, m: number, midis: number[]): Spelled[] {
  const k = keyAt(score, m);
  const base = spellChord(midis, k.fifths, k.minorTonic);
  const o = score.spellKeys?.get(m);
  if (o === undefined) return base;
  const alt = spellChord(midis, o);
  const out = midis.map((x, i) => {
    const pc = ((x % 12) + 12) % 12;
    return !inScale(pc, k.fifths) && inScale(pc, o) ? alt[i] : base[i];
  });
  // two different notes on one letter and octave: keep the usual spelling
  for (let i = 0; i < out.length; i++)
    for (let j = i + 1; j < out.length; j++) if (midis[i] !== midis[j] && out[i].step === out[j].step && out[i].octave === out[j].octave) return base;
  return out;
}

/** Whether measure m starts a new key signature (m > 0). */
export function keyChangeAt(score: Pick<Score, 'keys'>, m: number): KeySig | null {
  if (m <= 0) return null;
  const k = score.keys?.find((x) => x.measure === m);
  return k ?? null;
}
