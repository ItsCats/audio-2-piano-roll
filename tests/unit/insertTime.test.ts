/** Empty time put into a song (lib/sheet/insertTime.ts): what moves, what stays, and that the sheet stays the same music. */
import { describe, expect, it } from 'vitest';
import { demoSong, easyMediumFromHard, hardSignature } from '../../src/lib/songs';
import { beatsInBar, insertTime } from '../../src/lib/sheet/insertTime';
import { ensureSheet } from '../../src/lib/sheet/lock';
import { buildSheet } from '../../src/lib/sheet';
import { gridFromLock } from '../../src/lib/sheet/grid';
import { regularBeats } from '../../src/lib/music/beats';
import type { Note, Song } from '../../src/lib/music/types';

const starts = (s: Pick<Song, 'arrangements'>, d: 'easy' | 'medium' | 'hard' = 'hard') => s.arrangements[d].notes.map((n) => +n.start.toFixed(4));
const apply = (s: Song, at: number, beats: number): Song => ({ ...s, ...insertTime(s, at, beats, 'hard')! });
/** a small song of our own: a note on every beat, 120 to the minute, 4/4, 16 beats */
function small(more: Partial<Song> = {}): Song {
  const s = demoSong();
  const notes: Note[] = Array.from({ length: 16 }, (_, i) => ({ id: i + 1, midi: 60 + (i % 5), start: i * 0.5, dur: 0.45, vel: 0.7, hand: 'R' as const }));
  const a = { notes, pedal: [], edited: false, generatedAt: 0 };
  return { ...s, sheet: undefined, guitar: undefined, duration: 8, base: notes, basePedal: [], tempo: { ...s.tempo, bpm: 120, qpm: undefined, beats: regularBeats(120, 0, 8), beatsPerBar: 4, beatUnit: undefined, downbeatIndex: 0 }, arrangements: { easy: { ...a }, medium: { ...a }, hard: { ...a } }, ...more };
}

describe('putting time in', () => {
  it('everything from the point on moves by the same amount, on every level; what came before stays', () => {
    const s = small();
    const t = apply(s, 2, 4);
    for (const d of ['easy', 'medium', 'hard'] as const) expect(starts(t, d)).toEqual(starts(s, d).map((x) => (x < 2 ? x : x + 2)));
    expect(t.base.map((n) => n.start)).toEqual(s.base.map((n) => (n.start < 2 ? n.start : n.start + 2)));
    expect(t.duration).toBe(10);
    expect(t.arrangements.hard.edited).toBe(true);
    // the song handed in is not changed
    expect(s.arrangements.hard.notes[4].start).toBe(2);
  });

  it('the beats stay regular, for whole beats and for parts of one', () => {
    for (const n of [1, 4, 0.25, 0.5]) {
      const t = apply(small(), 2, n);
      t.tempo.beats.forEach((b, i) => expect(b).toBeCloseTo(i * 0.5, 6));
      expect(t.tempo.beats.at(-1)!).toBeGreaterThanOrEqual(small().tempo.beats.at(-1)! + n * 0.5 - 0.51);
      expect(t.tempo.downbeatIndex).toBe(0);
    }
  });

  it('a played tempo: the new beats are as long as the ones there, and the later ones keep their own lengths', () => {
    const beats = [0, 0.5, 1.02, 1.5, 1.96, 2.5, 3.1, 3.6, 4.2, 4.8];
    const s = small({ tempo: { ...small().tempo, beats } });
    const t = apply(s, 1.96, 4);
    expect(t.tempo.beats.slice(0, 5)).toEqual(beats.slice(0, 5));
    const gap = 4 * (2.5 - 1.96);
    t.tempo.beats.slice(8).forEach((b, i) => expect(b).toBeCloseTo(beats[4 + i] + gap, 6));
  });

  it('a chord that isn’t quite together moves as one; a note held over the point stays', () => {
    const s = small();
    const notes = [{ ...s.base[0], id: 1, start: 1, dur: 3 }, { ...s.base[0], id: 2, midi: 64, start: 1.97 }, { ...s.base[0], id: 3, midi: 67, start: 2.02 }];
    const t = apply({ ...s, arrangements: { ...s.arrangements, hard: { ...s.arrangements.hard, notes } } }, 2, 4);
    expect(t.arrangements.hard.notes.map((n) => [n.id, +n.start.toFixed(2), n.dur])).toEqual([[1, 1, 3], [2, 3.97, 0.45], [3, 4.02, 0.45]]);
  });

  it('a pedal held over the point comes up there and goes down again with the music', () => {
    const s = small();
    const pedal = [{ start: 0, end: 1 }, { start: 1.5, end: 3 }, { start: 3.5, end: 4 }];
    const t = apply({ ...s, arrangements: { ...s.arrangements, hard: { ...s.arrangements.hard, pedal } } }, 2, 2);
    expect(t.arrangements.hard.pedal).toEqual([{ start: 0, end: 1 }, { start: 1.5, end: 2 }, { start: 3, end: 4 }, { start: 4.5, end: 5 }]);
  });

  it('nothing for no time', () => {
    expect(insertTime(small(), 2, 0, 'hard')).toBeNull();
    expect(insertTime(small(), NaN, 1, 'hard')).toBeNull();
  });

  it('Easy and Medium made from Hard still count as made from it', () => {
    const s = easyMediumFromHard(demoSong());
    const t = apply(s, 8, 4);
    expect(s.arrangements.easy.fromHard).toBe(hardSignature(s.arrangements.hard.notes));
    expect(t.arrangements.easy.fromHard).toBe(hardSignature(t.arrangements.hard.notes));
  });
});

describe('with sheet music', () => {
  /** every bar as its notes: pitch, where in the bar, how long */
  const bars = (s: Song) => {
    const score = buildSheet(s, 'hard');
    const t = score.time;
    return Array.from({ length: score.measureCount }, (_, m) =>
      s.arrangements.hard.notes.flatMap((n) => {
        const p = Math.round(t.toPos(n.start));
        return t.measureOf(p) === m ? [`${n.midi}@${p - t.measureStart(m)}`] : [];
      }).sort().join(' '),
    );
  };
  it('whole bars: the same bars with empty ones between, also on a sheet that was edited', () => {
    for (const lock of [false, true]) {
      const s = demoSong();
      if (lock) s.sheet = { ...ensureSheet(s, 'hard'), keys: [{ pos: 0, fifths: 0, mode: 'major' }, { pos: 10 * 48, fifths: 1, mode: 'major' }], meters: [{ pos: 0, beatsPerBar: 4, beatUnit: 4 }, { pos: 20 * 48, beatsPerBar: 3, beatUnit: 4 }] };
      const t0 = buildSheet(s, 'hard').time;
      const at = t0.posToTime(t0.measureStart(5));
      const n = beatsInBar(s, at);
      expect(n).toBe(4);
      const t = apply(s, at, 2 * n);
      const [a, b] = [bars(s), bars(t)];
      expect(b.slice(0, 5)).toEqual(a.slice(0, 5));
      expect(b.slice(5, 7)).toEqual(['', '']);
      expect(b.slice(7, 7 + 20)).toEqual(a.slice(5, 25));
      if (lock) {
        expect(t.sheet!.keys!.map((k) => k.pos)).toEqual([0, 12 * 48]);
        expect(t.sheet!.meters!.map((k) => k.pos)).toEqual([0, 22 * 48]);
      }
    }
  });
  it('one beat: the music moves over the bar lines; a time signature waits for the next one', () => {
    const s = demoSong();
    s.sheet = { ...ensureSheet(s, 'hard'), meters: [{ pos: 0, beatsPerBar: 4, beatUnit: 4 }, { pos: 20 * 48, beatsPerBar: 3, beatUnit: 4 }], bars: 40 };
    const t0 = gridFromLock(s.sheet.grid, s.tempo.source, s.sheet.meters);
    const t = apply(s, t0.posToTime(t0.measureStart(5)), 1);
    const t1 = gridFromLock(t.sheet!.grid, t.tempo.source, t.sheet!.meters);
    const m = t.sheet!.meters![1].pos;
    expect(t1.measureStart(t1.measureOf(m))).toBe(m);
    expect(m).toBe(21 * 48);
    expect(t.sheet!.bars).toBe(41);
    // the first moved note stands one beat later
    const i = s.arrangements.hard.notes.findIndex((n) => n.start >= t0.posToTime(5 * 48) - 0.01);
    expect(Math.round(t1.toPos(t.arrangements.hard.notes[i].start)) - Math.round(t0.toPos(s.arrangements.hard.notes[i].start))).toBe(12);
  });
  it('markings move with their notes; a hairpin across the point gets longer', () => {
    const s = demoSong();
    s.sheet = ensureSheet(s, 'hard');
    const t0 = gridFromLock(s.sheet.grid, s.tempo.source);
    s.arrangements.hard = { ...s.arrangements.hard, marks: [{ id: 'a', kind: 'dyn', pos: 48, staff: 0, value: 'p' }, { id: 'b', kind: 'wedge', pos: 4 * 48, end: 6 * 48, staff: 0, dir: 'cresc' }, { id: 'c', kind: 'dyn', pos: 5 * 48, staff: 0, value: 'f' }] };
    const t = apply(s, t0.posToTime(5 * 48), 4);
    expect(t.arrangements.hard.marks).toEqual([{ id: 'a', kind: 'dyn', pos: 48, staff: 0, value: 'p' }, { id: 'b', kind: 'wedge', pos: 4 * 48, end: 7 * 48, staff: 0, dir: 'cresc' }, { id: 'c', kind: 'dyn', pos: 6 * 48, staff: 0, value: 'f' }]);
  });
});
