/**
 * Guitar parts from a guitar file's tab (MusicXML with <technical> string and fret, or Guitar Pro read
 * through lib/guitar/guitarPro.ts): the file's own strings and frets, kept exactly (the pitch follows
 * them, as everywhere in the app); notes the file gives no string for get one from the fingering search,
 * around the ones it does give. One string plays one note: a note still ringing when its string is
 * played again is cut there.
 */
import type { ScoreGuitarPart } from '../score';
import { newId } from '../storage/db';
import { assignFingering, assignFingers } from './fingering';
import { MAX_FRET } from './tuning';
import type { GuitarNote, GuitarPart } from './types';

const round3 = (x: number) => Math.round(x * 1e3) / 1e3;

export function guitarPartsFromScore(parts: readonly ScoreGuitarPart[], format: string): GuitarPart[] {
  const out: GuitarPart[] = [];
  for (const p of parts) {
    const n = p.tuning.length;
    const sorted = [...p.notes].sort((a, b) => a.start - b.start || (a.string ?? 9) - (b.string ?? 9));
    // the file's string and fret, when they are playable here; the pitch follows them
    const given = sorted.map((x) => {
      const ok = x.string !== null && x.fret !== null && x.string >= 1 && x.string <= n && x.fret >= 0 && x.fret <= MAX_FRET;
      return ok ? { ...x, midi: p.tuning[x.string! - 1] + p.capo + x.fret!, string: x.string!, fret: x.fret!, fixed: true } : { ...x, string: undefined, fret: undefined, fixed: false };
    });
    const placed = given.some((g) => !g.fixed) ? assignFingering(given, p.tuning, p.capo) : given.map((g) => ({ string: g.string!, fret: g.fret! }));
    let notes: GuitarNote[] = [];
    given.forEach((g, i) => {
      const pos = g.fixed ? { string: g.string!, fret: g.fret! } : placed[i];
      if (!pos) return;
      const bend = g.play?.bend;
      notes.push({
        id: 0,
        midi: p.tuning[pos.string - 1] + p.capo + pos.fret,
        start: g.start,
        dur: g.dur,
        vel: g.vel,
        string: pos.string,
        fret: pos.fret,
        ...(g.play?.from ? { from: g.play.from } : {}),
        ...(g.play?.vibrato ? { vibrato: true as const } : {}),
        ...(bend ? { bend: { amount: Math.max(0.5, Math.round(bend.amount * 2) / 2), at: round3(bend.at * g.dur), ...(bend.release !== undefined ? { release: round3(bend.release * g.dur) } : {}) } } : {}),
      });
    });
    // one note per string at a time: the same string again cuts the one before (a unison written on
    // two staves becomes one note)
    notes.sort((a, b) => a.string - b.string || a.start - b.start || b.dur - a.dur);
    const kept: GuitarNote[] = [];
    for (const x of notes) {
      const prev = kept[kept.length - 1];
      if (prev && prev.string === x.string) {
        if (Math.abs(x.start - prev.start) < 0.002) continue;
        if (prev.start + prev.dur > x.start) {
          prev.dur = Math.max(0.03, x.start - prev.start);
          if (prev.bend && (prev.bend.release ?? prev.bend.at) >= prev.dur) delete prev.bend;
        }
      }
      kept.push(x);
    }
    notes = kept.sort((a, b) => a.start - b.start || a.string - b.string).map((x, i) => ({ ...x, id: i + 1 }));
    if (!notes.length) continue;
    out.push({
      v: 1,
      id: newId(),
      name: (p.name || 'Guitar').slice(0, 60),
      tuning: [...p.tuning],
      capo: p.capo,
      source: { kind: 'tab-file', format },
      estimated: false,
      notes: assignFingers(notes),
      createdAt: Date.now(),
    });
  }
  return out;
}

/**
 * Each string's name, string 1 (the highest) first: standard "e B G D A E"; other tunings by their open
 * notes ("e B G D A D" in drop D, "G D A E" on a bass). On a guitar (6 strings or more) the highest
 * is lower-case, as in tab.
 */
export function stringNames(tuning: readonly number[]): string[] {
  const NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
  const out = tuning.map((m) => NAMES[((m % 12) + 12) % 12]);
  if (out.length >= 6) out[0] = out[0].toLowerCase();
  return out;
}

/** "E A D G B E", "D A D G B E" (low to high) for a tuning given string 1 first. */
export function tuningName(tuning: readonly number[]): string {
  const NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
  return [...tuning].reverse().map((m) => NAMES[((m % 12) + 12) % 12]).join(' ');
}
