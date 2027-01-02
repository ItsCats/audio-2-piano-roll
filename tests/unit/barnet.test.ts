import { describe, expect, it } from 'vitest';
import { barViterbi, BARNET_FPS, beatViterbi, decodeBars } from '../../src/lib/sheet/barnet/decode';
import { barnetFrames } from '../../src/lib/sheet/barnet/features';
import { tempoFromBars } from '../../src/lib/sheet/barnet/index';
import { playedStrengths, PLAYED, startOfMusic } from '../../src/lib/sheet/barnet/played';
import { tempoFrom } from '../../src/lib/sheet/beatthis/bars';
import type { BarResult } from '../../src/lib/sheet/barnet/decode';

/** Activations with peaks at the given times (s). */
function peaks(T: number, times: number[], h = 0.9): Float32Array {
  const a = new Float32Array(T).fill(0.01);
  for (const t of times) {
    const f = Math.round(t * BARNET_FPS);
    if (f >= 0 && f < T) a[f] = h;
  }
  return a;
}

describe('barline model features', () => {
  it('marks onsets with velocity and holds notes on through the pedal', () => {
    const { data, frames } = barnetFrames([{ midi: 60, start: 1, dur: 0.5, vel: 0.5 }], [{ start: 1.2, end: 3 }]);
    expect(frames).toBe(Math.ceil(1.5 * BARNET_FPS + 0.5 * BARNET_FPS));
    const p = 60 - 21;
    expect(data[p * frames + 50]).toBeCloseTo(0.5);
    // held from 1 s to the pedal's end (3 s), clipped to the frames there are
    expect(data[(88 + p) * frames + 50]).toBe(1);
    expect(data[(88 + p) * frames + 99]).toBe(1);
    expect(data[(88 + p) * frames + 49]).toBe(0);
  });
});

describe('barline decoder', () => {
  it('follows steady beats', () => {
    const times = Array.from({ length: 20 }, (_, i) => 1 + i * 0.6);
    const b = beatViterbi(peaks(Math.ceil(14 * BARNET_FPS), times));
    expect(b.length).toBeGreaterThanOrEqual(19);
    for (const t of times.slice(1, -1)) expect(Math.min(...b.map((x) => Math.abs(x - t)))).toBeLessThan(0.03);
  });

  it('finds bars of 3 from the downbeat activation', () => {
    const d = Array.from({ length: 24 }, (_, i) => (i % 3 === 1 ? 0.9 : 0.05));
    const { downs, meter } = barViterbi(d, [3, 4]);
    expect(downs.slice(0, 3)).toEqual([1, 4, 7]);
    expect(meter[10]).toBe(3);
  });

  it('decodes 3/4 with a one-beat pickup', () => {
    const times = Array.from({ length: 25 }, (_, i) => 1 + i * 0.5);
    const T = Math.ceil(15 * BARNET_FPS);
    const downs = times.filter((_, i) => i % 3 === 1);
    const r = decodeBars([peaks(T, times), peaks(T, downs), new Float32Array(T)], 1)!;
    expect(r.beatsPerBar).toBe(3);
    expect(r.compound).toBe(false);
    expect(r.pickup).toBe(true);
    expect(r.beats[r.downs[r.first]]).toBeCloseTo(1.5, 1);
  });
});

describe('a played-in MIDI file with a free tempo', () => {
  // 3/4, slowing to half the speed and back, twice; strengths like the model's on real performances
  const times = [1];
  for (let i = 0; i < 95; i++) times.push(times[i] + 0.45 * (1 + 0.5 * (1 - Math.cos((i / 48) * 2 * Math.PI))));
  const T = Math.ceil((times[95] + 1) * BARNET_FPS);
  const notes = times.map((start, i) => ({ start, midi: i % 3 ? 64 : 48 }));
  const downs = times.filter((_, i) => i % 3 === 0);

  it('follows the player', () => {
    const strong = peaks(T, downs, 0.9);
    const bar = peaks(T, times, 0.3).map((v, f) => Math.max(v, strong[f]));
    const t = tempoFrom(...playedStrengths(peaks(T, times, 0.9), bar), notes, PLAYED)!;
    expect(t.beatsPerBar).toBe(3);
    const found = t.beats.filter((_, i) => i % 3 === t.downbeatIndex % 3);
    for (const d of downs) expect(Math.min(...found.map((x) => Math.abs(x - d)))).toBeLessThan(0.05);
  });

  it('makes strengths clearer without changing their order', () => {
    const x = new Float32Array([0, 0.01, 0.2, 0.3, 0.7, 1]);
    for (const y of playedStrengths(x, x)) {
      for (let i = 1; i < y.length; i++) expect(y[i]).toBeGreaterThan(y[i - 1]);
      expect(y[0]).toBeGreaterThanOrEqual(0);
      expect(y[5]).toBeLessThanOrEqual(1);
    }
  });
});

describe('where a played-in file starts', () => {
  const beats = Array.from({ length: 32 }, (_, i) => 1 + i * 0.5);
  const T = 20 * BARNET_FPS;
  const at = (downbeatIndex: number, more = {}) => ({ bpm: 120, beats, beatsPerBar: 4, beatUnit: 4 as const, downbeatIndex, confidence: 0.9, source: 'estimated' as const, ...more });
  const bars = (t: { beats: number[]; beatsPerBar: number; downbeatIndex: number }) => t.beats.filter((_, i) => i >= t.downbeatIndex && (i - t.downbeatIndex) % t.beatsPerBar === 0);

  it('keeps a pickup the model hears', () => {
    const t = startOfMusic(at(1), peaks(T, [1.5, 3.5, 5.5]), 1);
    expect(t.downbeatIndex).toBe(1);
    expect(t.beats).toEqual(beats);
  });

  it('opens with a rest when the first note sounds like a bar’s', () => {
    // three beats before the bar line at 2.5 s: a full bar from 0.5 s, its first beat a rest
    const t = startOfMusic(at(3), peaks(T, [1, 2.5, 4.5]), 1);
    expect(bars(t).slice(0, 3)).toEqual([0.5, 2.5, 4.5]);
  });

  it('puts a note just before the bar line on it', () => {
    const t = startOfMusic(at(0, { beats: beats.map((b) => b + 0.2) }), peaks(T, [1.2, 3.2]), 1);
    expect(t.beats[t.downbeatIndex]).toBe(1);
    expect(bars(t)[1]).toBeCloseTo(3.2);
  });

  it('never moves a later bar line', () => {
    for (const d of [0, 1, 2, 3, 5]) {
      const t = startOfMusic(at(d), peaks(T, [1, 3]), 1);
      const want = beats.filter((_, i) => i > 4 && (i - d) % 4 === 0);
      expect(bars(t).filter((b) => b > 3.01)).toEqual(want.filter((b) => b > 3.01));
    }
  });

  it('counts eighths of 6/8 in dotted quarters', () => {
    const t = startOfMusic(at(3, { beatsPerBar: 6, beatUnit: 8 }), peaks(T, [2.5, 5.5]), 1);
    expect(t.downbeatIndex).toBe(3);
  });
});

describe('tempoFromBars', () => {
  const beats = Array.from({ length: 16 }, (_, i) => 2 + i * 0.5);
  const base: BarResult = { beats, downs: [0, 4, 8, 12], beatsPerBar: 4, compound: false, first: 0, pickup: false };

  it('starts the sheet at the first bar line', () => {
    const t = tempoFromBars(base, 2)!;
    expect(t.beatsPerBar).toBe(4);
    expect(t.beatUnit).toBe(4);
    expect(t.bpm).toBe(120);
    expect(t.beats[t.downbeatIndex]).toBe(2);
    expect(t.source).toBe('manual');
  });

  it('moves the bar line onto a slightly early first note', () => {
    const t = tempoFromBars(base, 1.85)!;
    expect(t.beats[t.downbeatIndex]).toBe(1.85);
  });

  it('puts a whole bar before music that starts well before the bar line without a pickup', () => {
    const t = tempoFromBars({ ...base, first: 1 }, 3.5)!;
    expect(t.beats[t.downbeatIndex]).toBe(2);
  });

  it('adds beats before the first one when that bar needs them', () => {
    const t = tempoFromBars(base, 1.2)!;
    expect(t.downbeatIndex).toBe(0);
    expect(t.beats.slice(0, 5)).toEqual([0, 0.5, 1, 1.5, 2]);
  });

  it('keeps a pickup before the bar line', () => {
    const t = tempoFromBars({ ...base, first: 1, pickup: true }, 3.5)!;
    expect(t.beats[t.downbeatIndex]).toBe(4);
  });

  it('writes compound time in 8th notes', () => {
    const t = tempoFromBars({ ...base, beatsPerBar: 2, downs: [0, 2, 4, 6, 8, 10, 12, 14], compound: true }, 2)!;
    expect(t.beatsPerBar).toBe(6);
    expect(t.beatUnit).toBe(8);
    expect(t.beats[t.downbeatIndex]).toBe(2);
    expect(t.beats[1] - t.beats[0]).toBeCloseTo(0.5 / 3);
    expect(t.bpm).toBe(360);
  });
});
