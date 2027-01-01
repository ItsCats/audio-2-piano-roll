/**
 * How tab says a note is played: hammer-ons, pull-offs, slides, taps, vibrato (GuitarNote.from, .vibrato). A
 * mark means something only next to the right note: a hammer-on needs a lower fret right before it on the same
 * string. So it is checked where it is used, and a mark that no longer fits after an edit is simply not there.
 * Pure: no DOM.
 */
import type { GuitarNote, NoteFrom } from './types';

type Placed = Pick<GuitarNote, 'id' | 'string' | 'fret' | 'start' | 'dur' | 'from'>;

/** the longest silence between two joined notes (s) */
const GAP = 0.15;
/** and the longest time between their starts */
const APART = 4;

/** The note `n` can be hammered on, pulled off or slid to from (null: none close enough before it on its string). */
export function noteBefore<N extends Placed>(notes: readonly N[], n: N): N | null {
  let p: N | null = null;
  for (const q of notes) if (q.id !== n.id && q.string === n.string && q.start < n.start && (!p || q.start > p.start)) p = q;
  return p && fits(p, n) ? p : null;
}
const fits = (p: Placed, n: Placed): boolean => n.start > p.start && n.start - p.start <= APART && n.start - p.start - p.dur <= GAP;

/** The note played another way (null: picked). What was heard as not picked goes too. */
export function playedAs<N extends GuitarNote>(n: N, from: NoteFrom | null): N {
  const { from: _f, how, ...rest } = n;
  void _f;
  const { legato: _l, ...heard } = how ?? {};
  void _l;
  return { ...rest, ...(Object.keys(heard).length ? { how: heard } : {}), ...(from ? { from } : {}) } as N;
}

export interface Reached<N> {
  how: NoteFrom;
  /** the note before on the string (null for a tap on its own) */
  before: N | null;
}

/** For every marked note (by id) how it is reached and from which note; notes whose mark doesn't fit are not in it. */
export function reachedFrom<N extends Placed>(notes: readonly N[]): Map<number, Reached<N>> {
  const out = new Map<number, Reached<N>>();
  const last = new Map<number, N>();
  for (const n of [...notes].sort((a, b) => a.start - b.start || a.string - b.string)) {
    const p = last.get(n.string);
    const before = p && fits(p, n) ? p : null;
    if (n.from === 'tap') out.set(n.id, { how: 'tap', before });
    else if (n.from && before && (n.from === 'hammer' ? n.fret > before.fret : n.from === 'pull' ? n.fret < before.fret : n.fret !== before.fret)) out.set(n.id, { how: n.from, before });
    last.set(n.string, n);
  }
  return out;
}

/** The letter over the bow of two joined numbers; a slide has a line instead. */
export const FROM_LETTER: Record<NoteFrom, string> = { hammer: 'H', pull: 'P', slide: '', tap: 'T' };

/** Words for the caption and screen readers, after "G string, fret 7". */
export const FROM_WORDS: Record<NoteFrom, string> = { hammer: ', hammer-on', pull: ', pull-off', slide: ', slide', tap: ', tapped' };
export const VIBRATO_WORDS = ', with vibrato';

/** vibrato as a hand does it: starts after a moment, about five and a half times a second (cents, every `step` s) */
export function vibratoCents(seconds: number, step: number, depth = 28): number[] {
  const n = Math.max(1, Math.min(400, Math.floor(seconds / step)));
  return Array.from({ length: n }, (_, i) => {
    const t = i * step;
    const grow = Math.max(0, Math.min(1, (t - 0.15) / 0.2));
    // (a fretted string can only be bent up)
    return Math.round(grow * depth * (0.5 - 0.5 * Math.cos(2 * Math.PI * 5.5 * (t - 0.15))) * 10) / 10;
  });
}
