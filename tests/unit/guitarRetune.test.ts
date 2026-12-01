import { describe, expect, it } from 'vitest';
import { isIdentityPlan, retuneNotes, retunePlan } from '../../src/lib/guitar/transcribe/retune';
import type { RawGuitarNote } from '../../src/lib/guitar/transcribe/decode';
import { STANDARD_TUNING, TUNING_PRESETS, tuningPreset } from '../../src/lib/guitar/tuning';
import { cqtMagnitudes } from '../../src/lib/guitar/transcribe/cqt';
import { bandEvidence, lowNoteEvidence, resampleBy } from '../../src/lib/guitar/transcribe/tuning';
import { lowNoteWarning } from '../../src/lib/guitar/importGuitar';

const preset = (id: string) => TUNING_PRESETS.find((p) => p.id === id)!.tuning;
const note = (string: number, fret: number, onset = 0): RawGuitarNote => ({ onset, offset: onset + 0.5, string, fret, pitch: STANDARD_TUNING[string - 1] + fret, score: 0.9 });

describe('tuning presets', () => {
  it('finds a preset by its tuning', () => {
    expect(tuningPreset([64, 59, 55, 50, 45, 40])?.id).toBe('standard');
    expect(tuningPreset([64, 59, 55, 50, 45, 38])?.id).toBe('drop-d');
    expect(tuningPreset([64, 59, 55, 50, 45, 41])).toBeNull();
  });
});

describe('retune plan', () => {
  it('standard tuning, no capo: nothing moves', () => {
    const p = retunePlan(STANDARD_TUNING);
    expect(isIdentityPlan(p)).toBe(true);
    expect(retuneNotes([note(1, 3)], p)).toEqual([note(1, 3)]);
  });

  it('half step down: the recording goes up a semitone, the frets stay', () => {
    const p = retunePlan(preset('half-down'));
    expect(p.shift).toBe(1);
    expect(p.d).toEqual([0, 0, 0, 0, 0, 0]);
  });

  it('whole step down and drop C: up 2 and 4 semitones', () => {
    expect(retunePlan(preset('whole-down')).shift).toBe(2);
    const c = retunePlan(preset('drop-c'));
    expect(c.shift).toBe(4);
    expect(c.d).toEqual([2, 2, 2, 2, 2, 0]);
  });

  it('drop D: up 2 semitones, the five higher strings 2 frets lower afterwards', () => {
    const p = retunePlan(preset('drop-d'));
    expect(p.shift).toBe(2);
    expect(p.d).toEqual([2, 2, 2, 2, 2, 0]);
  });

  it('a capo: the recording goes down, frets count from the capo', () => {
    const p = retunePlan(STANDARD_TUNING, 3);
    expect(p.shift).toBe(-3);
    expect(p.d).toEqual([0, 0, 0, 0, 0, 0]);
    expect(p.capo).toBe(3);
  });

  it('a low string tuned up (relative to the others, lower than standard) moves less', () => {
    // low F: every other string would sit a fret under the model's nut if the low F sounded as E
    const p = retunePlan([64, 59, 55, 50, 45, 41]);
    expect(p.shift).toBe(0);
    expect(p.d).toEqual([0, 0, 0, 0, 0, 1]);
  });
});

describe('retune notes', () => {
  it('half step down: same strings and frets, every pitch a semitone lower', () => {
    const p = retunePlan(preset('half-down'));
    // the model heard the raised recording: G string fret 2 (A3)
    const [n] = retuneNotes([note(3, 2)], p);
    expect(n).toMatchObject({ string: 3, fret: 2, pitch: 56 });
  });

  it('drop D: the low string keeps its fret, the others drop two', () => {
    const p = retunePlan(preset('drop-d'));
    // the real open low D (38) sounds as 40 in the moved recording: the model writes low E open
    // the real A string fret 3 (C3, 48) sounds as 50: the model writes A fret 5
    const out = retuneNotes([note(6, 0, 0), note(5, 5, 1)], p);
    expect(out[0]).toMatchObject({ string: 6, fret: 0, pitch: 38 });
    expect(out[1]).toMatchObject({ string: 5, fret: 3, pitch: 48 });
  });

  it('drop D: a note the model put on an open higher string goes to the nearest string that plays it', () => {
    const p = retunePlan(preset('drop-d'));
    // the model writes A open (45 → real 43, G2): A can't play it (fret -2), the low D string can (fret 5)
    const [n] = retuneNotes([note(5, 0)], p);
    expect(n).toMatchObject({ string: 6, fret: 5, pitch: 43 });
  });

  it('a capo: strings and frets stay, pitches go up', () => {
    const p = retunePlan(STANDARD_TUNING, 2);
    const [n] = retuneNotes([note(2, 1)], p);
    expect(n).toMatchObject({ string: 2, fret: 1, pitch: 62 });
  });

  it('keeps every other field (score, times, rescued, fret confidence)', () => {
    const p = retunePlan(preset('half-down'));
    const raw = { ...note(1, 0, 2.5), rescued: true as const, fretConf: 0.7 };
    expect(retuneNotes([raw], p)[0]).toEqual({ ...raw, pitch: 63 });
  });
});

const SR = 22050;
function plucks(pitches: number[], seconds = 8): Float32Array {
  const y = new Float32Array(SR * seconds);
  pitches.forEach((p, i) => {
    const f0 = 440 * Math.pow(2, (p - 69) / 12);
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

describe('low-note evidence (a guitar tuned down)', () => {
  it('a standard-range recording shows none', () => {
    const e = lowNoteEvidence(cqtMagnitudes(plucks([40, 45, 52, 57, 59, 64, 40, 47])));
    expect(e.share).toBeLessThan(0.04);
  });

  it('notes under the low E show up, with the most common one', () => {
    const e = lowNoteEvidence(cqtMagnitudes(plucks([39, 44, 51, 39, 56, 39, 46, 51])));
    expect(e.share).toBeGreaterThan(0.1);
    expect(e.midi).toBe(39);
    expect(lowNoteWarning(39)).toContain('Half step down (Eb)');
    expect(lowNoteWarning(38)).toContain('Drop D');
  });
});

describe('moving a recording by semitones', () => {
  it('raising a semitone (rate < 1) keeps the pitch exact and keeps out aliasing', () => {
    const f = 440;
    const y = new Float32Array(SR);
    for (let i = 0; i < y.length; i++) y[i] = Math.sin((2 * Math.PI * f * i) / SR) + 0.5 * Math.sin((2 * Math.PI * 10900 * i) / SR);
    const rate = Math.pow(2, -4 / 12);
    const out = resampleBy(y, rate);
    expect(out.length).toBe(Math.round(y.length * rate));
    // the 440 Hz tone now at 440 * 2^(4/12): correlate with it
    const f2 = f / rate;
    let c = 0;
    let s = 0;
    let e = 0;
    for (let i = 2000; i < out.length - 2000; i++) {
      c += out[i] * Math.cos((2 * Math.PI * f2 * i) / SR);
      s += out[i] * Math.sin((2 * Math.PI * f2 * i) / SR);
      e += out[i] * out[i];
    }
    const n = out.length - 4000;
    const tone = (2 * Math.hypot(c, s)) / n;
    expect(tone).toBeGreaterThan(0.9);
    // the 10.9 kHz tone would land above Nyquist: filtered, so the rest is nearly only the moved tone
    expect(e / n).toBeLessThan(0.5 * 1.1);
  });
});

describe('full-band evidence (bass or drums in a "Guitar only" import)', () => {
  const guitar = () => plucks([40, 45, 52, 57, 59, 64, 47, 52, 55, 59, 64, 67], 12);
  it('a guitar alone: no', () => {
    expect(bandEvidence(cqtMagnitudes(guitar())).likely).toBe(false);
  });

  it('a guitar with mains hum: no (a steady tone is taken away)', () => {
    const y = guitar();
    for (let i = 0; i < y.length; i++) y[i] += 0.05 * Math.sin((2 * Math.PI * 50 * i) / SR);
    expect(bandEvidence(cqtMagnitudes(y)).likely).toBe(false);
  });

  it('a guitar with a bass line and a kick drum: yes', () => {
    const y = guitar();
    const bass = [28, 31, 33, 28, 30, 33, 31, 28];
    const beat = Math.round(SR * 0.5);
    for (let k = 0; k * beat < y.length; k++) {
      const f0 = 440 * Math.pow(2, (bass[(k >> 1) % bass.length] - 69) / 12);
      for (let n = 0; n < beat && k * beat + n < y.length; n++) {
        const t = n / SR;
        y[k * beat + n] += 0.25 * (Math.sin(2 * Math.PI * f0 * t) + 0.4 * Math.sin(4 * Math.PI * f0 * t)) * Math.exp(-t * 2);
        // the kick: a falling 60..45 Hz thump
        if (k % 2 === 0) y[k * beat + n] += 0.5 * Math.sin(2 * Math.PI * (45 * t + 15 * (1 - Math.exp(-t * 20)) / 20)) * Math.exp(-t * 18);
      }
    }
    const e = bandEvidence(cqtMagnitudes(y));
    expect(e.likely, `low ${e.low.toFixed(1)} dB`).toBe(true);
  });
});
