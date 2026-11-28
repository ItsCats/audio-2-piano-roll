/** The plucked-string renderer (lib/guitar/pluck.ts): in tune, decaying, deterministic, never clipping. */
import { describe, expect, it } from 'vitest';
import { decaySeconds, renderPluck } from '../../src/lib/guitar/pluck';

/** Fundamental frequency by autocorrelation over a window starting at `from` (samples). */
function pitchOf(x: Float32Array, sr: number, from: number, len = 8192): number {
  const w = x.subarray(from, from + len);
  let best = 0;
  let bestLag = 0;
  for (let lag = Math.floor(sr / 1500); lag < Math.floor(sr / 60); lag++) {
    let s = 0;
    for (let i = 0; i + lag < w.length; i++) s += w[i] * w[i + lag];
    if (s > best) {
      best = s;
      bestLag = lag;
    }
  }
  // parabolic interpolation around the peak
  const r = (lag: number) => {
    let s = 0;
    for (let i = 0; i + lag < w.length; i++) s += w[i] * w[i + lag];
    return s;
  };
  const a = r(bestLag - 1);
  const b = r(bestLag);
  const c = r(bestLag + 1);
  const shift = (a - c) / (2 * (a - 2 * b + c));
  return sr / (bestLag + shift);
}

const cents = (f: number, midi: number) => 1200 * Math.log2(f / (440 * 2 ** ((midi - 69) / 12)));

describe('renderPluck', () => {
  it('is in tune across the neck (within 5 cents)', () => {
    for (const midi of [40, 45, 52, 59, 64, 71, 76]) {
      const y = renderPluck(midi, 44100, { seconds: 1 });
      expect(Math.abs(cents(pitchOf(y, 44100, 4410), midi))).toBeLessThan(5);
    }
  });

  it('decays, and low strings ring longer than high ones', () => {
    expect(decaySeconds(40)).toBeGreaterThan(decaySeconds(76));
    const y = renderPluck(52, 22050, { seconds: 2 });
    const rms = (a: number, b: number) => Math.sqrt(y.subarray(a, b).reduce((s, v) => s + v * v, 0) / (b - a));
    expect(rms(22050 * 1.5, 22050 * 1.9)).toBeLessThan(rms(0, 2205) * 0.7);
  });

  it('peaks at about the velocity and is deterministic', () => {
    const a = renderPluck(57, 22050, { vel: 0.6, seconds: 0.5, seed: 3 });
    const b = renderPluck(57, 22050, { vel: 0.6, seconds: 0.5, seed: 3 });
    expect(a).toEqual(b);
    const peak = a.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    expect(peak).toBeGreaterThan(0.3);
    expect(peak).toBeLessThanOrEqual(1);
  });
});
