import { describe, expect, it } from 'vitest';
import type { Note, TempoInfo } from '../../src/lib/music/types';
import { sheetTempo } from '../../src/lib/sheet/grid';
import { quantize, type RawNote } from '../../src/lib/sheet/quantize';
import { detectSwing, swingWithLocalShifts } from '../../src/lib/sheet/swing';
import { DIV, LEVEL_RULES } from '../../src/lib/sheet/types';

// one quarter = 1 s, so song time = quarters
const q = (t: number) => t;
const eighths = (off: number, beats = 32, jitter = 0) => {
  const out: number[] = [];
  for (let b = 0; b < beats; b++) out.push(b + jitter * Math.sin(b * 1.7), b + off + jitter * Math.cos(b * 2.3));
  return out;
};

describe('swing range', () => {
  it('finds 2.5:1 swing, played a little unevenly', () => {
    expect(detectSwing(eighths(0.714, 32, 0.015), q)).toBeCloseTo(0.714, 1);
  });

  it('leaves a 3:1 long-short as dotted 8th + 16th, and written dotted rhythms alone', () => {
    expect(detectSwing(eighths(0.75), q)).toBeUndefined();
    expect(detectSwing(eighths(0.75, 32, 0.02), q)).toBeUndefined();
  });

  it('needs the beats under the off-beats (off-beats alone are a tracker off the beat)', () => {
    const offOnly: number[] = [];
    for (let b = 0; b < 32; b++) offOnly.push(...(b % 4 === 0 ? [b] : []), b + 0.66);
    expect(detectSwing(offOnly, q)).toBeUndefined();
  });
});

describe('swing with a wandering beat tracker', () => {
  it('moves the stretches where the tracker sat on the swung off-beats', () => {
    const starts = eighths(0.66, 48);
    // tracked beats: on the beat for 16 beats, on the off-beats (0.34 early) for 16, on the beat again
    const beats = Array.from({ length: 48 }, (_, i) => (i >= 16 && i < 32 ? i - 0.34 : i));
    const r = swingWithLocalShifts(starts, beats, (t) => {
      let i = 0;
      while (i + 1 < beats.length && beats[i + 1] <= t) i++;
      return i + (t - beats[i]) / ((beats[i + 1] ?? beats[i] + 1) - beats[i]);
    });
    expect(r).toBeDefined();
    expect(r!.swing).toBeCloseTo(0.66, 1);
    for (let i = 18; i < 30; i++) expect(Math.abs(r!.beats[i] - i)).toBeLessThan(0.03);
    expect(r!.beats[5]).toBe(5);
  });

  it('doubles a tracked tempo at half the speed of swung 8ths', () => {
    const notes: Note[] = eighths(0.66, 64).map((t, i) => ({ id: i + 1, midi: 60 + (i % 5), start: t * 0.4 + 1, dur: 0.15, vel: 0.7, hand: 'R' }) as Note);
    // the tracker counted every second beat (0.8 s apart, 75 BPM; the music is at 150)
    const beats = Array.from({ length: 34 }, (_, i) => 1 + 0.8 * i);
    const tracked: TempoInfo = { bpm: 75, confidence: 0.6, beatsPerBar: 4, downbeatIndex: 1, beats, source: 'estimated' };
    const st = sheetTempo(tracked, notes, 30);
    expect(st.swing).toBeCloseTo(0.66, 1);
    expect(st.beats.length).toBe(2 * beats.length - 1);
    expect(st.beats[1]).toBeCloseTo(1.4, 6);
    expect(st.downbeatIndex).toBe(2);
    expect(st.bpm).toBe(150);
  });

  it('keeps a straight song at half speed as it is', () => {
    const notes: Note[] = eighths(0.5, 64, 0.01).map((t, i) => ({ id: i + 1, midi: 60 + (i % 5), start: t * 0.4 + 1, dur: 0.15, vel: 0.7, hand: 'R' }) as Note);
    const beats = Array.from({ length: 34 }, (_, i) => 1 + 0.8 * i);
    const tracked: TempoInfo = { bpm: 75, confidence: 0.6, beatsPerBar: 4, downbeatIndex: 0, beats, source: 'estimated' };
    const st = sheetTempo(tracked, notes, 30);
    expect(st.swing).toBeUndefined();
    expect(st.beats).toBe(beats);
  });
});

describe('triplet feel', () => {
  const raw = (qs: number[]): RawNote[] => qs.map((x, i) => ({ midi: 60 + (i % 3), on: x * DIV, off: x * DIV + 3, staff: 1 }));

  it('writes long-short pairs as triplets in a song full of triplets', () => {
    const qs: number[] = [];
    // 12 quarters of clear triplets, then 8 long-short pairs played a little early on the 2/3
    for (let k = 0; k < 12; k++) qs.push(k, k + 1 / 3, k + 2 / 3);
    for (let k = 12; k < 20; k++) qs.push(k, k + 0.62);
    const r = quantize(raw(qs), LEVEL_RULES.hard);
    for (let k = 12; k < 20; k++) expect(r.tripletQuarters.has(k)).toBe(true);
    expect(r.notes.filter((n) => n.on % DIV !== 0 && n.on >= 12 * DIV).every((n) => n.on % DIV === 8)).toBe(true);
  });

  it('leaves the same pairs alone in a song with few triplets', () => {
    const qs: number[] = [];
    for (let k = 0; k < 3; k++) qs.push(k, k + 1 / 3, k + 2 / 3);
    for (let k = 3; k < 20; k++) qs.push(k, k + 0.5);
    for (let k = 20; k < 28; k++) qs.push(k, k + 0.62);
    const r = quantize(raw(qs), LEVEL_RULES.hard);
    for (let k = 20; k < 28; k++) expect(r.tripletQuarters.has(k)).toBe(false);
  });
});
