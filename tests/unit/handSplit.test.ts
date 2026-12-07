import { describe, expect, it } from 'vitest';
import { splitHands } from '../../src/lib/music/handSplit';
import type { Note } from '../../src/lib/music/types';

let id = 0;
const n = (midi: number, start: number, dur = 0.3): Note => ({ id: `n${id++}`, midi, start, dur, vel: 0.7, hand: 'R' });
const hands = (notes: Note[]) => splitHands(notes).sort((a, b) => a.start - b.start || a.midi - b.midi).map((x) => `${x.midi}${x.hand}`);

describe('splitHands', () => {
  it('bass under a tune: low notes left, high notes right', () => {
    const notes = [n(36, 0, 1), n(72, 0), n(74, 0.5), n(43, 1, 1), n(76, 1), n(77, 1.5)];
    expect(hands(notes)).toEqual(['36L', '72R', '74R', '43L', '76R', '77R']);
  });

  it('keeps a close chord in one hand when the other hand is free', () => {
    const notes = [n(48, 0), n(72, 0.3), n(53, 0.6, 0.6), n(57, 0.6, 0.6), n(60, 0.6, 0.6), n(74, 0.9)];
    // the triad F3–A3–C4 is the left hand's, not split at middle C
    expect(hands(notes)).toEqual(['48L', '72R', '53L', '57L', '60L', '74R']);
  });

  it('follows a left-hand arpeggio up past middle C under a held right-hand chord', () => {
    const notes = [n(49, 0), n(65, 0, 1.8), n(68, 0, 1.8), n(73, 0, 1.8), n(56, 0.3), n(61, 0.6), n(63, 0.9)];
    expect(hands(notes)).toEqual(['49L', '65R', '68R', '73R', '56L', '61L', '63L']);
  });

  it('splits a wide chord so that neither hand stretches past a ninth', () => {
    const out = splitHands([n(36, 0), n(43, 0), n(48, 0), n(64, 0), n(67, 0), n(72, 0)]);
    for (const h of ['L', 'R'] as const) {
      const ms = out.filter((x) => x.hand === h).map((x) => x.midi);
      if (ms.length) expect(Math.max(...ms) - Math.min(...ms)).toBeLessThanOrEqual(14);
    }
  });

  it('returns an empty list unchanged', () => {
    expect(splitHands([])).toEqual([]);
  });
});
