import { describe, expect, it } from 'vitest';
import { cqtMagnitudes } from '../../src/lib/guitar/transcribe/cqt';
import { markBends } from '../../src/lib/guitar/transcribe/bends';
import type { RawGuitarNote } from '../../src/lib/guitar/transcribe/decode';
import * as at from '@coderline/alphatab/core';
import { bendLabel, bendWords, type GuitarPart } from '../../src/lib/guitar/types';
import { describeNow, fretLabel } from '../../src/lib/render/guitar/cleanTab';
import { sanitizeGuitarData } from '../../src/lib/guitar/sanitize';
import { guitarTabMusicXml } from '../../src/lib/guitar/tabMusicXml';
import type { TempoInfo } from '../../src/lib/music/types';

const SR = 22050;
/** a plucked note at `midi` whose pitch follows `curve(t)` (semitones over midi) */
function pluck(midi: number, seconds: number, curve: (t: number) => number): Float32Array {
  const y = new Float32Array(Math.round(SR * seconds));
  const ph = [0, 0, 0, 0, 0];
  for (let n = 0; n < y.length; n++) {
    const t = n / SR;
    const f0 = 440 * Math.pow(2, (midi - 69 + curve(t)) / 12);
    let v = 0;
    for (let h = 1; h <= 5; h++) {
      ph[h - 1] += (2 * Math.PI * f0 * h) / SR;
      v += Math.sin(ph[h - 1]) / h;
    }
    y[n] = 0.3 * v * Math.exp(-t * 1.2) * Math.min(1, t * 200);
  }
  return y;
}
const note = (pitch: number, onset: number, offset: number, fret = pitch - 64): RawGuitarNote => ({ onset, offset, string: 1, fret, pitch, score: 0.9 });
const smooth = (a: number, b: number, t: number) => (t <= a ? 0 : t >= b ? 1 : 0.5 - 0.5 * Math.cos((Math.PI * (t - a)) / (b - a)));

describe('bends', () => {
  it('a full bend and its release', () => {
    const y = pluck(69, 1.6, (t) => 2 * smooth(0.3, 0.45, t) - 2 * smooth(1.0, 1.12, t));
    const [n] = markBends([note(69, 0.05, 1.5)], cqtMagnitudes(y));
    expect(n.bend?.amount).toBe(2);
    expect(n.bend!.at).toBeGreaterThan(0.15);
    expect(n.bend!.at).toBeLessThan(0.4);
    expect(n.bend!.release).toBeGreaterThan(0.85);
    expect(n.bend!.release).toBeLessThan(1.15);
  });

  it('a half bend held to the end', () => {
    const y = pluck(67, 1.2, (t) => smooth(0.25, 0.4, t));
    const [n] = markBends([note(67, 0.05, 1.1)], cqtMagnitudes(y));
    expect(n.bend).toMatchObject({ amount: 1 });
    expect(n.bend!.release).toBeUndefined();
  });

  it('a steady note and a note with vibrato are not bends', () => {
    const steady = markBends([note(69, 0.05, 1.1)], cqtMagnitudes(pluck(69, 1.2, () => 0)));
    expect(steady[0].bend).toBeUndefined();
    const vib = markBends([note(69, 0.05, 1.1)], cqtMagnitudes(pluck(69, 1.2, (t) => 0.3 * Math.sin(2 * Math.PI * 6 * t))));
    expect(vib[0].bend).toBeUndefined();
  });

  it('a hammer-on (a jump of two frets) is not a bend', () => {
    const y = pluck(69, 1.2, (t) => (t < 0.4 ? 0 : 2));
    const out = markBends([note(69, 0.05, 0.4), note(71, 0.4, 1.1)], cqtMagnitudes(y));
    expect(out.length).toBe(2);
    expect(out.every((n) => !n.bend)).toBe(true);
  });

  it('a bend the model cut into a chain of frets is merged back into its first note', () => {
    const y = pluck(69, 1.4, (t) => 2 * smooth(0.3, 0.5, t));
    const out = markBends([note(69, 0.05, 0.38), note(70, 0.38, 0.45), note(71, 0.45, 1.3)], cqtMagnitudes(y));
    expect(out.length).toBe(1);
    expect(out[0]).toMatchObject({ pitch: 69, fret: 5, offset: 1.3, bend: { amount: 2 } });
  });
});

describe('bends in the tab, the stored song and the exports', () => {
  it('writes bends as printed tab does', () => {
    expect(bendLabel(7, { amount: 2, at: 0.1 })).toBe('7b9');
    expect(bendLabel(7, { amount: 2, at: 0.1, release: 0.5 })).toBe('7b9r7');
    expect(bendLabel(12, { amount: 1.5, at: 0.1 })).toBe('12b13½');
    expect(fretLabel({ fret: 5 })).toBe('5');
    expect(describeNow([{ id: 1, midi: 62, start: 0, dur: 1, vel: 0.8, string: 3, fret: 7, bend: { amount: 2, at: 0.2 } }])).toBe('G string, fret 7, bend a full step');
    expect(bendWords(1)).toBe('half step');
  });

  it('a stored bend survives, a broken one is dropped', () => {
    const base = { id: 1, midi: 62, start: 0, dur: 1, vel: 0.8, string: 3, fret: 7 };
    const g = (bend: unknown) => ({ parts: [{ v: 1, id: 'p', name: 'G', tuning: [64, 59, 55, 50, 45, 40], capo: 0, source: { kind: 'transcribed', input: 'guitar', model: 'normal', modelId: 'x' }, estimated: true, createdAt: 0, notes: [{ ...base, bend }] }] });
    expect(sanitizeGuitarData(g({ amount: 2, at: 0.2, release: 0.6 }))!.parts[0].notes[0].bend).toEqual({ amount: 2, at: 0.2, release: 0.6 });
    expect(sanitizeGuitarData(g({ amount: 2, at: 0.2, release: 3 }))!.parts[0].notes[0].bend).toEqual({ amount: 2, at: 0.2 });
    expect('bend' in sanitizeGuitarData(g({ amount: 'x', at: 0.2 }))!.parts[0].notes[0]).toBe(false);
    expect('bend' in sanitizeGuitarData(g({ amount: 2, at: 5 }))!.parts[0].notes[0]).toBe(false);
  });

  it('MusicXML tab carries the bend, and another program reads it (alphaTab)', () => {
    const tempo: TempoInfo = { bpm: 120, qpm: 120, beats: Array.from({ length: 16 }, (_, i) => i * 0.5), beatsPerBar: 4, beatUnit: 4, downbeatIndex: 0, confidence: 1, source: 'manual' };
    const part: GuitarPart = {
      v: 1,
      id: 'p1',
      name: 'Lead',
      tuning: [64, 59, 55, 50, 45, 40],
      capo: 0,
      source: { kind: 'transcribed', input: 'guitar', model: 'normal', modelId: 'x' },
      estimated: true,
      createdAt: 0,
      notes: [{ id: 1, midi: 62, start: 0, dur: 0.98, vel: 0.8, string: 3, fret: 7, bend: { amount: 2, at: 0.1, release: 0.6 } }],
    };
    const xml = guitarTabMusicXml({ tempo, key: { tonic: 0, mode: 'major', name: 'C major', fifths: 0 }, duration: 2 } as never, part, { title: 'Bend', date: '2026-01-01' });
    expect(xml).toContain('<bend><bend-alter>2</bend-alter></bend><bend><bend-alter>-2</bend-alter><release/></bend>');
    const score = at.importer.ScoreLoader.loadScoreFromBytes(new TextEncoder().encode(xml));
    const notes = score.tracks[0].staves.flatMap((st) => st.bars.flatMap((b) => b.voices.flatMap((v) => v.beats.flatMap((x) => x.notes))));
    expect(notes.some((n) => n.hasBend)).toBe(true);
  });
});
