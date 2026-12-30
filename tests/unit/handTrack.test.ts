import { describe, expect, it } from 'vitest';
import { pianoHands, trackHands } from '../../src/lib/music/handTrack';
import { assignHands } from '../../src/lib/music/hands';
import type { Note } from '../../src/lib/music/types';

let id = 0;
const n = (midi: number, start: number, dur: number): Note => ({ id: id++, midi, start, dur, vel: 0.6, hand: 'R' });

/** a slow waltz-like left hand (bass, chord, chord) under a long tune: the shape of a nocturne */
function nocturne(ring: boolean): { notes: Note[]; left: Set<number> } {
  const left: Note[] = [];
  const right: Note[] = [];
  const bars: [number, number[], number][] = [
    [39, [55, 58, 63], 79],
    [38, [55, 58, 63], 75],
    [36, [55, 58, 64], 79],
    [41, [53, 56, 60], 80],
    [46, [53, 58, 62], 77],
    [39, [55, 58, 63], 75],
  ];
  bars.forEach(([bass, chord, tune], i) => {
    const t = i * 1.5;
    const end = t + 1.45;
    left.push(n(bass, t, ring ? end - t : 0.45));
    for (const at of [0.5, 1]) for (const c of chord) left.push(n(c, t + at, ring ? (at === 0.5 ? 0.49 : end - t - at) : 0.45));
    right.push(n(tune, t, 1.4));
  });
  return { notes: [...left, ...right].sort((a, b) => a.start - b.start || a.midi - b.midi), left: new Set(left.map((x) => x.id)) };
}
const share = (notes: Note[], left: Set<number>) => notes.filter((x) => (x.hand === 'L') === left.has(x.id)).length / notes.length;

describe('handTrack: which hand plays what in a piano recording', () => {
  it('a left hand that jumps between bass and chords keeps its chords', () => {
    const { notes, left } = nocturne(false);
    expect(share(trackHands(notes), left)).toBeGreaterThan(0.95);
    expect(share(trackHands(notes), left)).toBeGreaterThan(share(assignHands(notes, 9), left));
  });

  it('also with the pedal down, when every note rings on', () => {
    const { notes, left } = nocturne(true);
    // (the top note of some chords still goes to the right hand)
    expect(share(pianoHands(notes), left)).toBeGreaterThan(0.8);
    expect(share(assignHands(notes, 9), left)).toBeLessThan(0.7);
  });

  it('keeps the notes, their order and lengths; empty stays empty', () => {
    const { notes } = nocturne(true);
    expect(pianoHands(notes).map(({ hand: _h, ...x }) => x)).toEqual(notes.map(({ hand: _h, ...x }) => x));
    expect(pianoHands([])).toEqual([]);
  });

  it('never gives one hand a chord it can’t reach when the other is free', () => {
    const chord = [36, 43, 48, 64, 67, 72].map((m) => n(m, 0, 1));
    expect(trackHands(chord).map((x) => x.hand).join('')).toBe('LLLRRR');
  });
});
