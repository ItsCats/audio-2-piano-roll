/** Bar tools: copy / cut / paste (other hand, octaves), repeat, insert, delete and clear bars. */
import { describe, expect, it } from 'vitest';
import type { Difficulty, Song } from '../../src/lib/music/types';
import { sortNotes } from '../../src/lib/music/cleanup';
import { buildSheet, toMusicXml } from '../../src/lib/sheet';
import { newWrittenSong, type BlankSongOptions } from '../../src/lib/sheet/blank';
import { spanOf, type SheetCtx, type SheetEditResult } from '../../src/lib/sheet/edit';
import { pianoStartFor, writeOp, writePitchOp, type WriteHand } from '../../src/lib/sheet/write';
import { barTimeBlock, clearBars, copyBars, deleteBars, insertBars, pasteBars, repeatBars, type BarEdit } from '../../src/lib/sheet/bars';
import { gridFromLock } from '../../src/lib/sheet/grid';
import { pinValid } from '../../src/lib/sheet/score';
import { refreshWrittenLevels } from '../../src/lib/songs';

const blank = (o: Partial<BlankSongOptions> = {}): Song => newWrittenSong({ title: 'Test piece', beatsPerBar: 4, beatUnit: 4, fifths: 0, mode: 'major', tempo: 120, bars: 8, ...o });
const ctxOf = (song: Song, level: Difficulty = 'hard'): SheetCtx => ({ song, level, score: buildSheet(song, level) });

function apply(song: Song, res: SheetEditResult | null, level: Difficulty = 'hard'): Song {
  if (!res) return song;
  const sheet = song.sheet!;
  return {
    ...song,
    arrangements: { ...song.arrangements, [level]: { ...song.arrangements[level], notes: sortNotes(res.notes), edited: true } },
    sheet: res.bars !== undefined && res.bars > (sheet.bars ?? 0) ? { ...sheet, bars: res.bars } : sheet,
    ...(res.duration !== undefined ? { duration: res.duration } : {}),
  };
}
const patch = (song: Song, e: BarEdit | null): Song => {
  expect(e).not.toBeNull();
  return { ...song, ...e!.patch };
};

/** Writes [midi, len] notes from a position with one hand (exact pitches, as the on-screen piano does). */
function write(song: Song, hand: WriteHand, at: number, notes: [number, number][], level: Difficulty = 'hard'): Song {
  let s = song;
  let cur = at;
  for (const [midi, len] of notes) {
    const r = writeOp(ctxOf(s, level), { cursor: cur, hand, midi, len });
    s = apply(s, r.edit, level);
    cur = r.cursor;
  }
  return s;
}

const notesOf = (song: Song, hand?: WriteHand, level: Difficulty = 'hard') => {
  const ctx = ctxOf(song, level);
  return song.arrangements[level].notes
    .filter((n) => !hand || n.hand === hand)
    .map((n) => ({ midi: n.midi, hand: n.hand, ...spanOf(ctx, n) }))
    .sort((a, b) => a.on - b.on || a.midi - b.midi);
};
const inBars = (song: Song, from: number, to: number, hand?: WriteHand) => {
  const t = ctxOf(song).score.time;
  const A = t.measureStart(from);
  const B = t.measureStart(to + 1);
  return notesOf(song, hand)
    .filter((n) => n.on >= A && n.on < B)
    .map((n) => ({ midi: n.midi, on: n.on - A, off: n.off - A, hand: n.hand }));
};
const xmlOf = (song: Song, level: Difficulty = 'hard') => toMusicXml(buildSheet(song, level), { title: song.title });
const measures = (xml: string) => (xml.match(/<measure /g) ?? []).length;
/** Well formed enough: every measure closed, one part, balanced notes. */
function validXml(xml: string) {
  expect(xml.startsWith('<?xml')).toBe(true);
  expect((xml.match(/<measure /g) ?? []).length).toBe((xml.match(/<\/measure>/g) ?? []).length);
  expect((xml.match(/<note[ >]/g) ?? []).length).toBe((xml.match(/<\/note>/g) ?? []).length);
  expect(xml).not.toContain('NaN');
  expect(xml).not.toContain('undefined');
}
/** Every pinned note sounds where its pin says on the song's grid. */
function pinsAgree(song: Song, level: Difficulty = 'hard') {
  const t = gridFromLock(song.sheet!.grid, song.tempo.source, song.sheet!.meters);
  for (const n of song.arrangements[level].notes) {
    expect(pinValid(n)).toBe(true);
    expect(Math.abs(t.posToTime(n.pin!.on) - n.start)).toBeLessThan(1e-6);
  }
}

// a tune: bar 1 E D C D, bar 2 E E E(half), bar 3 D D D(half); left hand C/G halves in bars 1–2
const tune = () => {
  let s = blank();
  s = write(s, 'R', 0, [[64, 12], [62, 12], [60, 12], [62, 12], [64, 12], [64, 12], [64, 24], [62, 12], [62, 12], [62, 24]]);
  s = write(s, 'L', 0, [[48, 24], [43, 24], [48, 48]]);
  return s;
};

describe('writePitchOp (the on-screen piano)', () => {
  it('writes the exact pitch at the cursor, sharps included, and moves on', () => {
    const s = blank({ fifths: -1 });
    const r = writePitchOp(ctxOf(s), { cursor: 0, hand: 'R', midi: 66, len: 12 });
    expect(r.chord).toBe(false);
    expect(r.cursor).toBe(12);
    const s2 = apply(s, r.edit);
    expect(notesOf(s2).map((n) => [n.midi, n.on, n.off])).toEqual([[66, 0, 12]]);
  });
  it('adds to the chord just written (Shift+click, the Chord toggle); the cursor stays', () => {
    let s = blank();
    const a = writePitchOp(ctxOf(s), { cursor: 0, hand: 'L', midi: 48, len: 24 });
    s = apply(s, a.edit);
    const b = writePitchOp(ctxOf(s), { cursor: a.cursor, hand: 'L', midi: 55, len: 24, chord: true });
    expect(b.chord).toBe(true);
    expect(b.cursor).toBe(24);
    s = apply(s, b.edit);
    expect(notesOf(s).map((n) => [n.midi, n.on, n.off, n.hand])).toEqual([
      [48, 0, 24, 'L'],
      [55, 0, 24, 'L'],
    ]);
    // the same key again changes nothing
    expect(writePitchOp(ctxOf(s), { cursor: 24, hand: 'L', midi: 55, len: 24, chord: true }).edit).toBeNull();
  });
  it('a chord tone with nothing written before the cursor is a new note', () => {
    const s = blank();
    const r = writePitchOp(ctxOf(s), { cursor: 12, hand: 'R', midi: 72, len: 12, chord: true });
    expect(r.chord).toBe(false);
    expect(notesOf(apply(s, r.edit)).map((n) => [n.midi, n.on])).toEqual([[72, 12]]);
  });
  it('keeps notes on the piano', () => {
    const r = writePitchOp(ctxOf(blank()), { cursor: 0, hand: 'R', midi: 115, len: 12 });
    expect(r.edit!.notes[0].midi).toBeLessThanOrEqual(108);
  });
  it('starts the piano in the hand’s register and follows its last note', () => {
    expect(pianoStartFor('R', 15)).toBe(60);
    expect(pianoStartFor('L', 15)).toBe(36);
    expect(pianoStartFor('L', 8)).toBe(48);
    expect(pianoStartFor('R', 8, 86)).toBe(84);
    expect(pianoStartFor('R', 15, 55)).toBe(48);
    expect(pianoStartFor('L', 8, 40)).toBe(36);
  });
});

describe('copy and paste bars', () => {
  it('pastes bars 1–2 over bars 5–6, both hands, the rest untouched', () => {
    const s = tune();
    const clip = copyBars(ctxOf(s), { from: 0, to: 1 });
    expect(clip.bars).toEqual([
      { len: 48, short: false },
      { len: 48, short: false },
    ]);
    const e = pasteBars(ctxOf(s), clip, { at: 4 })!;
    expect(e.bars).toEqual({ from: 4, to: 5 });
    const s2 = patch(s, e);
    expect(inBars(s2, 4, 5)).toEqual(inBars(s, 0, 1));
    expect(inBars(s2, 0, 3)).toEqual(inBars(s, 0, 3));
    expect(e.select.length).toBe(inBars(s, 0, 1).length);
    pinsAgree(s2);
    const xml = xmlOf(s2);
    validXml(xml);
    expect(measures(xml)).toBe(8);
  });
  it('overwrites what is there (the pasted hands only)', () => {
    let s = tune();
    s = write(s, 'R', 4 * 48, [[72, 48]]);
    s = write(s, 'L', 4 * 48, [[36, 48]]);
    const clip = copyBars(ctxOf(s), { from: 2, to: 2 }, 'R');
    const s2 = patch(s, pasteBars(ctxOf(s), clip, { at: 4 }));
    expect(inBars(s2, 4, 4, 'R')).toEqual(inBars(s, 2, 2, 'R'));
    expect(inBars(s2, 4, 4, 'L')).toEqual([{ midi: 36, on: 0, off: 48, hand: 'L' }]);
  });
  it('pastes to the left hand an octave down', () => {
    const s = tune();
    const clip = copyBars(ctxOf(s), { from: 0, to: 0 }, 'R');
    const s2 = patch(s, pasteBars(ctxOf(s), clip, { at: 3, hand: 'L', octave: -1 }));
    expect(inBars(s2, 3, 3, 'L')).toEqual(inBars(s, 0, 0, 'R').map((n) => ({ ...n, midi: n.midi - 12, hand: 'L' })));
    expect(inBars(s2, 3, 3, 'R')).toEqual([]);
    validXml(xmlOf(s2));
  });
  it('pastes an octave up to the right hand', () => {
    const s = tune();
    const clip = copyBars(ctxOf(s), { from: 0, to: 0 }, 'L');
    const s2 = patch(s, pasteBars(ctxOf(s), clip, { at: 5, hand: 'R', octave: 1 }));
    expect(inBars(s2, 5, 5, 'R').map((n) => n.midi)).toEqual([60, 55]);
  });
  it('pasting past the end adds bars (and time)', () => {
    const s = tune();
    const clip = copyBars(ctxOf(s), { from: 0, to: 2 });
    const e = pasteBars(ctxOf(s), clip, { at: 7 })!;
    const s2 = patch(s, e);
    expect(s2.sheet!.bars).toBe(10);
    expect(s2.duration).toBeCloseTo(10 * 4 * 0.5, 6);
    expect(inBars(s2, 7, 9)).toEqual(inBars(s, 0, 2));
    const xml = xmlOf(s2);
    validXml(xml);
    expect(measures(xml)).toBe(10);
  });
  it('a note held into the copied bars starts at their bar line; one held past them ends at it', () => {
    let s = blank();
    // a whole note from beat 3 of bar 1, tied into bar 2
    s = write(s, 'R', 24, [[67, 48]]);
    const clip = copyBars(ctxOf(s), { from: 1, to: 1 });
    expect(clip.notes.map((n) => [n.midi, n.on, n.off])).toEqual([[67, 0, 24]]);
    const clip0 = copyBars(ctxOf(s), { from: 0, to: 0 });
    expect(clip0.notes.map((n) => [n.midi, n.on, n.off])).toEqual([[67, 24, 48]]);
    const s2 = patch(s, pasteBars(ctxOf(s), clip, { at: 4 }));
    expect(inBars(s2, 4, 4)).toEqual([{ midi: 67, on: 0, off: 24, hand: 'R' }]);
    validXml(xmlOf(s2));
  });
  it('a paste over the second half of a held note cuts it at the bar line', () => {
    let s = blank();
    s = write(s, 'R', 24, [[67, 48]]);
    const empty = copyBars(ctxOf(s), { from: 5, to: 5 });
    const s2 = patch(s, pasteBars(ctxOf(s), empty, { at: 1 }));
    expect(notesOf(s2).map((n) => [n.midi, n.on, n.off])).toEqual([[67, 24, 48]]);
  });
  it('keeps triplets', () => {
    let s = blank();
    s = write(s, 'R', 0, [[60, 4], [62, 4], [64, 4], [65, 12], [67, 24]]);
    expect(buildSheet(s, 'hard').tripletQuarters.has(0)).toBe(true);
    const s2 = patch(s, pasteBars(ctxOf(s), copyBars(ctxOf(s), { from: 0, to: 0 }), { at: 2 }));
    expect(inBars(s2, 2, 2)).toEqual(inBars(s, 0, 0));
    expect(buildSheet(s2, 'hard').tripletQuarters.has(8)).toBe(true);
    const xml = xmlOf(s2);
    validXml(xml);
    expect((xml.match(/<time-modification>/g) ?? []).length).toBe(6);
  });
  it('copies fingering, articulations, dynamics and slurs with the notes', () => {
    let s = tune();
    const hard = s.arrangements.hard;
    const [a, b] = hard.notes.filter((n) => n.hand === 'R').slice(0, 2);
    s = {
      ...s,
      arrangements: {
        ...s.arrangements,
        hard: {
          ...hard,
          notes: hard.notes.map((n) => (n.id === a.id ? { ...n, finger: 3 as const } : n)),
          marks: [
            { id: 'm1', kind: 'dyn', pos: 0, staff: 0, value: 'p' },
            { id: 'm2', kind: 'slur', from: a.id, to: b.id },
          ],
        },
      },
    };
    const s2 = patch(s, pasteBars(ctxOf(s), copyBars(ctxOf(s), { from: 0, to: 0 }), { at: 4 }));
    const marks = s2.arrangements.hard.marks!;
    expect(marks.filter((m) => m.kind === 'dyn').map((m) => m.kind === 'dyn' && m.pos)).toEqual([0, 4 * 48]);
    expect(marks.filter((m) => m.kind === 'slur').length).toBe(2);
    const t = ctxOf(s2).score.time;
    expect(s2.arrangements.hard.notes.filter((n) => n.finger === 3).map((n) => n.pin!.on)).toEqual([0, t.measureStart(4)]);
  });
  it('3/4 bars pasted into 4/4 bars (after a time change) start at the bar line', () => {
    let s = blank({ beatsPerBar: 3 });
    s = { ...s, sheet: { ...s.sheet!, meters: [{ pos: 4 * 36, beatsPerBar: 4, beatUnit: 4 }] } };
    s = write(s, 'R', 0, [[60, 12], [62, 12], [64, 12]]);
    const s2 = patch(s, pasteBars(ctxOf(s), copyBars(ctxOf(s), { from: 0, to: 0 }), { at: 5 }));
    const t = ctxOf(s2).score.time;
    expect(t.measureStart(5)).toBe(4 * 36 + 48);
    expect(inBars(s2, 5, 5)).toEqual(inBars(s, 0, 0));
    validXml(xmlOf(s2));
  });
  it('a pickup bar pasted into a full bar lines up with its end', () => {
    let s = blank({ pickup: 1 });
    s = write(s, 'R', 0, [[67, 12]]);
    const clip = copyBars(ctxOf(s), { from: 0, to: 0 });
    expect(clip.bars[0]).toEqual({ len: 12, short: true });
    const s2 = patch(s, pasteBars(ctxOf(s), clip, { at: 3 }));
    expect(inBars(s2, 3, 3)).toEqual([{ midi: 67, on: 36, off: 48, hand: 'R' }]);
  });
});

describe('clear bars', () => {
  it('removes the notes and keeps the time; held notes are cut at the edges', () => {
    let s = tune();
    s = write(s, 'R', 3 * 48 + 24, [[72, 48]]);
    const e = clearBars(ctxOf(s), { from: 1, to: 2 })!;
    const s2 = patch(s, e);
    expect(inBars(s2, 1, 2)).toEqual([]);
    expect(inBars(s2, 0, 0)).toEqual(inBars(s, 0, 0));
    expect(s2.duration).toBe(s.duration);
    expect(s2.sheet!.bars).toBe(8);
    // one hand only
    const s3 = patch(s, clearBars(ctxOf(s), { from: 0, to: 0 }, 'L'));
    expect(inBars(s3, 0, 0, 'L')).toEqual([]);
    expect(inBars(s3, 0, 0, 'R')).toEqual(inBars(s, 0, 0, 'R'));
    // a note held over the bar line: the part outside stays
    const s4 = patch(s, clearBars(ctxOf(s), { from: 4, to: 4 }));
    expect(notesOf(s4).filter((n) => n.midi === 72).map((n) => [n.on, n.off])).toEqual([[3 * 48 + 24, 4 * 48]]);
    expect(clearBars(ctxOf(s), { from: 6, to: 7 })).toBeNull();
  });
});

describe('repeat, insert and delete bars', () => {
  it('repeat copies the bars right after themselves and moves the rest later', () => {
    const s = tune();
    const e = repeatBars(ctxOf(s), { from: 0, to: 1 })!;
    expect(e.bars).toEqual({ from: 2, to: 3 });
    const s2 = patch(s, e);
    expect(s2.sheet!.bars).toBe(10);
    expect(s2.duration).toBeCloseTo(10 * 2, 6);
    expect(inBars(s2, 2, 3)).toEqual(inBars(s, 0, 1));
    expect(inBars(s2, 4, 4)).toEqual(inBars(s, 2, 2));
    expect(inBars(s2, 0, 1)).toEqual(inBars(s, 0, 1));
    // the copies are selected
    expect(e.select.length).toBe(inBars(s, 0, 1).length);
    // seconds follow: bar 5 now starts 4 s later
    const d = s2.arrangements.hard.notes.find((n) => n.pin!.on === 4 * 48)!;
    expect(d.start).toBeCloseTo(8, 6);
    pinsAgree(s2);
    expect(s2.tempo.beats.length).toBeGreaterThanOrEqual(40);
    const xml = xmlOf(s2);
    validXml(xml);
    expect(measures(xml)).toBe(10);
  });
  it('repeat with one hand leaves the other hand’s new bars empty', () => {
    const s = tune();
    const s2 = patch(s, repeatBars(ctxOf(s), { from: 0, to: 0 }, 'R'));
    expect(inBars(s2, 1, 1, 'R')).toEqual(inBars(s, 0, 0, 'R'));
    expect(inBars(s2, 1, 1, 'L')).toEqual([]);
    expect(inBars(s2, 2, 2, 'L')).toEqual(inBars(s, 1, 1, 'L'));
  });
  it('insert puts empty bars before or after a bar', () => {
    const s = tune();
    const before = insertBars(ctxOf(s), 1, 2, 'before')!;
    expect(before.bars).toEqual({ from: 1, to: 2 });
    const s2 = patch(s, before);
    expect(s2.sheet!.bars).toBe(10);
    expect(inBars(s2, 1, 2)).toEqual([]);
    expect(inBars(s2, 3, 4)).toEqual(inBars(s, 1, 2));
    pinsAgree(s2);
    const after = patch(s, insertBars(ctxOf(s), 0, 1, 'after'));
    expect(inBars(after, 1, 1)).toEqual([]);
    expect(inBars(after, 2, 2)).toEqual(inBars(s, 1, 1));
    // at the very end
    const end = patch(s, insertBars(ctxOf(s), 7, 3, 'after'));
    expect(end.sheet!.bars).toBe(11);
    expect(measures(xmlOf(end))).toBe(11);
  });
  it('delete removes the time: the music after moves earlier', () => {
    const s = tune();
    const s2 = patch(s, deleteBars(ctxOf(s), { from: 1, to: 1 }));
    expect(s2.sheet!.bars).toBe(7);
    expect(s2.duration).toBeCloseTo(7 * 2, 6);
    expect(inBars(s2, 1, 1)).toEqual(inBars(s, 2, 2));
    expect(inBars(s2, 0, 0)).toEqual(inBars(s, 0, 0));
    pinsAgree(s2);
    const xml = xmlOf(s2);
    validXml(xml);
    expect(measures(xml)).toBe(7);
    // not every bar
    expect(deleteBars(ctxOf(s), { from: 0, to: 7 })).toBeNull();
  });
  it('a note held across a deleted or inserted edge is cut there', () => {
    let s = blank();
    s = write(s, 'R', 24, [[67, 48]]); // beat 3 of bar 1 to beat 3 of bar 2
    const del = patch(s, deleteBars(ctxOf(s), { from: 1, to: 1 }));
    expect(notesOf(del).map((n) => [n.midi, n.on, n.off])).toEqual([[67, 24, 48]]);
    const ins = patch(s, insertBars(ctxOf(s), 0, 1, 'after'));
    expect(notesOf(ins).map((n) => [n.midi, n.on, n.off])).toEqual([
      [67, 24, 48],
      [67, 96, 120],
    ]);
    pinsAgree(ins);
    validXml(xmlOf(ins));
  });
  it('a repeat cuts a note held out of the bars at their end; the copy runs on into the bar after', () => {
    let s = blank();
    s = write(s, 'R', 24, [[67, 48]]);
    const s2 = patch(s, repeatBars(ctxOf(s), { from: 0, to: 0 }));
    expect(notesOf(s2).map((n) => [n.on, n.off])).toEqual([
      [24, 48],
      [72, 120],
    ]);
    pinsAgree(s2);
  });
  it('triplets stay triplets in the repeated bars', () => {
    let s = blank();
    s = write(s, 'R', 0, [[60, 4], [62, 4], [64, 4], [65, 12], [67, 24]]);
    const s2 = patch(s, repeatBars(ctxOf(s), { from: 0, to: 0 }));
    expect(inBars(s2, 1, 1)).toEqual(inBars(s, 0, 0));
    expect(buildSheet(s2, 'hard').tripletQuarters.has(4)).toBe(true);
    validXml(xmlOf(s2));
  });
  it('works in 3/4 and 6/8', () => {
    for (const [bpb, unit, len] of [
      [3, 4, 36],
      [6, 8, 36],
    ] as const) {
      let s = blank({ beatsPerBar: bpb, beatUnit: unit, tempo: 80 });
      s = write(s, 'R', 0, unit === 8 ? [[60, 18], [64, 6], [62, 12], [67, 36]] : [[60, 12], [64, 12], [67, 12], [72, 36]]);
      const r = patch(s, repeatBars(ctxOf(s), { from: 0, to: 1 }));
      expect(inBars(r, 2, 3)).toEqual(inBars(s, 0, 1));
      expect(ctxOf(r).score.time.measureStart(2)).toBe(2 * len);
      expect(measures(xmlOf(r))).toBe(10);
      pinsAgree(r);
      const d = patch(r, deleteBars(ctxOf(r), { from: 0, to: 0 }));
      expect(inBars(d, 0, 0)).toEqual(inBars(s, 1, 1));
      expect(measures(xmlOf(d))).toBe(9);
      const i = patch(d, insertBars(ctxOf(d), 0, 1, 'before'));
      expect(inBars(i, 0, 0)).toEqual([]);
      expect(inBars(i, 1, 1)).toEqual(inBars(s, 1, 1));
      validXml(xmlOf(i));
    }
  });
  it('a pickup bar: repeat and insert before it are refused; deleting it removes the pickup', () => {
    let s = blank({ pickup: 1 });
    s = write(s, 'R', 0, [[67, 12], [72, 48], [71, 48]]);
    expect(barTimeBlock(ctxOf(s), 'repeat', { from: 0, to: 1 })).toMatch(/pickup/);
    expect(repeatBars(ctxOf(s), { from: 0, to: 1 })).toBeNull();
    expect(insertBars(ctxOf(s), 0, 1, 'before')).toBeNull();
    // bars after the pickup are fine
    const r = patch(s, repeatBars(ctxOf(s), { from: 1, to: 1 }));
    expect(inBars(r, 2, 2)).toEqual(inBars(s, 1, 1));
    expect(r.sheet!.grid.pickup).toBe(12);
    const ins = patch(s, insertBars(ctxOf(s), 0, 1, 'after'));
    expect(ctxOf(ins).score.time.measureStart(2)).toBe(12 + 48);
    expect(inBars(ins, 2, 2)).toEqual(inBars(s, 1, 1));
    const d = patch(s, deleteBars(ctxOf(s), { from: 0, to: 0 }));
    expect(d.sheet!.grid.pickup).toBe(0);
    expect(inBars(d, 0, 1)).toEqual(inBars(s, 1, 2));
    const xml = xmlOf(d);
    validXml(xml);
    expect(xml).not.toContain('implicit="yes"');
    pinsAgree(d);
  });
  it('key and time changes after the edited bars move with them', () => {
    let s = tune();
    s = { ...s, sheet: { ...s.sheet!, keys: [{ pos: 5 * 48, fifths: 2, mode: 'major' }], meters: [{ pos: 6 * 48, beatsPerBar: 3, beatUnit: 4 }] } };
    const ins = patch(s, insertBars(ctxOf(s), 1, 2, 'before'));
    expect(ins.sheet!.keys).toEqual([{ pos: 7 * 48, fifths: 2, mode: 'major' }]);
    expect(ins.sheet!.meters).toEqual([{ pos: 8 * 48, beatsPerBar: 3, beatUnit: 4 }]);
    expect(buildSheet(ins, 'hard').keys.map((k) => [k.measure, k.fifths])).toEqual([
      [0, 0],
      [7, 2],
    ]);
    const rep = patch(s, repeatBars(ctxOf(s), { from: 2, to: 3 }));
    expect(rep.sheet!.keys![0].pos).toBe(7 * 48);
    const del = patch(s, deleteBars(ctxOf(s), { from: 0, to: 1 }));
    expect(del.sheet!.keys).toEqual([{ pos: 3 * 48, fifths: 2, mode: 'major' }]);
    expect(del.sheet!.meters).toEqual([{ pos: 4 * 48, beatsPerBar: 3, beatUnit: 4 }]);
    validXml(xmlOf(del));
  });
  it('a key change inside deleted bars moves to where the music after them starts', () => {
    let s = tune();
    s = { ...s, sheet: { ...s.sheet!, keys: [{ pos: 2 * 48, fifths: -3, mode: 'major' }] } };
    const del = patch(s, deleteBars(ctxOf(s), { from: 2, to: 3 }));
    expect(del.sheet!.keys).toEqual([{ pos: 2 * 48, fifths: -3, mode: 'major' }]);
    const del2 = patch(s, deleteBars(ctxOf(s), { from: 1, to: 2 }));
    expect(del2.sheet!.keys).toEqual([{ pos: 48, fifths: -3, mode: 'major' }]);
    // from the first bar: the change is at the start now
    const del3 = patch(s, deleteBars(ctxOf(s), { from: 0, to: 2 }));
    expect(del3.sheet!.keys).toEqual([{ pos: 0, fifths: -3, mode: 'major' }]);
    expect(buildSheet(del3, 'hard').fifths).toBe(-3);
  });
  it('bars inserted next to a bar take its key and time; a repeat restores them after', () => {
    let s = tune();
    s = { ...s, sheet: { ...s.sheet!, meters: [{ pos: 2 * 48, beatsPerBar: 3, beatUnit: 4 }] } };
    // bar 3 (index 2) is 3/4: a bar inserted after it is 3/4 too
    const ins = patch(s, insertBars(ctxOf(s), 2, 1, 'after'));
    const t = ctxOf(ins).score.time;
    expect(t.measureLenAt(3)).toBe(36);
    // inserted before bar 3 (the first 3/4 bar): 3/4
    const ins2 = patch(s, insertBars(ctxOf(s), 2, 1, 'before'));
    expect(ins2.sheet!.meters).toEqual([{ pos: 2 * 48, beatsPerBar: 3, beatUnit: 4 }]);
    expect(ctxOf(ins2).score.time.measureLenAt(2)).toBe(36);
    // repeat bars 2–3 (4/4 then 3/4): the copy starts in 4/4 again, then 3/4
    const rep = patch(s, repeatBars(ctxOf(s), { from: 1, to: 2 }));
    const rt = ctxOf(rep).score.time;
    expect([1, 2, 3, 4, 5].map((m) => rt.measureLenAt(m))).toEqual([48, 36, 48, 36, 36]);
    validXml(xmlOf(rep));
  });
  it('tempo marks after the bars move with them', () => {
    let s = tune();
    s = { ...s, sheet: { ...s.sheet!, tempos: [{ pos: 4 * 48, bpm: 90, unit: 'q', retimed: false }] } };
    const ins = patch(s, insertBars(ctxOf(s), 0, 1, 'before'));
    expect(ins.sheet!.tempos!.map((x) => x.pos)).toEqual([5 * 48]);
    const del = patch(s, deleteBars(ctxOf(s), { from: 4, to: 4 }));
    expect(del.sheet!.tempos!.map((x) => x.pos)).toEqual([4 * 48]);
  });
  it('songs with a recording can’t change their bars', () => {
    const s = { ...tune(), hasAudio: true };
    expect(barTimeBlock(ctxOf(s), 'delete', { from: 1, to: 1 })).toMatch(/recording/);
    expect(repeatBars(ctxOf(s), { from: 0, to: 0 })).toBeNull();
    expect(insertBars(ctxOf(s), 0, 1, 'after')).toBeNull();
    expect(deleteBars(ctxOf(s), { from: 0, to: 0 })).toBeNull();
  });
  it('Easy and Medium follow Hard after a bar edit', () => {
    const s = tune();
    const rep = patch(s, repeatBars(ctxOf(s), { from: 0, to: 1 }));
    const fresh = refreshWrittenLevels(rep);
    expect(fresh).not.toBeNull();
    for (const lv of ['easy', 'medium'] as const) {
      const n = fresh!.arrangements[lv].notes;
      // the repeated bars are there on the easier levels too (bars 3–4 start at 8 s at 120 BPM)
      expect(n.some((x) => x.start >= 4 - 1e-6 && x.start < 8 - 1e-6)).toBe(true);
      validXml(xmlOf(fresh!, lv));
      expect(measures(xmlOf(fresh!, lv))).toBe(10);
    }
  });
});
