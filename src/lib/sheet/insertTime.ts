/**
 * Empty time put into a song from the piano roll, like a row in a spreadsheet: everything from a point on
 * moves later by the same amount, on every level, and keeps its distances. The beat grid gets the new beats, so
 * bar lines stay regular and adding whole bars keeps the music on its beats. Notes that started before the point
 * stay as they are (they may ring into the gap). A recording can't move with it: from there on it no longer fits.
 */
import type { Arrangement, Note, PedalRange, SheetGridLock, SheetMark, SheetMeter, Song, SongSheet, TempoInfo } from '../music/types';
import { DIFFICULTIES } from '../music/types';
import { beatPeriodAt, beatToTime, timeToBeat } from '../music/beats';
import { usablePart } from '../guitar/sanitize';
import { hardSignature } from '../songs';
import { gridFromLock, resolveMeter } from './grid';
import { pinValid } from './score';
import { DIV } from './types';

export type InsertTimePatch = Pick<Song, 'arrangements' | 'base' | 'basePedal' | 'tempo' | 'duration'> & Partial<Pick<Song, 'sheet' | 'guitar' | 'notesAsPlayed'>>;

/** A beat list with `n` beats (`gap` seconds) put in at time `at`. */
function beatsWith(beats: number[], bpm: number, at: number, gap: number, n: number): number[] {
  if (beats.length < 2) return beats;
  let b0 = timeToBeat(beats, at, bpm);
  const near = Math.round(b0 * 48) / 48;
  if (Math.abs(near - b0) < 0.01) b0 = near;
  const out: number[] = [];
  for (let b = 0; b < beats.length + Math.ceil(n - 1e-9); b++) {
    if (b <= b0) out.push(b < beats.length ? beats[b] : beatToTime(beats, b, bpm));
    else if (b < b0 + n) out.push(at + ((b - b0) * gap) / n);
    else out.push(beatToTime(beats, b - n, bpm) + gap);
  }
  return out;
}

/** Beats (of the song's tempo) in the bar at time `t`. */
export function beatsInBar(song: Pick<Song, 'tempo' | 'sheet'>, t: number): number {
  const lock = song.sheet?.grid;
  if (!lock) return song.tempo.beatsPerBar;
  const tm = gridFromLock(lock, song.tempo.source, song.sheet?.meters);
  const quarters = tm.meterAt(tm.measureOf(Math.max(0, Math.round(tm.toPos(t))))).measureLen / DIV;
  return quarters / (4 / resolveMeter(song.tempo).beatUnit);
}

/** Seconds that `beats` beats of the song last at time `t`. */
export const beatSeconds = (song: Pick<Song, 'tempo'>, t: number, beats: number): number => beats * beatPeriodAt(song.tempo.beats, t, song.tempo.bpm);

/**
 * How far before the point a note may start and still belong to it (s): a played chord is never quite together.
 */
export const reachBefore = (song: Pick<Song, 'tempo'>, t: number): number => Math.min(0.06, 0.15 * beatPeriodAt(song.tempo.beats, t, song.tempo.bpm));

/** `at` (s, on the grid when it snaps), `beats`: how many beats of the song's tempo (may be a fraction). */
export function insertTime(song: Song, at: number, beats: number, level: keyof Song['arrangements']): InsertTimePatch | null {
  if (!(beats > 0) || !Number.isFinite(at)) return null;
  const gap = beatSeconds(song, at, beats);
  if (!(gap > 0)) return null;
  const from = at - reachBefore(song, at);
  const moves = (t: number) => t >= from;

  // the sheet's own grid: the same gap in its positions (whole sixteenths)
  const lock = song.sheet?.grid;
  let shift = 0;
  let P = 0;
  let grid: SheetGridLock | undefined;
  if (lock) {
    const q = 4 / lock.beatUnit;
    shift = Math.max(3, Math.round((gap / beatPeriodAt(lock.beats, at, lock.bpm)) * q * 4) * 3);
    P = Math.max(0, Math.round(((timeToBeat(lock.beats, at, lock.bpm) - lock.db) * q - lock.originQ) * DIV));
    grid = { ...lock, beats: beatsWith(lock.beats, lock.bpm, at, gap, shift / DIV / q) };
  }

  const moveNote = (n: Note): Note => {
    if (!moves(n.start)) return n;
    const { pin, ...rest } = n;
    const out: Note = { ...rest, start: n.start + gap };
    if (pin && lock && pinValid(n)) out.pin = { on: pin.on + shift, off: pin.off + shift, t: out.start, d: n.dur };
    return out;
  };
  // (a pedal held across the point comes up there, and goes down again with the music)
  const movePedal = (ps: PedalRange[]): PedalRange[] =>
    ps.flatMap((p) => (moves(p.start) ? [{ start: p.start + gap, end: p.end + gap }] : p.end > at + 0.02 ? [{ start: p.start, end: at }, { start: at + gap, end: p.end + gap }] : [p]));
  const moveMark = (m: SheetMark): SheetMark => {
    if (m.kind === 'slur') return m;
    if (m.kind === 'wedge') return m.pos >= P ? { ...m, pos: m.pos + shift, end: m.end + shift } : m.end > P ? { ...m, end: m.end + shift } : m;
    return m.pos >= P ? { ...m, pos: m.pos + shift } : m;
  };

  const before = hardSignature(song.arrangements.hard.notes);
  const arrangements = { ...song.arrangements };
  for (const d of DIFFICULTIES) {
    const a = song.arrangements[d];
    const next: Arrangement = { ...a, notes: a.notes.map(moveNote), pedal: movePedal(a.pedal), ...(d === level ? { edited: true } : {}) };
    if (a.marks?.length) next.marks = a.marks.map(moveMark);
    arrangements[d] = next;
  }
  // (Easy and Medium made from Hard are still made from it)
  const after = hardSignature(arrangements.hard.notes);
  for (const d of ['easy', 'medium'] as const) if (arrangements[d].fromHard === before) arrangements[d] = { ...arrangements[d], fromHard: after };

  const tempo: TempoInfo = { ...song.tempo, beats: beatsWith(song.tempo.beats, song.tempo.bpm, at, gap, beats) };
  const out: InsertTimePatch = {
    arrangements,
    base: song.base.map(moveNote),
    basePedal: movePedal(song.basePedal),
    tempo,
    duration: song.duration + gap,
  };
  if (song.notesAsPlayed) out.notesAsPlayed = { base: song.notesAsPlayed.base.map(moveNote), pedal: movePedal(song.notesAsPlayed.pedal) };
  if (song.guitar)
    out.guitar = {
      ...song.guitar,
      // (a part from a newer version is left as it is)
      parts: song.guitar.parts.map((p) => (usablePart(p) ? { ...p, notes: p.notes.map((n) => (moves(n.start) ? { ...n, start: n.start + gap } : n)) } : p)),
    };
  if (song.sheet && grid) {
    const sheet: SongSheet = { ...song.sheet, grid };
    // what stands at the very start (the opening key, time and tempo) stays there
    const later = <T extends { pos: number }>(list: T[]): T[] => list.map((x) => (x.pos > 0 && x.pos >= P ? { ...x, pos: x.pos + shift } : x));
    if (sheet.keys) sheet.keys = later(sheet.keys);
    if (sheet.tempos) sheet.tempos = later(sheet.tempos);
    if (sheet.meters) {
      // a time signature starts on a bar line: the next one, when the music moved off it
      const meters: SheetMeter[] = [];
      for (const m of later(sheet.meters)) {
        const tm = gridFromLock(grid, tempo.source, meters.length ? meters : undefined);
        const bar = tm.measureOf(m.pos);
        meters.push(tm.measureStart(bar) === m.pos ? m : { ...m, pos: tm.measureStart(bar + 1) });
      }
      sheet.meters = meters;
    }
    if (sheet.bars !== undefined) {
      const tm = gridFromLock(song.sheet.grid, song.tempo.source, song.sheet.meters);
      sheet.bars += Math.ceil(shift / tm.meterAt(tm.measureOf(P)).measureLen - 1e-9);
    }
    out.sheet = sheet;
  }
  return out;
}
