import { describe, expect, it } from 'vitest';
import { openingKey } from '../../src/lib/music/theory';
import type { Note, Song, TempoInfo } from '../../src/lib/music/types';
import { buildSheet, toMusicXml } from '../../src/lib/sheet';
import { deleteOp, lengthOp, moveOp, pitchOp, shiftOp, spanOf, type SheetCtx } from '../../src/lib/sheet/edit';
import { ensureSheet } from '../../src/lib/sheet/lock';
import { keySections } from '../../src/lib/sheet/keyPlan';
import { buildScore } from '../../src/lib/sheet/score';
import { tempoSections } from '../../src/lib/sheet/tempoSections';
import { articulationOp } from '../../src/lib/sheet/marks';

const q = 0.6;
const tempo = (beats = 64): TempoInfo => ({ bpm: 100, beats: Array.from({ length: beats }, (_, i) => i * q), beatsPerBar: 4, beatUnit: 4, downbeatIndex: 0, confidence: 1, source: 'midi' });
const lockGrid = (s: Song, d: 'hard'): Song => ({ ...s, sheet: ensureSheet(s, d) });
let id = 1;
const note = (midi: number, start: number, dur: number, hand: 'L' | 'R' = 'R'): Note => ({ id: id++, midi, start, dur, vel: 0.7, hand });
function song(notes: Note[], t = tempo()): Song {
  const arr = (ns: Note[]) => ({ notes: ns, pedal: [], edited: false, generatedAt: 0 });
  return { id: 's', title: 't', createdAt: 0, updatedAt: 0, duration: 64 * q, source: { kind: 'midi' }, tempo: t, key: openingKey(notes), base: notes, basePedal: [], arrangements: { easy: arr([]), medium: arr([]), hard: arr(notes) } } as unknown as Song;
}
const fifths = (s: Song) => buildSheet(s, 'hard').keys.map((k) => [k.measure, k.fifths, k.mode]);

describe('key signatures', () => {
  // arpeggios on I IV V I of a key, one chord a bar
  const bars = (tonic: number, mode: 'major' | 'minor', from: number, n: number) =>
    Array.from({ length: n }, (_, b) => {
      const third = mode === 'major' ? 4 : 3;
      const root = tonic + [0, 5, 7, 0][b % 4];
      const chord = b % 4 === 2 ? [0, 4, 7, 10] : [0, third, 7, 12];
      const at = (from + b) * 4;
      return [...Array.from({ length: 8 }, (_, i) => note(60 + root + chord[i % 4], (at + i / 2) * q, q / 2)), ...chord.slice(0, 3).flatMap((c) => [0, 2].map((t) => note(48 + root + c, (at + t) * q, 2 * q, 'L')))];
    }).flat();

  it('opens in the opening’s key, not in that of a longer middle part', () => {
    // D♭ major, a longer part in C♯ minor, D♭ major again (Chopin’s Raindrop prelude)
    const s = song([...bars(1, 'major', 0, 12), ...bars(1, 'minor', 12, 20), ...bars(1, 'major', 32, 12)], tempo(200));
    expect(fifths(s)).toEqual([
      [0, -5, 'major'],
      [12, 4, 'minor'],
      [32, -5, 'major'],
    ]);
    expect(s.key?.name).toBe('D♭ major');
  });

  it('prints no change for a short visit to another key', () => {
    expect(fifths(song([...bars(0, 'major', 0, 12), ...bars(7, 'major', 12, 6), ...bars(0, 'major', 18, 12)], tempo(200)))).toEqual([[0, 0, 'major']]);
  });

  it('is the same at every level, and as set by hand where it was', () => {
    const notes = bars(2, 'major', 0, 12);
    const s = song(notes, tempo(200));
    s.arrangements.easy = { ...s.arrangements.easy, notes: notes.filter((n) => n.midi === 69) };
    expect(buildSheet(s, 'easy').fifths).toBe(2);
    expect(buildSheet({ ...s, key: { tonic: 5, mode: 'major', name: 'F major', confidence: 1, fifths: -1 } }, 'hard').fifths).toBe(-1);
  });

  it('says nothing about silence', () => {
    expect(keySections([])).toEqual([]);
    expect(keySections([new Array(12).fill(0)])).toEqual([]);
  });
});

describe('tempo marks of a played song', () => {
  const wobble = (i: number) => 1 + 0.12 * Math.sin(i * 1.7) + 0.06 * Math.cos(i * 0.6);

  it('has none for a player who slows down and hurries from bar to bar', () => {
    expect(tempoSections(Array.from({ length: 60 }, (_, i) => 100 * wobble(i)))).toEqual([]);
  });

  it('marks a part at another speed, and the way back', () => {
    const at = tempoSections(Array.from({ length: 60 }, (_, i) => (i >= 20 && i < 40 ? 62 : 100) * wobble(i)));
    expect(at.map((s) => s.bar)).toHaveLength(2);
    expect(Math.abs(at[0].bar - 20)).toBeLessThanOrEqual(1);
    expect(Math.abs(at[1].bar - 40)).toBeLessThanOrEqual(1);
    expect(at[0].speed).toBeGreaterThan(55);
    expect(at[0].speed).toBeLessThan(70);
  });

  it('is not fooled by one long pause or a bar without a speed', () => {
    const v = Array.from({ length: 40 }, (_, i) => 100 * wobble(i));
    v[17] = 25;
    v[30] = NaN;
    expect(tempoSections(v)).toEqual([]);
  });
});

describe('trills', () => {
  // beat 1: a quarter; beats 2 and 3: C–D swapping, 12 notes, then B–C; beat 4: a quarter
  const trill = (up = 2) => Array.from({ length: 12 }, (_, i) => note(72 + (i % 2) * up, q + i * 0.085, 0.08));
  const withTrill = (up?: number) => song([note(67, 0, q * 0.9), ...trill(up), note(71, q + 1.02, 0.08), note(72, q + 1.1, 0.08), note(76, 3 * q, q * 0.9), note(48, 0, 4 * q, 'L'), ...Array.from({ length: 12 }, (_, i) => note(60 + [0, 4, 7][i % 3], (4 + i) * q, q * 0.9))]);
  const ctxOf = (s: Song): SheetCtx => ({ song: s, level: 'hard', score: buildSheet(s, 'hard') });
  const edited = (s: Song, notes: Note[]): Song => ({ ...s, arrangements: { ...s.arrangements, hard: { ...s.arrangements.hard, notes } } });
  const ids = (s: Song) => new Set([...buildSheet(s, 'hard').trills!.values()][0].ids);
  const inTrill = (s: Song, set: Set<number>) => s.arrangements.hard.notes.filter((n) => set.has(n.id)).sort((a, b) => a.start - b.start);

  it('is one note with tr, its notes all behind it', () => {
    const s = withTrill();
    const score = buildSheet(s, 'hard');
    expect(score.trills?.size).toBe(1);
    expect(ids(s).size).toBe(14); // with the little turn at the end
    const xml = toMusicXml(score, { title: 't' });
    expect(xml.match(/<trill-mark/g)).toHaveLength(1);
    expect(xml).not.toContain('accidental-mark');
    expect(score.notes.filter((n) => n.on === 12)).toMatchObject([{ midi: 72, on: 12, off: 36 }]);
    // every note is still in the song
    expect(s.arrangements.hard.notes.filter((n) => n.midi === 74)).toHaveLength(6);
  });

  it('shows the accidental of an upper note outside the key', () => {
    expect(toMusicXml(buildSheet(withTrill(1), 'hard'), { title: 't' })).toContain('<accidental-mark placement="above">flat</accidental-mark>');
  });

  it('leaves plain 16ths, chords played in turn and sheet music files alone', () => {
    const slow = song(Array.from({ length: 24 }, (_, i) => note(72 + (i % 2) * 2, i * (q / 4), q / 4)));
    expect(buildSheet(slow, 'hard').trills).toBeUndefined();
    const chords = song(Array.from({ length: 24 }, (_, i) => (i % 2 ? [note(74, i * 0.08, 0.07), note(65, i * 0.08 + 0.04, 0.07)] : [note(72, i * 0.08, 0.07), note(67, i * 0.08 + 0.04, 0.07)])).flat());
    expect(buildSheet(chords, 'hard').trills).toBeUndefined();
    const file = { ...withTrill(), transcription: { method: 'score-file' } } as unknown as Song;
    expect(buildSheet(file, 'hard').trills).toBeUndefined();
  });

  it('moves, and changes pitch, as a whole and keeps its speed', () => {
    const s = lockGrid(withTrill(), 'hard');
    const set = ids(s);
    const before = inTrill(s, set);
    const moved = edited(s, moveOp(ctxOf(s), set, 1)!.notes);
    const after = inTrill(moved, set);
    expect(after).toHaveLength(before.length);
    after.forEach((n, i) => expect(n.start - before[i].start).toBeCloseTo(after[0].start - before[0].start, 5));
    expect(after[0].start - before[0].start).toBeCloseTo(q / 4, 1);
    expect([...buildSheet(moved, 'hard').trills!.values()][0].ids).toEqual(after.map((n) => n.id));
    const up = edited(s, pitchOp(ctxOf(s), set, 'octave', 1)!.notes);
    expect(inTrill(up, set).map((n) => n.midi)).toEqual(before.map((n) => n.midi + 12));
    expect([...buildSheet(up, 'hard').trills!.values()][0].midi).toBe(84);
    const step = edited(s, shiftOp(ctxOf(s), set, { steps: 1, delta: 12 })!.notes);
    expect([...buildSheet(step, 'hard').trills!.values()][0]).toMatchObject({ midi: 74, up: 2 });
    expect(spanOf(ctxOf(step), inTrill(step, set)[0]).on).toBeCloseTo(24, 5);
  });

  it('gets longer and shorter at the same speed, and goes as a whole', () => {
    const s = lockGrid(withTrill(), 'hard');
    const set = ids(s);
    const long = edited(s, lengthOp(ctxOf(s), set, { len: 48 })!.notes);
    const t = [...buildSheet(long, 'hard').trills!.values()][0];
    expect(t.ids.length).toBeGreaterThan(22);
    expect(t.ids.length).toBeLessThan(32);
    const short = edited(s, lengthOp(ctxOf(s), set, { len: 12 })!.notes);
    const u = [...buildSheet(short, 'hard').trills!.values()][0];
    expect(u.ids.length).toBeGreaterThanOrEqual(5);
    expect(u.ids.length).toBeLessThan(9);
    expect(buildSheet(short, 'hard').notes.find((n) => n.src!.includes(u.ids[0]))).toMatchObject({ on: 12, off: 24 });
    const gone = deleteOp(ctxOf(s), set)!.notes;
    expect(gone.filter((n) => n.start > q * 0.9 && n.start < 2.9 * q)).toEqual([]);
  });

  it('takes an accent without falling apart', () => {
    const s = lockGrid(withTrill(), 'hard');
    const set = ids(s);
    const loud = edited(s, articulationOp(ctxOf(s), set, 'accent')!.notes);
    expect([...buildSheet(loud, 'hard').trills!.values()][0].ids).toHaveLength(set.size);
  });
});

describe('notes faster than 16ths', () => {
  const sheet = (notes: Note[]) => buildScore({ notes, tempo: { ...tempo(), source: 'manual' }, key: { tonic: 0, mode: 'major' }, duration: 30, level: 'hard' });
  const ons = (notes: Note[], to = 12) => sheet(notes).notes.filter((n) => n.on < to).map((n) => n.on);

  it('are 32nds in a run, each with its own place, and every bar adds up', () => {
    const run = Array.from({ length: 8 }, (_, i) => note(72 + [0, 2, 4, 5, 7, 9, 11, 12][i], i * (q / 8) + (i % 3) * 0.006, q / 8));
    const s = sheet([...run, note(84, q, 3 * q), note(48, 0, 4 * q, 'L')]);
    expect(s.notes.filter((n) => n.staff === 1 && n.on < 12).map((n) => n.on)).toEqual([0, 1.5, 3, 4.5, 6, 7.5, 9, 10.5]);
    const xml = toMusicXml(s, { title: 't' });
    expect(xml.match(/<type>32nd<\/type>/g)).toHaveLength(8);
    expect(xml).toContain('<beam number="3">');
    expect(xml).toContain('<divisions>24</divisions>');
    const first = xml.slice(0, xml.indexOf('<backup>'));
    expect([...first.matchAll(/<duration>([\d.]+)<\/duration>/g)].reduce((a, m) => a + Number(m[1]), 0)).toBe(96);
    for (const m of xml.matchAll(/<duration>([\d.]+)<\/duration>/g)) expect(Number.isInteger(Number(m[1]))).toBe(true);
  });

  it('six in a quarter are triplet 16ths', () => {
    const run = Array.from({ length: 6 }, (_, i) => note(72 + i, i * (q / 6), q / 6));
    expect(ons([...run, note(84, q, 3 * q)])).toEqual([0, 2, 4, 6, 8, 10]);
  });

  it('four uneven ones are four 16ths', () => {
    const run = [0, 0.19, 0.4, 0.61].map((x, i) => note(72 + i, x * q, 0.18 * q));
    expect(ons([...run, note(84, q, 3 * q)])).toEqual([0, 3, 6, 9]);
  });

  it('a rolled chord stays a chord', () => {
    const roll = [0, 0.07, 0.14].map((x, i) => note(60 + i * 4, x * q, 2 * q));
    expect(new Set(ons([...roll, note(84, 2 * q, 2 * q)]))).toEqual(new Set([0]));
  });

  it('keep the old look in a sheet edited before', () => {
    const run = Array.from({ length: 8 }, (_, i) => note(72 + i, i * (q / 8), q / 8));
    const s = song([...run, ...Array.from({ length: 12 }, (_, i) => note(60, (1 + i) * q, q))]);
    const locked = lockGrid(s, 'hard');
    expect(locked.sheet!.grid!.rhythm).toBe(2);
    const old = { ...locked, sheet: { ...locked.sheet!, grid: { ...locked.sheet!.grid!, rhythm: 1 } } };
    expect(buildSheet(old, 'hard').notes.every((n) => Number.isInteger(n.on))).toBe(true);
    expect(buildSheet(locked, 'hard').notes.some((n) => !Number.isInteger(n.on))).toBe(true);
  });
});
