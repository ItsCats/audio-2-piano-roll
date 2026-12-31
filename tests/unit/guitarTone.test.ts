/** The guitar sound's tone match (tone.ts): band levels, the equalizer between two of them, the part of the tab it listens to. */
import { describe, expect, it } from 'vitest';
import { TONE_BANDS } from '../../src/lib/guitar/synth';
import { bandLevels, busiest, toneBetween, toneOf } from '../../src/lib/guitar/tone';

/** two seconds of a tone in every band at the given levels (dB) */
const chord = (levels: readonly number[], rate: number) =>
  Float32Array.from({ length: 2 * rate }, (_, i) => TONE_BANDS.reduce((s, f, b) => s + 0.05 * 10 ** (levels[b] / 20) * Math.sin((2 * Math.PI * f * i) / rate), 0));
const flat = TONE_BANDS.map(() => 0);

describe('the tone match', () => {
  it('hears each band at its level, whatever the sample rate and the loudness', () => {
    const want = [-6, 0, -3, 0, -12, -9, -20];
    for (const rate of [22050, 44100]) {
      const got = bandLevels(chord(want, rate), rate);
      const quiet = bandLevels(chord(want, rate).map((v) => v / 50), rate);
      got.forEach((g, i) => expect(Math.abs(g - got[1] - want[i])).toBeLessThan(0.3));
      quiet.forEach((g, i) => expect(Math.abs(g - got[i])).toBeLessThan(0.1));
    }
  });

  it('turns the bands towards the recording, within limits, and keeps the loudness', () => {
    expect(toneBetween(flat, flat)).toEqual([...flat, 0]);
    const darker = toneBetween([0, 0, 0, 0, 0, -10, -10], flat);
    expect(darker.slice(0, 5)).toEqual([0, 0, 0, 0, 0]);
    expect(darker[5]).toBeCloseTo(-8, 5);
    expect(darker[7]).toBeGreaterThan(0); // less treble: a little louder overall
    const wild = toneBetween([60, 0, 0, 0, 0, -60, 60], flat);
    expect(wild[0]).toBe(3);
    expect(wild[5]).toBe(-12);
    expect(wild[6]).toBe(4);
    // a louder recording changes nothing
    expect(toneBetween([20, 20, 20, 20, 20, 20, 20], flat)).toEqual([...flat, 0]);
  });

  it('uses only settings that make sense', () => {
    const tone = [1, 2, 3, 4, 5, 6, 7, 1];
    expect(toneOf({ a: { crunch: tone } }, 'a', 'crunch')).toEqual(tone);
    expect(toneOf({ a: { crunch: tone } }, 'a', 'clean')).toBeNull();
    expect(toneOf({ a: { crunch: tone } }, 'b', 'crunch')).toBeNull();
    expect(toneOf(undefined, 'a', 'clean')).toBeNull();
    for (const bad of [[1, 2], [...tone.slice(0, 7), 90], [...tone.slice(0, 7), Number.NaN], 'x']) expect(toneOf({ a: { clean: bad as number[] } }, 'a', 'clean')).toBeNull();
  });

  it('listens where the tab has the most playing', () => {
    const notes = [...[0, 5, 10].map((start) => ({ start, dur: 0.5 })), ...Array.from({ length: 40 }, (_, i) => ({ start: 60 + i * 0.3, dur: 0.3 }))];
    expect(busiest(notes)).toBeCloseTo(59.95, 5);
    expect(busiest([])).toBe(0);
  });
});
