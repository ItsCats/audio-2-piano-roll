/**
 * How every note of a tab read from a video sounds in the recording: its exact start (the guitar model's, where it
 * heard the same note), length, loudness, fade and pitch curve (transcribe/expression.ts), and how far a marked
 * bend goes. Runs in the guitar model's worker, which has the sound and the spectrogram.
 */
import type { NoteExpression, HeardNote } from '../transcribe/expression';
import type { NoteBend } from '../transcribe/bends';
import { MUTED } from './digits';
import type { TabFit } from './match';

export interface NoteSound {
  /** seconds */
  onset: number;
  how: NoteExpression;
  /** a bend as it was heard: one marked on the picture, or one the guitar model was sure of by itself */
  bend?: NoteBend;
  /** the guitar model heard this very note */
  matched?: true;
}

/** the model's note and the tab's are the same: this close (s) */
export const SAME_NOTE = 0.1;

export interface SoundTools {
  /** the model's notes, in the recording's own pitch and time */
  model: readonly { pitch: number; onset: number; bend?: NoteBend }[];
  measure: (notes: readonly HeardNote[]) => NoteExpression[];
  /** a bend of the note at `pitch` from `from` to `to` (s), others sounding at the same time */
  bend: (pitch: number, from: number, to: number, others: readonly { pitch: number }[]) => NoteBend | null;
  duration: number;
}

/** Per column and note of the fit (null: a muted, held-over or impossible one). */
export function soundOfTab(fit: Pick<TabFit, 'columns' | 'times' | 'open' | 'heard'>, t: SoundTools): (NoteSound | null)[][] {
  const out: (NoteSound | null)[][] = fit.columns.map((c) => c.notes.map(() => null));
  const list: { i: number; j: number; n: HeardNote; same: SoundTools['model'][number] | null }[] = [];
  const used = new Set<number>();
  const lastFret = new Map<number, number>();
  fit.columns.forEach((c, i) => {
    const at = Math.max(0, fit.times[i]);
    if (!(fit.times[i] > -0.4) || at >= t.duration) return;
    c.notes.forEach((n, j) => {
      if (n.string >= fit.open.length || n.fret === MUTED) return;
      if (n.tied && lastFret.get(n.string) === n.fret) return;
      lastFret.set(n.string, n.fret);
      const pitch = fit.open[n.string] + n.fret;
      let best = -1;
      t.model.forEach((m, k) => {
        if (used.has(k) || m.pitch !== pitch) return;
        const d = Math.abs(m.onset - at);
        if (d <= SAME_NOTE && (best < 0 || d < Math.abs(t.model[best].onset - at))) best = k;
      });
      if (best >= 0) used.add(best);
      const same = best >= 0 ? t.model[best] : null;
      const onset = same?.onset ?? at;
      list.push({ i, j, same, n: { pitch, onset, offset: onset + 1, string: n.string + 1 } });
    });
  });
  const how = t.measure(list.map((x) => x.n));
  list.forEach(({ i, j, n, same }, k) => {
    const mark = fit.columns[i].notes[j].bend;
    let bend: NoteBend | null = same?.bend ?? null;
    if (mark && !bend) {
      const end = Math.max(how[k].offset, n.onset + 0.3);
      const others = list.filter((o, q) => q !== k && o.n.onset < end && how[q].offset > n.onset + 0.03).map((o) => ({ pitch: o.n.pitch }));
      bend = t.bend(n.pitch, n.onset, end, others);
    }
    out[i][j] = { onset: n.onset, how: how[k], ...(bend ? { bend } : {}), ...(same ? { matched: true as const } : {}) };
  });
  return out;
}
