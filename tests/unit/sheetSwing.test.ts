import { describe, expect, it } from 'vitest';
import { detectSwing, unwarpQ, warpQ } from '../../src/lib/sheet/swing';

// one quarter = 1 s, so song time = quarters
const q = (t: number) => t;
const eighths = (off: number, bars = 8, jitter = 0) => {
  const out: number[] = [];
  for (let b = 0; b < bars * 4; b++) out.push(b + jitter * Math.sin(b * 1.7), b + off + jitter * Math.cos(b * 2.3));
  return out;
};

describe('swing', () => {
  it('finds swung eighths (2:1 and 1.6:1), with chords counted once', () => {
    expect(detectSwing(eighths(2 / 3), q)).toBeCloseTo(0.667, 2);
    expect(detectSwing(eighths(0.62, 8, 0.01), q)).toBeCloseTo(0.62, 1);
    const chords = eighths(2 / 3).flatMap((t) => [t, t + 0.005, t + 0.01]);
    expect(detectSwing(chords, q)).toBeCloseTo(0.667, 2);
  });

  it('leaves straight eighths, triplets, 16ths and short pieces alone', () => {
    expect(detectSwing(eighths(0.5, 8, 0.02), q)).toBeUndefined();
    const triplets: number[] = [];
    for (let b = 0; b < 32; b++) triplets.push(b, b + 1 / 3, b + 2 / 3);
    expect(detectSwing(triplets, q)).toBeUndefined();
    const sixteenths: number[] = [];
    for (let b = 0; b < 32; b++) sixteenths.push(b, b + 0.25, b + 0.5, b + 0.75);
    expect(detectSwing(sixteenths, q)).toBeUndefined();
    expect(detectSwing(eighths(2 / 3, 1), q)).toBeUndefined();
  });

  it('writes the played off-beat at the middle of the beat, and back', () => {
    const s = 0.65;
    expect(warpQ(3 + s, s)).toBeCloseTo(3.5, 9);
    expect(warpQ(3, s)).toBe(3);
    for (const x of [0, 0.1, 0.33, 0.65, 0.8, 0.999, 2.4, 7.71]) expect(unwarpQ(warpQ(x, s), s)).toBeCloseTo(x, 9);
  });
});
