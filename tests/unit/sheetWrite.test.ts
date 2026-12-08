/** Write mode: letters at a cursor (octave, key signature, overwrite, chords, rests, backspace, lengths, bars). */
import { describe, expect, it } from 'vitest';
import type { Difficulty, Song } from '../../src/lib/music/types';
import { sortNotes } from '../../src/lib/music/cleanup';
import { buildSheet, toMusicXml } from '../../src/lib/sheet';
import { newWrittenSong, type BlankSongOptions } from '../../src/lib/sheet/blank';
import { spanOf, type SheetCtx, type SheetEditResult } from '../../src/lib/sheet/edit';
import {
  backspaceOp,
  barBeat,
  barStep,
  chordOp,
  chordToneMidi,
  cursorStart,
  cursorStep,
  letterToMidi,
  prevMidiAt,
  restOp,
  snapForLength,
  toggleDot,
  writeLength,
  writeOp,
  GROW_BARS,
  type Letter,
  type WriteHand,
} from '../../src/lib/sheet/write';
import { DIV } from '../../src/lib/sheet/types';
import { refreshWrittenLevels } from '../../src/lib/songs';

const blank = (o: Partial<BlankSongOptions> = {}): Song => newWrittenSong({ title: 'Test piece', beatsPerBar: 4, beatUnit: 4, fifths: 0, mode: 'major', tempo: 120, bars: 8, ...o });
const ctxOf = (song: Song, level: Difficulty = 'hard'): SheetCtx => ({ song, level, score: buildSheet(song, level) });

/** The song after an edit, as runSheetEdit applies it. */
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

/** A small typist: letters, lengths, rests and backspace at a per-hand cursor. */
class Typist {
  cursor: Record<WriteHand, number> = { R: 0, L: 0 };
  last: Record<WriteHand, number | null> = { R: null, L: null };
  hand: WriteHand = 'R';
  len = 12;
  constructor(public song: Song, public level: Difficulty = 'hard') {}
  get ctx() {
    return ctxOf(this.song, this.level);
  }
  note(letter: Letter, len = this.len) {
    const ctx = this.ctx;
    const k = ctx.score.keys[0];
    const prev = this.last[this.hand] ?? prevMidiAt(ctx, this.hand, this.cursor[this.hand]);
    const midi = letterToMidi(letter, prev, k.fifths, this.hand, k.minorTonic);
    const r = writeOp(ctx, { cursor: this.cursor[this.hand], hand: this.hand, midi, len });
    this.song = apply(this.song, r.edit, this.level);
    this.cursor[this.hand] = r.cursor;
    this.last[this.hand] = midi;
    return this;
  }
  chord(letter: Letter) {
    const r = chordOp(this.ctx, { cursor: this.cursor[this.hand], hand: this.hand, letter, below: this.last[this.hand] });
    if (!r) throw new Error('no chord');
    this.song = apply(this.song, r.edit, this.level);
    this.last[this.hand] = r.midi;
    return this;
  }
  rest(len = this.len) {
    const r = restOp(this.ctx, { cursor: this.cursor[this.hand], hand: this.hand, len });
    this.song = apply(this.song, r.edit, this.level);
    this.cursor[this.hand] = r.cursor;
    return this;
  }
  back() {
    const r = backspaceOp(this.ctx, { cursor: this.cursor[this.hand], hand: this.hand, len: this.len });
    this.song = apply(this.song, r.edit, this.level);
    this.cursor[this.hand] = r.cursor;
    return this;
  }
  notes(hand?: WriteHand) {
    const ctx = this.ctx;
    return this.song.arrangements[this.level].notes
      .filter((n) => !hand || n.hand === hand)
      .map((n) => ({ midi: n.midi, ...spanOf(ctx, n), hand: n.hand }))
      .sort((a, b) => a.on - b.on || a.midi - b.midi);
  }
}

describe('letterToMidi', () => {
  it('writes the first note near C5 (right hand) or C3 (left hand)', () => {
    expect(letterToMidi('C', null, 0, 'R')).toBe(72);
    expect(letterToMidi('G', null, 0, 'R')).toBe(67);
    expect(letterToMidi('F', null, 0, 'R')).toBe(77);
    expect(letterToMidi('C', null, 0, 'L')).toBe(48);
    expect(letterToMidi('A', null, 0, 'L')).toBe(45);
  });
  it('picks the octave closest to the previous note (within a fourth)', () => {
    expect(letterToMidi('D', 60, 0, 'R')).toBe(62);
    expect(letterToMidi('B', 60, 0, 'R')).toBe(59);
    expect(letterToMidi('G', 60, 0, 'R')).toBe(55);
    expect(letterToMidi('F', 60, 0, 'R')).toBe(65);
    expect(letterToMidi('C', 60, 0, 'R')).toBe(60);
    expect(letterToMidi('E', 71, 0, 'R')).toBe(76);
  });
  it('takes the sharp or flat of the key signature', () => {
    // G major: F♯; D major: F♯ and C♯
    expect(letterToMidi('F', 67, 1, 'R')).toBe(66);
    expect(letterToMidi('C', 62, 2, 'R')).toBe(61);
    // E♭ major (3 flats): B♭, E♭, A♭; F stays
    expect(letterToMidi('B', 63, -3, 'R')).toBe(58);
    expect(letterToMidi('E', 60, -3, 'R')).toBe(63);
    expect(letterToMidi('A', 67, -3, 'R')).toBe(68);
    expect(letterToMidi('F', 67, -3, 'R')).toBe(65);
    // D minor (1 flat): B♭; the leading tone C♯ is not in the signature (C stays C)
    expect(letterToMidi('B', 62, -1, 'R', 2)).toBe(58);
    expect(letterToMidi('C', 62, -1, 'R', 2)).toBe(60);
  });
  it('keeps notes on the piano', () => {
    expect(letterToMidi('C', 107, 0, 'R')).toBe(108);
    expect(letterToMidi('D', 108, 0, 'R')).toBeLessThanOrEqual(108);
    expect(letterToMidi('A', 22, 0, 'L')).toBe(21);
  });
  it('chord tones go to the nearest one above', () => {
    expect(chordToneMidi('E', 60, 0)).toBe(64);
    expect(chordToneMidi('C', 60, 0)).toBe(72);
    expect(chordToneMidi('G', 64, 0)).toBe(67);
    expect(chordToneMidi('B', 62, -2)).toBe(70);
  });
});

describe('writing at the cursor', () => {
  it('writes notes one after another and moves the cursor by the length', () => {
    const t = new Typist(blank());
    t.note('E').note('D').note('C').note('D');
    expect(t.notes().map((n) => [n.midi, n.on, n.off])).toEqual([
      [76, 0, 12],
      [74, 12, 24],
      [72, 24, 36],
      [74, 36, 48],
    ]);
    expect(t.cursor.R).toBe(48);
  });

  it('lengths: 16th to whole, dotted and triplet', () => {
    const t = new Typist(blank());
    t.note('C', 3).note('D', 6).note('E', 9).note('F', 12).note('G', 18).note('A', 24).note('B', 36).note('C', 48);
    const lens = t.notes().map((n) => n.off - n.on);
    expect(lens).toEqual([3, 6, 9, 12, 18, 24, 36, 48]);
    expect(toggleDot(12)).toBe(18);
    expect(toggleDot(18)).toBe(12);
    expect(toggleDot(3)).toBe(3);
    // triplet 8ths: three in a beat
    const ctx = ctxOf(blank());
    expect(writeLength(ctx, 6, true)).toBe(4);
    expect(writeLength(ctx, 12, true)).toBe(8);
    expect(writeLength(ctx, 3, true)).toBe(3);
    const u = new Typist(blank());
    u.len = 4;
    u.note('C').note('D').note('E');
    u.len = 12;
    u.note('F');
    expect(u.notes().map((n) => [n.on, n.off])).toEqual([
      [0, 4],
      [4, 8],
      [8, 12],
      [12, 24],
    ]);
    expect(u.cursor.R).toBe(24);
    const sc = buildSheet(u.song, 'hard');
    expect(sc.tripletQuarters.has(0)).toBe(true);
    // no triplets in 6/8
    expect(writeLength(ctxOf(blank({ beatsPerBar: 6, beatUnit: 8 })), 6, true)).toBe(6);
  });

  it('overwrites: notes starting under the new one go, one sounding into it is cut', () => {
    const t = new Typist(blank());
    t.note('C', 24).note('E', 12).note('F', 12);
    // back to beat 2 (inside the half note), write a quarter G over the half note's second half
    t.cursor.R = 12;
    t.last.R = null;
    t.note('G', 24);
    expect(t.notes().map((n) => [n.midi, n.on, n.off])).toEqual([
      [72, 0, 12],
      [67, 12, 36],
      [77, 36, 48],
    ]);
    // the other hand is never touched
    const u = new Typist(t.song);
    u.hand = 'L';
    u.note('C', 48);
    u.hand = 'R';
    u.cursor.R = 0;
    u.note('A', 12);
    expect(u.notes('L').map((n) => [n.midi, n.on, n.off])).toEqual([[48, 0, 48]]);
  });

  it('Shift+letter adds to the chord just written; the cursor stays', () => {
    const t = new Typist(blank());
    t.note('C').chord('E').chord('G');
    expect(t.cursor.R).toBe(12);
    expect(t.notes().map((n) => [n.midi, n.on, n.off])).toEqual([
      [72, 0, 12],
      [76, 0, 12],
      [79, 0, 12],
    ]);
    // the next letter is near the chord's last added tone (G5): A5
    t.note('A');
    expect(t.notes().at(-1)).toMatchObject({ midi: 81, on: 12, off: 24 });
    // no chord at the cursor: chordOp says so
    expect(chordOp(t.ctx, { cursor: 40, hand: 'R', letter: 'C' })).toBeNull();
  });

  it('a rest moves the cursor, and clears the hand’s notes under it', () => {
    const t = new Typist(blank());
    t.note('C').rest().note('E');
    expect(t.notes().map((n) => [n.midi, n.on])).toEqual([
      [72, 0],
      [76, 24],
    ]);
    t.cursor.R = 0;
    t.rest(48);
    expect(t.notes()).toEqual([]);
    expect(t.cursor.R).toBe(48);
  });

  it('Backspace removes the chord ending at the cursor, else steps back', () => {
    const t = new Typist(blank());
    t.note('C').note('D').chord('F');
    t.back();
    expect(t.cursor.R).toBe(12);
    expect(t.notes().map((n) => n.midi)).toEqual([72]);
    t.back();
    expect(t.notes()).toEqual([]);
    expect(t.cursor.R).toBe(0);
    t.cursor.R = 30;
    t.back();
    expect(t.cursor.R).toBe(18);
  });

  it('cursor moves: by the length, and to bar starts', () => {
    const ctx = ctxOf(blank());
    expect(cursorStep(12, 12, 1)).toBe(24);
    expect(cursorStep(6, 12, -1)).toBe(0);
    expect(barStep(ctx, 12, 1)).toBe(48);
    expect(barStep(ctx, 60, -1)).toBe(48);
    expect(barStep(ctx, 48, -1)).toBe(0);
    // a note across the bar line is written tied, and the cursor is in the next bar
    const t = new Typist(blank());
    t.cursor.R = 36;
    t.note('C', 24);
    expect(t.cursor.R).toBe(60);
    expect(barBeat(t.ctx, 60)).toEqual({ bar: 2, beat: '2' });
    expect(barBeat(t.ctx, 66)).toEqual({ bar: 2, beat: '2½' });
    expect(cursorStart(t.ctx, 'R')).toBe(60);
    expect(cursorStart(t.ctx, 'L')).toBe(0);
  });

  it('adds four bars when the cursor reaches the last bar (one step with the note)', () => {
    const song = blank({ bars: 2 });
    expect(buildSheet(song, 'hard').measureCount).toBe(2);
    const t = new Typist(song);
    t.note('C', 48);
    expect(t.song.sheet!.bars).toBe(2 + GROW_BARS);
    expect(buildSheet(t.song, 'hard').measureCount).toBe(6);
    expect(t.song.duration).toBeCloseTo(6 * 2, 6);
    // the next notes stay inside: no more bars until the last one is reached
    t.note('D', 48);
    expect(t.song.sheet!.bars).toBe(6);
  });

  it('a pickup: bar 0 is short; the first full bar starts after it', () => {
    const t = new Typist(blank({ pickup: 1 }));
    expect(barBeat(t.ctx, 0)).toEqual({ bar: 0, beat: '4' });
    t.note('G').note('C', 48);
    expect(t.notes().map((n) => [n.midi, n.on, n.off])).toEqual([
      [67, 0, 12],
      [72, 12, 60],
    ]);
    expect(barBeat(t.ctx, 12)).toEqual({ bar: 1, beat: '1' });
  });

  it('6/8 and 2/2', () => {
    const six = new Typist(blank({ beatsPerBar: 6, beatUnit: 8 }));
    six.note('C', 18).note('D', 6).note('E', 12);
    expect(six.notes().map((n) => [n.on, n.off])).toEqual([
      [0, 18],
      [18, 24],
      [24, 36],
    ]);
    expect(barBeat(six.ctx, 18)).toEqual({ bar: 1, beat: '2' });
    expect(barBeat(six.ctx, 36)).toEqual({ bar: 2, beat: '1' });
    const cut = new Typist(blank({ beatsPerBar: 2, beatUnit: 2 }));
    cut.note('C', 24).note('D', 12).note('E', 12).note('F', 48);
    expect(cut.notes().map((n) => [n.on, n.off])).toEqual([
      [0, 24],
      [24, 36],
      [36, 48],
      [48, 96],
    ]);
    expect(barBeat(cut.ctx, 24)).toEqual({ bar: 1, beat: '2' });
  });

  it('the written notes come out in the MusicXML and the piano roll at the tempo’s times', () => {
    // 3/4 in D major at 90: F♯, the chord, a rest, then the left hand
    const t = new Typist(blank({ beatsPerBar: 3, beatUnit: 4, fifths: 2, tempo: 90 }));
    t.note('F').note('G', 24).note('A').chord('D').rest(24);
    t.hand = 'L';
    t.note('D', 36).note('A', 36);
    const sec = 60 / 90;
    const roll = t.song.arrangements.hard.notes.map((n) => ({ midi: n.midi, start: n.start, dur: n.dur, hand: n.hand })).sort((a, b) => a.start - b.start || a.midi - b.midi);
    const want = [
      { midi: 50, start: 0, dur: 3, hand: 'L' },
      { midi: 78, start: 0, dur: 1, hand: 'R' },
      { midi: 79, start: 1, dur: 2, hand: 'R' },
      { midi: 45, start: 3, dur: 3, hand: 'L' },
      { midi: 81, start: 3, dur: 1, hand: 'R' },
      { midi: 86, start: 3, dur: 1, hand: 'R' },
    ];
    expect(roll.length).toBe(want.length);
    roll.forEach((n, i) => {
      expect(n.midi).toBe(want[i].midi);
      expect(n.hand).toBe(want[i].hand);
      expect(n.start).toBeCloseTo(want[i].start * sec, 6);
      expect(n.dur).toBeCloseTo(want[i].dur * sec, 6);
    });
    const xml = toMusicXml(buildSheet(t.song, 'hard'), { title: 'Test piece' });
    expect(xml).toContain('<fifths>2</fifths>');
    expect(xml).toContain('<beats>3</beats><beat-type>4</beat-type>');
    expect(xml).toMatch(/<per-minute>90<\/per-minute>/);
    const notes = [...xml.matchAll(/<note>(?:(?!<\/note>)[\s\S])*?<pitch><step>([A-G])<\/step>(?:<alter>(-?\d)<\/alter>)?<octave>(\d)<\/octave><\/pitch><duration>(\d+)<\/duration>/g)].map((m) => `${m[1]}${m[2] === '1' ? '#' : m[2] === '-1' ? 'b' : ''}${m[3]}:${m[4]}`);
    // measure by measure: the treble staff, then the bass staff
    expect(notes).toEqual(['F#5:12', 'G5:24', 'D3:36', 'A5:12', 'D6:12', 'A2:36']);
    // the half rest after the chord in bar 2
    expect(xml).toMatch(/<note><rest\/><duration>24<\/duration><voice>1<\/voice>/);
  });
});

describe('a click on the staff', () => {
  it('lands on the grid of the length being written', () => {
    const ctx = new Typist(blank()).ctx; // 4/4: bars of 48
    expect(snapForLength(ctx, 3, 12)).toBe(0); // a quarter: beats
    expect(snapForLength(ctx, 9, 12)).toBe(12);
    expect(snapForLength(ctx, 9, 6)).toBe(12); // an 8th: 8ths
    expect(snapForLength(ctx, 3, 3)).toBe(3); // a 16th: 16ths
    expect(snapForLength(ctx, 45, 24)).toBe(36); // a half: beats, inside the bar
    expect(snapForLength(ctx, 53, 12)).toBe(48); // the next bar
    expect(snapForLength(ctx, 14, 12, 15)).toBe(15); // near the cursor: at the cursor
    expect(snapForLength(ctx, 21, 12, 15)).toBe(24);
  });
  it('6/8 counts 8ths for a quarter; a pickup bar counts back from its bar line', () => {
    const ctx68 = new Typist(blank({ beatsPerBar: 6, beatUnit: 8 })).ctx;
    expect(snapForLength(ctx68, 7, 12)).toBe(6);
    expect(snapForLength(ctx68, 16, 18)).toBe(18);
    const up = new Typist(blank({ beatsPerBar: 3, beatUnit: 4, pickup: 1 })).ctx; // bar 0: one beat (12)
    expect(snapForLength(up, 2, 6)).toBe(0);
    expect(snapForLength(up, 5, 6)).toBe(6);
    expect(snapForLength(up, 11, 24)).toBe(0); // a half doesn't fit the beat: its start
  });
});

describe('Easy and Medium of a written song follow Hard', () => {
  it('are made again when Hard changed and they were not edited', () => {
    const t = new Typist(blank());
    t.note('C').note('E').note('G').note('C', 12);
    t.hand = 'L';
    t.note('C', 48);
    const next = refreshWrittenLevels(t.song)!;
    expect(next).not.toBeNull();
    expect(next.arrangements.easy.notes.length).toBeGreaterThan(0);
    expect(next.arrangements.medium.notes.length).toBeGreaterThan(0);
    // nothing changed since: no new levels
    expect(refreshWrittenLevels(next)).toBeNull();
    // an edited level is kept
    const edited = { ...t.song, arrangements: { ...t.song.arrangements, easy: { ...t.song.arrangements.easy, edited: true } } };
    const r = refreshWrittenLevels(edited)!;
    expect(r.arrangements.easy).toBe(edited.arrangements.easy);
    expect(r.arrangements.medium.notes.length).toBeGreaterThan(0);
    // other songs: never
    expect(refreshWrittenLevels({ ...t.song, source: { kind: 'score' } })).toBeNull();
  });
});

void DIV;
