/**
 * Chord symbols over the treble staff (display option, display.ts): C, G/B, Am, F, B♭, E7 … one
 * per half bar in even meters (a bar otherwise), written only where the chord changes.
 *
 * The triad of each window comes from the piano-cover chord finder (music/cover.ts findChords: 24
 * major and minor triads, a pull towards the key's own chords, no flicker), then this adds what a
 * reader wants on a lead sheet: a 7th when it clearly sounds (dominant 7, minor 7, major 7), the
 * bass after a slash when the lowest note is the chord's 3rd, 5th or 7th rather than its root, and
 * letter names from the key signature (B♭ in F major, A♯m in F♯ major).
 *
 * Against the chord symbols of the 13 PDMX piano scores in the harness's dev half that have them
 * (their exact-rhythm MIDI through the site): same root at 78 % of their symbols, same root and
 * major / minor 77 %; held notes counted for two beats (capBeats) instead of their full length
 * took this from 38 %. 7ths and slashes agree less (54 % / 40 % with them): lead-sheet symbols often
 * leave out the inversion the piano part plays.
 */
import type { KeyInfo, Note } from '../music/types';
import { findChords } from '../music/cover';
import { keyAt } from './keys';
import type { Harmony, KeySig, Score } from './types';

export const CHORD_SYMBOLS = {
  /** Share of the window's sound a 7th needs (minor 7th over a major triad: a dominant 7). */
  dom7: 0.14,
  min7: 0.16,
  maj7: 0.18,
  /** The bass is the lowest note sounding at least this share of the window. */
  bassShare: 0.25,
  /** …and no note sounding at least this share of the window is lower. */
  anyShare: 0.1,
  /** Pull of the bass note to be the root (the cover's chord finder: 0.5; inversions are written here). */
  bassRoot: 0.1,
  /** Keep the chord unless the next fits this much better (the cover's: 0.08). */
  hold: 0.08,
  /** A held note counts for this many beats after it is struck (0: as long as it is held). */
  capBeats: 2,
};

const STEPS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
/** Letter index on the line of fifths from F (F C G D A E B). */
const LOF_STEP = [3, 0, 4, 1, 5, 2, 6];
const spellLof = (x: number) => ({ step: STEPS[LOF_STEP[(((x + 1) % 7) + 7) % 7]], alter: Math.floor((x + 1) / 7) });
const pcOfLof = (x: number) => (((x * 7) % 12) + 12) % 12;

/**
 * Spelling of a chord root (pitch class) in a key signature: the letter nearest the key on the line
 * of fifths; at a tie, flats for major chords (A♭ in C) and sharps for minor ones (G♯m in C).
 */
export function spellRoot(pc: number, fifths: number, minor = false): { step: string; alter: number; lof: number } {
  let best = 0;
  let bestD = Infinity;
  for (let x = -7; x <= 12; x++) {
    if (pcOfLof(x) !== pc) continue;
    const d = Math.abs(x - (fifths + 2)) + (minor ? -0.01 : 0.01) * Math.sign(x - (fifths + 2));
    if (d < bestD) [best, bestD] = [x, d];
  }
  return { ...spellLof(best), lof: best };
}

/** Line-of-fifths steps from a root to its chord tones: 3rd (major / minor), 5th, 7th (minor / major). */
const TONE_LOF: Record<number, number> = { 4: 4, 3: -3, 7: 1, 10: -2, 11: 5 };

/** MusicXML <kind> text of each chord kind. */
export const KIND_TEXT: Record<Harmony['kind'], string> = { major: '', minor: 'm', dominant: '7', 'major-seventh': 'maj7', 'minor-seventh': 'm7' };

/** A chord symbol as text (tests, labels): "B♭", "F♯m7", "C/E". */
export function harmonyText(h: Harmony): string {
  const name = (s: { step: string; alter: number }) => s.step + (s.alter < 0 ? '♭'.repeat(-s.alter) : '♯'.repeat(s.alter));
  return name(h.root) + KIND_TEXT[h.kind] + (h.bass ? '/' + name(h.bass) : '');
}

/** Chord windows in divisions: half bars with an even number of beats ≥ 4 (4/4, 12/8), whole bars otherwise. */
function windows(score: Score): [number, number][] {
  const t = score.time;
  const out: [number, number][] = [];
  for (let m = 0; m < score.measureCount; m++) {
    const a = t.measureStart(m);
    const len = t.measureLenAt(m);
    const mt = t.meterAt(m);
    const beats = Math.round(len / mt.beatLen);
    const halves = len === mt.measureLen && beats >= 4 && beats % 2 === 0;
    if (halves) out.push([a, a + len / 2], [a + len / 2, a + len]);
    else out.push([a, a + len]);
  }
  return out;
}

/** Chord symbols of a Score (its written notes; `notes`: the arrangement's, for loudness). */
export function chordSymbols(score: Score, notes: Note[], p = CHORD_SYMBOLS): Harmony[] {
  const t = score.time;
  const ws = windows(score).filter(([a, b]) => b > a);
  if (!ws.length || !score.notes.length) return [];
  // the key signature in force in each window (key changes): the chord finder's pull to its chords
  const keyInfos = new Map<KeySig, KeyInfo>();
  const keyOf = (k: KeySig): KeyInfo => {
    let info = keyInfos.get(k);
    if (!info) {
      const tonic = k.mode === 'minor' ? (k.minorTonic ?? (((k.fifths * 7 + 9) % 12) + 12) % 12) : (((k.fifths * 7) % 12) + 12) % 12;
      keyInfos.set(k, (info = { tonic, mode: k.mode, name: '', confidence: 1 }));
    }
    return info;
  };
  // a held note fades on the piano: it counts for at most capBeats after it is struck (a long bass
  // or tune note held under the next chords doesn't keep the old chord)
  const capped = p.capBeats > 0 ? notes.map((n) => ({ ...n, dur: Math.min(n.dur, t.posToTime(t.toPos(n.start) + p.capBeats * t.beatLen) - n.start) })) : notes;
  const triads = findChords(
    capped,
    ws.map(([a, b]) => [t.posToTime(a), t.posToTime(b)]),
    ws.map(([a]) => keyOf(keyAt(score, t.measureOf(a)))),
    { bassRoot: p.bassRoot, hold: p.hold },
  );
  // written notes by onset, for the 7ths and the bass
  const qs = [...score.notes].sort((x, y) => x.on - y.on);
  let k = 0;
  let maxLen = 0;
  for (const q of qs) maxLen = Math.max(maxLen, q.off - q.on);
  const out: Harmony[] = [];
  let prev = '';
  ws.forEach(([a, b], i) => {
    const c = triads[i];
    if (!c) return;
    while (k < qs.length && qs[k].on + maxLen < a) k++;
    const w = new Array<number>(12).fill(0);
    let total = 0;
    let lowest = Infinity;
    let lowestAny = Infinity;
    for (let j = k; j < qs.length && qs[j].on < b; j++) {
      const q = qs[j];
      const ov = Math.min(b, q.off) - Math.max(a, q.on);
      if (ov <= 0) continue;
      w[q.midi % 12] += ov;
      total += ov;
      if (ov >= p.bassShare * (b - a) && q.midi < lowest) lowest = q.midi;
      if (ov >= p.anyShare * (b - a)) lowestAny = Math.min(lowestAny, q.midi);
    }
    if (!total) return;
    const root = c.root;
    const share = (iv: number) => w[(root + iv) % 12] / total;
    let kind: Harmony['kind'] = c.third === 4 ? 'major' : 'minor';
    if (c.third === 4 && share(10) >= p.dom7 && share(10) > share(11)) kind = 'dominant';
    else if (c.third === 4 && share(11) >= p.maj7) kind = 'major-seventh';
    else if (c.third === 3 && share(10) >= p.min7) kind = 'minor-seventh';
    const fifths = keyAt(score, t.measureOf(a)).fifths;
    const r = spellRoot(root, fifths, c.third === 3);
    const h: Harmony = { pos: a, root: { step: r.step, alter: r.alter }, kind };
    // a slash only when that note is also the lowest of the window (a broken chord whose root comes
    // in under it later is in root position)
    if (Number.isFinite(lowest) && lowest <= lowestAny) {
      const iv = (((lowest - root) % 12) + 12) % 12;
      const tones = [c.third, 7, ...(kind === 'dominant' || kind === 'minor-seventh' ? [10] : kind === 'major-seventh' ? [11] : [])];
      if (iv !== 0 && tones.includes(iv)) h.bass = spellLof(r.lof + TONE_LOF[iv]);
    }
    const id = `${root}|${kind}|${h.bass ? h.bass.step + h.bass.alter : ''}`;
    if (id === prev) return;
    prev = id;
    out.push(h);
  });
  return out;
}
