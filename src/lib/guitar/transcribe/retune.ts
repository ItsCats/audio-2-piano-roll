/**
 * Transcribing a guitar that is not in standard tuning, or played with a capo. The model only knows
 * standard tuning (its lowest note is the low E), so a song tuned a half step down would come out with
 * every fret one off and its lowest notes missing (measured 2026-12-01 on ten GuitarSet recordings
 * played a half step lower: notes found F1 0.83, string+fret F1 against the half-step-down tab 0.00).
 *
 * So the recording is moved before the model (the same resampling as the tuning correction, tuning.ts)
 * by `shift` semitones, so that its lowest string sounds as a standard low E: a half-step-down guitar
 * then sounds like a standard one, a capo on fret 2 like no capo. Afterwards every note is placed back:
 * its pitch moves down by `shift`, and its fret by the string's own difference `d` (0 on every string for
 * the evenly tuned presets and for a capo; 2 on the A..high e strings for Drop D, whose low string is
 * lowered more). A note that lands below the nut (or past the last fret) goes to the nearest string
 * that can play it. Frets count from the capo, as everywhere in the app.
 */
import { MAX_FRET, STANDARD_TUNING } from '../tuning';
import type { RawGuitarNote } from './decode';

export interface RetunePlan {
  /** semitones the recording is raised before the model (negative: lowered) */
  shift: number;
  /** per string (string 1 first): how many frets higher the model writes it than the real tuning */
  d: number[];
  /** the real tuning (string 1 first) and capo */
  tuning: number[];
  capo: number;
}

/** The plan for a 6-string guitar in `tuning` (string 1 first) with a capo on `capo` (0: none). */
export function retunePlan(tuning: readonly number[], capo = 0): RetunePlan {
  const t = tuning.length === 6 ? [...tuning] : [...STANDARD_TUNING];
  const c = Math.max(0, Math.round(capo));
  // the lowest string should sound as the standard low E
  let shift = STANDARD_TUNING[5] - (t[5] + c);
  // a string tuned lower than standard, relative to the low one, would have its open notes below the
  // model's nut on that string: move the recording up less (the low string then plays from a fret)
  const diff = (k: number) => t.map((m, i) => m + c + k - STANDARD_TUNING[i]);
  const lowest = Math.min(...diff(shift));
  if (lowest < 0) shift -= lowest;
  return { shift, d: diff(shift), tuning: t, capo: c };
}

/** The plan changes nothing (standard tuning, no capo). */
export const isIdentityPlan = (p: RetunePlan) => p.shift === 0 && p.d.every((x) => x === 0);

/** The model's notes (heard in the moved recording) placed back on the real tuning and capo. */
export function retuneNotes(notes: readonly RawGuitarNote[], plan: RetunePlan, maxFret = MAX_FRET): RawGuitarNote[] {
  if (isIdentityPlan(plan)) return [...notes];
  const open = (s: number) => plan.tuning[s - 1] + plan.capo;
  const out: RawGuitarNote[] = [];
  for (const n of notes) {
    const pitch = n.pitch - plan.shift;
    let string = n.string;
    let fret = n.fret - (plan.d[n.string - 1] ?? 0);
    if (fret < 0 || fret > maxFret || open(string) + fret !== pitch) {
      // another string: the nearest one that can play it (ties: the lower fret)
      let best: { string: number; fret: number } | null = null;
      for (let s = 1; s <= plan.tuning.length; s++) {
        const f = pitch - open(s);
        if (f < 0 || f > maxFret) continue;
        if (!best || Math.abs(s - n.string) < Math.abs(best.string - n.string) || (Math.abs(s - n.string) === Math.abs(best.string - n.string) && f < best.fret)) best = { string: s, fret: f };
      }
      if (!best) continue;
      string = best.string;
      fret = best.fret;
    }
    out.push({ ...n, pitch, string, fret });
  }
  return out.sort((a, b) => a.onset - b.onset || a.string - b.string);
}
