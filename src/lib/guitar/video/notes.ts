/**
 * The tab read from a video as guitar notes: string and fret from the picture, the times from the sound,
 * and how each note sounded (length, loudness, bends) from the guitar model where it heard the same note.
 * Where the video shows no tab, the model's own notes stay.
 */
import type { GuitarNote } from '../types';
import { MAX_FRET } from '../tuning';
import { MUTED } from './digits';
import type { TabFit } from './match';

/**
 * A fit under this is not trusted: the tab isn't this recording's. Measured on 38 made-up videos of 12 real
 * recordings: a tab with its own recording scored 0.60 or more, with another one mostly under 0.45. In a loud
 * mix a right tab can go down to 0.2 (small model), and a video hardly ever shows the tab of another song, so
 * the limit is low.
 */
export const LEAST_SCORE = 0.15;

export const fitIsGood = (f: Pick<TabFit, 'score'>): boolean => f.score >= LEAST_SCORE;

/** The tuning and capo for these open strings: up to 9 half steps over standard (or dropped) strings is a capo. */
export function tuningOf(open: readonly number[], capo = 0): { tuning: number[]; capo: number } {
  // the player's own capo, or the one that brings the high string down to E
  const c = capo > 0 ? capo : Math.max(0, Math.min(9, open[0] - 64));
  return { tuning: open.map((x) => x - c), capo: c };
}

/** without a tab for less than this (s): nothing is missing there */
const ASIDE = 3;
/** the model's note and the tab's are the same: this close (s) */
const SAME_NOTE = 0.1;

export function notesFromTab(
  fit: Pick<TabFit, 'columns' | 'times' | 'open' | 'heard'>,
  shown: readonly (readonly [number, number])[],
  model: readonly GuitarNote[],
  duration: number,
): { notes: Omit<GuitarNote, 'id' | 'finger'>[]; fromTab: number; matched: number } {
  type N = Omit<GuitarNote, 'id' | 'finger'> & { matched?: boolean };
  const out: N[] = [];
  const used = new Set<number>();
  const vel = model.length ? [...model].map((n) => n.vel).sort((a, b) => a - b)[model.length >> 1] : 0.75;
  const lastOn = new Map<number, N>();
  let matched = 0;
  fit.columns.forEach((c, i) => {
    // (the very first note may come out a hair before the start)
    const t = fit.times[i] > -0.4 && fit.times[i] < 0 && fit.heard[i] > 0.1 ? 0 : fit.times[i];
    if (!(t >= 0) || t >= duration) return;
    // until the next column on the picture, for a note the model didn't hear
    const next = fit.times.slice(i + 1).find((x) => x > t + 0.03) ?? t + 0.6;
    for (const n of c.notes) {
      if (n.string >= fit.open.length || n.fret === MUTED || n.fret > MAX_FRET) continue;
      // hard to read, and nobody plays it: a time signature, or something in the picture
      if (n.sure < 0.8 && fit.heard[i] < 0.05) continue;
      const string = n.string + 1;
      const before = lastOn.get(string);
      // held over from the note before
      if (n.tied && before && before.fret === n.fret) {
        before.dur = Math.max(before.dur, Math.min(next, t + 2) - before.start);
        continue;
      }
      const midi = fit.open[n.string] + n.fret;
      let best = -1;
      for (let k = 0; k < model.length; k++) {
        if (used.has(k) || model[k].midi !== midi) continue;
        const d = Math.abs(model[k].start - t);
        if (d <= SAME_NOTE && (best < 0 || d < Math.abs(model[best].start - t))) best = k;
      }
      let note: N;
      if (best >= 0) {
        used.add(best);
        matched++;
        const { id: _i, finger: _f, heard: _h, fixed: _x, ...m } = model[best];
        void _i, void _f, void _h, void _x;
        note = { ...m, string, fret: n.fret, conf: round(n.sure), matched: true };
      } else note = { midi, start: round(t, 4), dur: round(Math.max(0.08, Math.min(1.5, next - t)), 4), vel: n.tied ? vel * 0.8 : vel, string, fret: n.fret, conf: round(n.sure) };
      out.push(note);
      lastOn.set(string, note);
    }
  });
  const fromTab = out.length;
  // only where no tab was on the screen for a while: what the model heard (an empty tab means the guitar rests)
  const covered = (t: number) => shown.some(([a, b]) => t >= a - ASIDE && t <= b + ASIDE);
  for (let k = 0; k < model.length; k++) {
    if (used.has(k) || covered(model[k].start)) continue;
    const { id: _i, finger: _f, ...m } = model[k];
    void _i, void _f;
    out.push(m);
  }
  // one string plays one note at a time
  out.sort((a, b) => a.string - b.string || a.start - b.start);
  const kept: N[] = [];
  for (const n of out) {
    const p = kept[kept.length - 1];
    if (p && p.string === n.string) {
      if (n.start - p.start < 0.02) continue;
      if (p.start + p.dur > n.start) {
        p.dur = round(Math.max(0.03, n.start - p.start), 4);
        if (p.bend && (p.bend.release ?? p.bend.at) > p.dur) delete p.bend;
      }
    }
    kept.push(n);
  }
  kept.sort((a, b) => a.start - b.start || a.string - b.string);
  return { notes: kept.map(({ matched: _m, ...n }) => (void _m, n)), fromTab, matched };
}

const round = (x: number, d = 2) => Math.round(x * 10 ** d) / 10 ** d;
