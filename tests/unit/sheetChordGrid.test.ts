import { describe, expect, it } from 'vitest';
import { chooseGrid, chordOnsets } from '../../src/lib/sheet/quantize';

const HARD = [1, 2, 4, 3];

describe('grid choice counts a chord once', () => {
  it('merges notes struck a hair apart', () => {
    expect(chordOnsets([0.52, 0.0, 0.49, 0.01, 0.5])).toEqual([0.005, 0.5033333333333333]);
  });

  it("a big chord's timing wobble does not make triplets or 16ths", () => {
    // on the beat and on the "and", each a 5-note chord spread over 0.035 of a beat, a little late
    const chord = (at: number) => [0, 0.01, 0.02, 0.03, 0.035].map((d) => at + 0.03 + d);
    expect(chooseGrid([...chord(0), ...chord(0.5)], HARD)).toBe(2);
    // real triplets still read as triplets
    expect(chooseGrid([0, 1 / 3, 2 / 3, 0.01, 0.34, 0.67], HARD)).toBe(3);
  });
});
