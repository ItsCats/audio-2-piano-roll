import { describe, expect, it } from 'vitest';
import { BAND_CONSTRAINED_MAX_SECONDS, BAND_MODEL, pianoModelMemoryMB, pianoSpecialistSupport } from '../../src/lib/pianoSpecialist';
import { bandModelWarning } from '../../src/components/import/PianoModelOption';

const desktop = { ua: 'Mozilla/5.0 (X11; Linux x86_64) Chrome/140', maxTouchPoints: 0, deviceMemory: 8, mobile: false };
const iphone = { ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1', maxTouchPoints: 5 };
const low = { ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140', maxTouchPoints: 0, deviceMemory: 4, mobile: false };
const env = { worker: true, simd: true };

describe('band model memory check', () => {
  it('stays on by default everywhere, with a length limit only on memory-constrained devices', () => {
    const d = pianoSpecialistSupport(desktop, 3, env, 'band');
    expect(d).toMatchObject({ available: true, recommended: true });
    expect(d.warnAboveSeconds).toBeUndefined();
    const p = pianoSpecialistSupport(iphone, 1, env, 'band');
    expect(p).toMatchObject({ available: true, recommended: true, phone: true, warnAboveSeconds: BAND_CONSTRAINED_MAX_SECONDS });
    expect(pianoSpecialistSupport(low, 3, env, 'band')).toMatchObject({ recommended: true, warnAboveSeconds: BAND_CONSTRAINED_MAX_SECONDS });
    expect(pianoSpecialistSupport(iphone, 1, { worker: true, simd: false }, 'band').available).toBe(false);
  });

  it('keeps its memory figures in line with the 2026-12-08 measurements (peak tab 558 / 653 / 826 MB at 4 / 10 / 20 min)', () => {
    // the model's own share grows ~15 MB a minute; the whole tab grew ~16-17 MB a minute
    const perMinute = (pianoModelMemoryMB('band', 20 * 60) - pianoModelMemoryMB('band', 4 * 60)) / 16;
    expect(perMinute).toBeGreaterThan(12);
    expect(perMinute).toBeLessThan(20);
    expect(BAND_MODEL.memPerSecondMB * 60).toBe(15);
    // the phone limit sits at 10 minutes (~650 MB for the whole tab on a desktop)
    expect(BAND_CONSTRAINED_MAX_SECONDS).toBe(600);
  });

  it('warns on phones in plain words, and says nothing elsewhere or for short songs', () => {
    const phone = pianoSpecialistSupport(iphone, 1, env, 'band');
    expect(bandModelWarning(phone)).toBe('Songs over 10 minutes might not fit in this phone’s memory.');
    expect(bandModelWarning(phone, 14 * 60)).toBe('This song is 14 minutes long and might not fit in this phone’s memory. If the page reloads, untick this to use the older method.');
    expect(bandModelWarning(phone, 4 * 60)).toBeUndefined();
    expect(bandModelWarning(pianoSpecialistSupport(low, 3, env, 'band'), 12 * 60)).toContain('this device’s memory');
    expect(bandModelWarning(pianoSpecialistSupport(desktop, 3, env, 'band'), 30 * 60)).toBeUndefined();
  });
});
