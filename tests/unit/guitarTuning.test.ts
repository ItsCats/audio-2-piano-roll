import { describe, expect, it } from 'vitest';
import { cqtMagnitudes } from '../../src/lib/guitar/transcribe/cqt';
import { estimateTuning, resampleBy, tuningCorrection, TUNE_MIN_CENTS, TUNE_TARGET_CENTS } from '../../src/lib/guitar/transcribe/tuning';

const SR = 22050;
/** guitar-like plucks (decaying harmonics) of a few pitches, all `cents` off A = 440 */
function plucks(cents: number, seconds = 8): Float32Array {
  const y = new Float32Array(SR * seconds);
  const pitches = [40, 45, 52, 57, 59, 64, 67, 71, 76];
  pitches.forEach((p, i) => {
    const f0 = 440 * Math.pow(2, (p - 69 + cents / 100) / 12);
    const start = Math.round((i * seconds * SR) / pitches.length);
    for (let n = start; n < Math.min(y.length, start + SR * 2); n++) {
      const t = (n - start) / SR;
      let v = 0;
      for (let h = 1; h <= 6; h++) v += (Math.sin(2 * Math.PI * f0 * h * t) / h) * Math.exp(-t * (2 + h));
      y[n] += 0.2 * v;
    }
  });
  return y;
}

describe('guitar tuning correction', () => {
  it('measures the tuning of guitar-like plucks within a couple of cents', () => {
    for (const c of [-35, -20, -8, 0, 12, 30]) {
      const e = estimateTuning(cqtMagnitudes(plucks(c)));
      expect(Math.abs(e.cents - c), `${c} cents: measured ${e.cents.toFixed(1)}`).toBeLessThan(2.5);
      expect(e.strength).toBeGreaterThan(0.5);
    }
  });

  it('corrects only recordings well away from the models’ own tuning, and only when sure', () => {
    expect(tuningCorrection({ cents: TUNE_TARGET_CENTS + TUNE_MIN_CENTS - 1, strength: 0.9, peaks: 100 })).toBe(0);
    expect(tuningCorrection({ cents: 0, strength: 0.9, peaks: 100 })).toBe(0);
    expect(tuningCorrection({ cents: -32, strength: 0.9, peaks: 100 })).toBeCloseTo(-32 - TUNE_TARGET_CENTS);
    expect(tuningCorrection({ cents: 30, strength: 0.9, peaks: 100 })).toBeCloseTo(30 - TUNE_TARGET_CENTS);
    expect(tuningCorrection({ cents: -32, strength: 0.1, peaks: 100 })).toBe(0);
  });

  it('a corrected recording is back at the target tuning', () => {
    const y = plucks(-30);
    const fix = tuningCorrection(estimateTuning(cqtMagnitudes(y)));
    const z = resampleBy(y, Math.pow(2, fix / 1200));
    expect(Math.abs(estimateTuning(cqtMagnitudes(z)).cents - TUNE_TARGET_CENTS)).toBeLessThan(2.5);
  });

  it('resampling keeps the signal (a slow sine survives rate 1, and the length scales)', () => {
    const y = new Float32Array(2000).map((_, i) => Math.sin(i / 50));
    const same = resampleBy(y, 1);
    for (let i = 10; i < 1990; i++) expect(same[i]).toBeCloseTo(y[i], 5);
    expect(resampleBy(y, 1.02).length).toBe(2040);
  });
});
