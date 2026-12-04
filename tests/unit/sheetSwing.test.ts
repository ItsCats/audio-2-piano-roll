import { describe, expect, it } from 'vitest';
import { detectSwing, detectSwingAnyPhase, unwarpQ, warpQ } from '../../src/lib/sheet/swing';
import { sheetTempo } from '../../src/lib/sheet/grid';
import type { Note, TempoInfo } from '../../src/lib/music/types';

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

  it('finds swing when the beat tracker followed the off-beats, and says where the real beats are', () => {
    // real beats at 0, 1, 2...; swung off-beats at +0.66; tracked beats on the off-beats (song time - 0.66)
    const tracked = (t: number) => t - 0.66;
    const r = detectSwingAnyPhase(eighths(0.66), tracked);
    expect(r).toBeDefined();
    expect(r!.shift).toBeCloseTo(0.34, 2);
    expect(r!.swing).toBeCloseTo(0.66, 2);
    // on the beat: no shift
    expect(detectSwingAnyPhase(eighths(0.66), q)).toEqual({ swing: 0.66, shift: 0 });
    // triplets or loose straight playing seen from any phase: no swing
    const triplets: number[] = [];
    for (let b = 0; b < 32; b++) triplets.push(b, b + 1 / 3, b + 2 / 3);
    expect(detectSwingAnyPhase(triplets, tracked)).toBeUndefined();
    const loose: number[] = [];
    for (let b = 0; b < 32; b++) for (let k = 0; k < 2; k++) loose.push(b + k * 0.5 + 0.09 * Math.sin(b * 3.1 + k * 1.3));
    expect(detectSwingAnyPhase(loose, (t) => t - 0.62)).toBeUndefined();
  });

  it('moves the sheet beats onto the real beats when the tracker followed the swung off-beats', () => {
    const notes: Note[] = eighths(0.66, 16).map((t, i) => ({ id: i + 1, midi: 60 + (i % 5), start: t * 0.6 + 1, dur: 0.2, vel: 0.7, hand: 'R' }));
    // beats every 0.6 s on the off-beats (real beats at 1, 1.6, 2.2...)
    const beats = Array.from({ length: 66 }, (_, i) => 1 + 0.6 * (i - 1) + 0.66 * 0.6);
    const tracked: TempoInfo = { bpm: 100, confidence: 0.8, beatsPerBar: 4, downbeatIndex: 0, beats, source: 'estimated' };
    const st = sheetTempo(tracked, notes, 45);
    expect(st.swing).toBeCloseTo(0.66, 2);
    expect(st.beats[1]).toBeCloseTo(1.6, 2);
    expect(st.beats[2] - st.beats[1]).toBeCloseTo(0.6, 3);
  });
});
