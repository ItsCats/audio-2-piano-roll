/**
 * The spelling of each written chord: by its measure's key (keys.ts spellChordAt), a tied-over tone
 * as in the chord before, and a lone chromatic note that steps a half step to the next note of its
 * voice on the letter it leads to: C♯–D and D♭–C, not D♭–D♮ or C♯–C♮.
 */
import { keyAt, spellChordAt } from './keys';
import { diatonic, STEPS, type Spelled } from './spelling';
import { DIV, type Chord, type Score } from './types';
import { segments } from './voiceItems';

const STEP_PC = [0, 2, 4, 5, 7, 9, 11];

const nextMemo = new WeakMap<Score, Map<Chord, Chord>>();
/** The chord after c in its voice (as written: chords with tones ending apart are their segments). */
function nextInVoice(score: Score, c: Chord): Chord | undefined {
  let m = nextMemo.get(score);
  if (!m) {
    m = new Map();
    for (const sv of score.staves)
      for (const v of sv.voices) {
        const segs = v.flatMap(segments);
        for (let i = 0; i + 1 < segs.length; i++) m.set(segs[i], segs[i + 1]);
      }
    nextMemo.set(score, m);
  }
  return m.get(c);
}

const inScale = (pc: number, fifths: number) => [0, 2, 4, 5, 7, 9, 11].includes((((pc - fifths * 7) % 12) + 12) % 12);

/** A note outside the measure's key: not in its scale, not a minor key's raised 6th or 7th, not borrowed. */
function chromatic(score: Score, m: number, pc: number): boolean {
  const k = keyAt(score, m);
  if (inScale(pc, k.fifths)) return false;
  if (k.minorTonic !== undefined && (pc === (k.minorTonic + 11) % 12 || pc === (k.minorTonic + 9) % 12)) return false;
  const o = score.spellKeys?.get(m);
  return !(o !== undefined && inScale(pc, o));
}

/** midi written on diatonic number dn (C0 = 0), if that takes at most one sharp or flat. */
function onLetter(midi: number, dn: number): Spelled | null {
  const step = ((dn % 7) + 7) % 7;
  const octave = Math.floor(dn / 7);
  const alter = midi - (12 * (octave + 1) + STEP_PC[step]);
  return Math.abs(alter) <= 1 ? { step: STEPS[step], alter, octave } : null;
}

const memo = new WeakMap<Chord, Spelled[]>();
/** Spelling of a chord's notes (ascending) in the key of the measure it starts in, the same for every tied piece of it. */
export function spelled(score: Score, c: Chord): Spelled[] {
  let sp = memo.get(c);
  if (sp) return sp;
  const m = score.time.measureOf(c.on);
  sp = spellChordAt(score, m, c.midis);
  memo.set(c, sp);
  // tones tied over from the chord before keep its spelling
  if (c.prev && c.tieIn?.length) {
    const ps = segments(c.prev);
    const prev = ps[ps.length - 1];
    const psp = spelled(score, prev);
    c.midis.forEach((x, i) => {
      const j = prev.midis.indexOf(x);
      if (j >= 0 && c.tieIn!.includes(x)) sp![i] = psp[j];
    });
    return sp;
  }
  // a lone chromatic note a half step from the next note of its voice, written on the same letter
  // (D♭–D♮): the letter it leads to instead (C♯–D)
  if (c.midis.length !== 1) return sp;
  const x = c.midis[0];
  const nx = nextInVoice(score, c);
  if (!nx || nx.on < c.off || nx.on - c.off > DIV || !chromatic(score, m, ((x % 12) + 12) % 12)) return sp;
  const j = nx.midis.findIndex((y) => Math.abs(y - x) === 1);
  if (j < 0) return sp;
  const y = nx.midis[j];
  const ys = spelled(score, nx)[j];
  if (ys.step !== sp[0].step || ys.octave !== sp[0].octave) return sp;
  const alt = onLetter(x, diatonic(ys) + (y > x ? -1 : 1));
  if (alt) sp[0] = alt;
  return sp;
}
