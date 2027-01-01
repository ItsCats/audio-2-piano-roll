/**
 * The tab read from a video as guitar notes: string and fret from the picture, the times from the sound,
 * and how each note sounded (length, loudness, bends) from the guitar model where it heard the same note.
 * Where the video shows no tab, the model's own notes stay.
 */
import type { GuitarNote } from '../types';
import { MAX_FRET } from '../tuning';
import { howOf, velocityOf } from '../heard';
import type { NoteBend } from '../transcribe/bends';
import { CENTS_STEP } from '../transcribe/expression';
import { MUTED } from './digits';
import type { Column, ColumnNote } from './join';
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
/** a measured level under this (dB under the loud notes) says the note wasn't really heard */
const NOT_HEARD_DB = -26;
/** half steps in a bend when neither the picture nor the sound says how far (a "full" bend, by far the most common) */
const FULL_BEND = 2;

type N = Omit<GuitarNote, 'id' | 'finger'>;

export function notesFromTab(
  fit: Pick<TabFit, 'columns' | 'times' | 'open' | 'heard' | 'sound'>,
  shown: readonly (readonly [number, number])[],
  model: readonly GuitarNote[],
  duration: number,
): { notes: N[]; fromTab: number; matched: number } {
  const out: N[] = [];
  const vel = model.length ? [...model].map((n) => n.vel).sort((a, b) => a - b)[model.length >> 1] : 0.75;
  const lastOn = new Map<number, N>();
  let matched = 0;
  // a tab that marks hammer-ons marks all of them: what isn't marked is picked
  const marked = fit.columns.some((c) => c.notes.some((n) => n.from));
  fit.columns.forEach((c, i) => {
    // (the very first note may come out a hair before the start)
    const at = fit.times[i] > -0.4 && fit.times[i] < 0 && fit.heard[i] > 0.1 ? 0 : fit.times[i];
    if (!(at >= 0) || at >= duration) return;
    // until the next column on the picture, for a note that wasn't heard
    const next = fit.times.slice(i + 1).find((x) => x > at + 0.03) ?? at + 0.6;
    c.notes.forEach((n, j) => {
      if (n.string >= fit.open.length || n.fret === MUTED || n.fret > MAX_FRET) return;
      // hard to read, and nobody plays it: a time signature, or something in the picture
      if (n.sure < 0.8 && fit.heard[i] < 0.05) return;
      const string = n.string + 1;
      const before = lastOn.get(string);
      // held over from the note before
      if (n.tied && before && before.fret === n.fret) {
        before.dur = Math.max(before.dur, Math.min(next, at + 2) - before.start);
        return;
      }
      const s = fit.sound?.[i]?.[j];
      const t = s?.onset ?? at;
      const heard = s && s.how.db > NOT_HEARD_DB && s.how.offset - t > 0.05 ? s.how : null;
      if (s?.matched) matched++;
      const plain = Math.max(0.08, Math.min(1.5, next - at));
      const note: N = {
        midi: fit.open[n.string] + n.fret,
        start: round(t, 4),
        // (a note lost under the others for a moment still rings about until the next one)
        dur: round(heard ? Math.max(heard.offset - t, s!.matched ? 0.03 : Math.min(plain, 0.5)) : plain, 4),
        vel: heard ? velocityOf(heard.db) : n.tied ? vel * 0.8 : vel,
        string,
        fret: n.fret,
        conf: round(n.sure),
        ...(heard ? howOf(heard) : {}),
      };
      // how it is reached: a bow goes up (hammer-on) or down (pull-off)
      if (n.from === 'tap') note.from = 'tap';
      else if (n.from && before && before.fret !== n.fret && t - before.start < 4) {
        note.from = n.from === 'slide' ? 'slide' : n.fret > before.fret ? 'hammer' : 'pull';
        before.dur = round(Math.max(before.dur, t - before.start), 4);
      }
      if (note.how?.legato && marked && !note.from) {
        const { legato: _l, ...how } = note.how;
        void _l;
        if (Object.keys(how).length) note.how = how;
        else delete note.how;
      }
      if (n.vibrato) note.vibrato = true;
      // a bend only the guitar model heard (it marks one only when it is sure)
      if (!n.bend && s?.bend && (s.bend.release ?? s.bend.at) < note.dur) note.bend = { ...s.bend };
      if (n.bend) bendNote(note, n.bend, s?.bend, partnerOver(c, n, fit.open), Math.max(plain, note.dur));
      out.push(note);
      lastOn.set(string, note);
    });
  });
  const fromTab = out.length;
  // only where no tab was on the screen for a while: what the model heard (an empty tab means the guitar rests)
  const covered = (t: number) => shown.some(([a, b]) => t >= a - ASIDE && t <= b + ASIDE);
  for (let k = 0; k < model.length; k++) {
    if (covered(model[k].start)) continue;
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
  return { notes: kept, fromTab, matched };
}

/** A unison bend ("5" over a bent "7"): how many half steps up to the note picked with it on the next string. */
function partnerOver(c: Column, n: ColumnNote, open: readonly number[]): number | null {
  const p = c.notes.find((q) => q.string === n.string - 1 && q.fret !== MUTED && !q.bend);
  if (!p) return null;
  const up = open[p.string] + p.fret - open[n.string] - n.fret;
  return up >= 1 && up <= 3 ? up : null;
}

/** Whether a measured pitch curve has the whole bend in it: all the way up, to the end of the note, and back down when it is let go. */
function showsBend(cents: readonly number[], dur: number, amount: number, back: boolean): boolean {
  const top = Math.max(...cents);
  return top >= 75 * amount && cents.length * CENTS_STEP >= 0.8 * dur && (!back || cents[cents.length - 1] < 0.5 * top);
}

/** The bend a tab marks: as far as it says, else as far as it was heard, else a full one; when, from the sound. */
function bendNote(note: N, mark: NonNullable<ColumnNote['bend']>, heard: NoteBend | undefined, partner: number | null, room: number): void {
  const amount = mark.amount ?? partner ?? heard?.amount ?? FULL_BEND;
  note.dur = round(Math.max(note.dur, Math.min(room, 0.3)), 4);
  const at = heard && heard.at < note.dur * 0.8 ? heard.at : Math.min(0.1, note.dur * 0.2);
  const release = mark.release ? (heard?.release !== undefined && heard.release < note.dur ? heard.release : Math.max(at + 0.08, note.dur * 0.6)) : undefined;
  note.bend = { amount, at: round(at, 3), ...(release !== undefined && release < note.dur ? { release: round(release, 3) } : {}) };
  if (note.how?.cents && !showsBend(note.how.cents, note.dur, amount, note.bend.release !== undefined)) {
    const { cents: _c, ...how } = note.how;
    void _c;
    if (Object.keys(how).length) note.how = how;
    else delete note.how;
  }
}

const round = (x: number, d = 2) => Math.round(x * 10 ** d) / 10 ** d;
