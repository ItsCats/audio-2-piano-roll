import { describe, expect, it } from 'vitest';
import { regularBeats } from '../../src/lib/music/beats';
import type { TempoInfo } from '../../src/lib/music/types';
import { buildGrid } from '../../src/lib/sheet/grid';
import { agreeRepeats, barsOf, repeatGroups } from '../../src/lib/sheet/repeats';
import type { QNote } from '../../src/lib/sheet/types';

const tempo: TempoInfo = { bpm: 120, beats: regularBeats(120, 0, 60), beatsPerBar: 4, downbeatIndex: 0, confidence: 1, source: 'estimated' };
const time = buildGrid(tempo, 60, [{ start: 0 }]);
const BAR = 48;

/** A 4-bar phrase of 8th notes (bar b of the phrase), written from bar `at`. */
function phrase(at: number): QNote[] {
  const out: QNote[] = [];
  for (let b = 0; b < 4; b++)
    for (let i = 0; i < 8; i++) {
      const on = (at + b) * BAR + i * 6;
      out.push({ midi: 60 + ((b * 3 + i * 2) % 12), on, off: on + 6, staff: 1, src: [out.length] });
    }
  return out;
}
const song = (...parts: QNote[][]) => parts.flat().sort((a, b) => a.on - b.on || a.midi - b.midi);
const key = (n: QNote) => `${n.midi}@${n.on}-${n.off}`;
const keys = (ns: QNote[]) => new Set(ns.map(key));

describe('repeated-section agreement', () => {
  it('finds a phrase played three times', () => {
    const notes = song(phrase(0), phrase(4), phrase(8));
    expect(repeatGroups(barsOf(notes, time)).map((g) => g.sort((a, b) => a - b))).toEqual([
      [0, 4, 8],
      [1, 5, 9],
      [2, 6, 10],
      [3, 7, 11],
    ]);
  });

  it('leaves identical repeats alone', () => {
    const notes = song(phrase(0), phrase(4), phrase(8));
    const r = agreeRepeats(notes, time, new Set());
    expect(r.changed).toBe(0);
    expect(r.notes).toBe(notes);
  });

  it('writes the odd repeat like the others: an extra note left out, a note a 16th late moved', () => {
    const a = phrase(0);
    const b = phrase(4);
    const c = phrase(8);
    const extra: QNote = { midi: 50, on: 9 * BAR + 12, off: 9 * BAR + 18, staff: 1, src: [999] };
    const missing = b.findIndex((n) => n.on === 7 * BAR + 24);
    const late = c.find((n) => n.on === 10 * BAR + 30)!;
    late.on += 3;
    late.off += 3;
    const r = agreeRepeats(song(a, b.filter((_, i) => i !== missing), c, [extra]), time, new Set());
    expect(r.changed).toBe(2);
    // a missing note is not added (a written note stands for a note of the song)
    const want = song(phrase(0), phrase(4), phrase(8)).filter((n) => n.on !== 7 * BAR + 24);
    expect(keys(r.notes)).toEqual(keys(want));
    // the moved note still stands for its song note
    expect(r.notes.find((n) => n.on === 10 * BAR + 30)!.src).toEqual(late.src);
  });

  it('leaves a bar edited on the sheet as it is', () => {
    const c = phrase(8);
    c.find((n) => n.on === 9 * BAR)!.pinned = true;
    const extra: QNote = { midi: 50, on: 9 * BAR + 12, off: 9 * BAR + 18, staff: 1, src: [999] };
    const notes = song(phrase(0), phrase(4), c, [extra]);
    expect(agreeRepeats(notes, time, new Set()).changed).toBe(0);
  });

  it('keeps a triplet quarter in one repeat as it is', () => {
    const c = phrase(8);
    const late = c.find((n) => n.on === 10 * BAR + 30)!;
    late.on += 2;
    late.off += 2;
    const notes = song(phrase(0), phrase(4), c);
    expect(agreeRepeats(notes, time, new Set([Math.floor((10 * BAR + 24) / 12)])).changed).toBe(0);
  });

  it('keeps a repeat with another pitch in it (a variation)', () => {
    const c = phrase(8);
    const n = c.find((x) => x.on === 9 * BAR + 12)!;
    n.midi += 2;
    const notes = song(phrase(0), phrase(4), c);
    expect(agreeRepeats(notes, time, new Set()).changed).toBe(0);
  });

  it('keeps repeats that differ in more than one note of a bar', () => {
    const c = phrase(8).filter((x) => x.on !== 9 * BAR + 12 && x.on !== 9 * BAR + 18);
    const notes = song(phrase(0), phrase(4), c);
    expect(agreeRepeats(notes, time, new Set()).changed).toBe(0);
  });

  it('two repeats: a note a 16th off moves to the plainer point', () => {
    const b = phrase(4);
    const n = b.find((x) => x.on === 6 * BAR + 18)!;
    n.on += 3;
    n.off += 3;
    const r = agreeRepeats(song(phrase(0), b), time, new Set());
    expect(keys(r.notes)).toEqual(keys(song(phrase(0), phrase(4))));
  });
});
