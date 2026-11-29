/**
 * The guitar's playback sound: the part's `sound` (kept forward-compatibly, absent = clean electric),
 * the Import page's remembered choice, the song a guitar import makes, and the electric string render
 * (in tune, deterministic, never clipping; the acoustic render is unchanged, see guitarSynth.test.ts).
 */
import { describe, expect, it } from 'vitest';
import { parsePrefs } from '../../src/state/importStore';
import { notesFromModel, songFromGuitar } from '../../src/lib/guitar/importGuitar';
import { partSound, sanitizeGuitarData } from '../../src/lib/guitar/sanitize';
import { partRefreshedFromPiano } from '../../src/lib/guitar/partOps';
import { renderElectric } from '../../src/lib/guitar/pluck';
import { GUITAR_SOUND_OPTIONS } from '../../src/lib/guitar/soundNames';
import { GUITAR_SOUNDS, type GuitarPart } from '../../src/lib/guitar/types';
import { pickSample } from '../../src/lib/guitar/samples';

const raw = [
  { pitch: 52, start: 0.1, end: 0.6, velocity: 0.8, string: 5, fret: 7, conf: 0.9 },
  { pitch: 64, start: 0.7, end: 1.2, velocity: 0.7, string: 1, fret: 0, conf: 0.8 },
];

describe('the part sound', () => {
  it('absent or unknown plays clean electric; known values play as stored', () => {
    expect(partSound(undefined)).toBe('clean');
    expect(partSound({})).toBe('clean');
    expect(partSound({ sound: 'metal' as never })).toBe('clean');
    for (const s of GUITAR_SOUNDS) expect(partSound({ sound: s })).toBe(s);
  });

  it('every sound has a name and a hint', () => {
    expect(GUITAR_SOUND_OPTIONS.map((o) => o.value)).toEqual([...GUITAR_SOUNDS]);
    for (const o of GUITAR_SOUND_OPTIONS) expect(o.label && o.name && o.hint).toBeTruthy();
  });

  it('is kept by the import, the stored data (a newer value too) and a refresh from the piano notes', () => {
    const song = songFromGuitar(
      { notes: notesFromModel(raw), duration: 3, modelId: 'm', input: 'guitar', warnings: [], ms: 10, modelMs: 5 },
      { title: 'Riff', source: { kind: 'audio', fileName: 'riff.wav' }, slot: 'normal', sound: 'distorted' },
    );
    const part = song.guitar!.parts[0];
    expect(part.sound).toBe('distorted');
    const stored = sanitizeGuitarData(JSON.parse(JSON.stringify(song.guitar)))!;
    expect(stored.parts[0].sound).toBe('distorted');
    const newer = sanitizeGuitarData(JSON.parse(JSON.stringify({ ...song.guitar, parts: [{ ...part, sound: 'fuzz' }] })))!;
    expect((newer.parts[0] as GuitarPart & { sound: string }).sound).toBe('fuzz');
    expect(partSound(newer.parts[0])).toBe('clean');
    const fresh = partRefreshedFromPiano(song, part, 'hard').guitar!.parts[0];
    expect(fresh.sound).toBe('distorted');
    // without a sound: none is stored (older songs look the same)
    const plain = songFromGuitar(
      { notes: notesFromModel(raw), duration: 3, modelId: 'm', input: 'guitar', warnings: [], ms: 10, modelMs: 5 },
      { title: 'Riff', source: { kind: 'audio', fileName: 'riff.wav' }, slot: 'normal' },
    );
    expect('sound' in plain.guitar!.parts[0]).toBe(false);
  });

  it('the Import page remembers it; bad values are dropped', () => {
    expect(parsePrefs(JSON.stringify({ separate: {}, guitar: { on: true, input: 'guitar', model: 'normal', sound: 'crunch' } })).guitar).toEqual({ on: true, input: 'guitar', model: 'normal', sound: 'crunch' });
    expect(parsePrefs(JSON.stringify({ separate: {}, guitar: { on: true, input: 'guitar', model: 'normal', sound: 'loud' } })).guitar).toEqual({ on: true, input: 'guitar', model: 'normal' });
  });
});

/** Fundamental frequency by autocorrelation (as in guitarSynth.test.ts). */
function pitchOf(x: Float32Array, sr: number, from: number, len = 8192): number {
  const w = x.subarray(from, from + len);
  const r = (lag: number) => {
    let s = 0;
    for (let i = 0; i + lag < w.length; i++) s += w[i] * w[i + lag];
    return s;
  };
  let best = 0;
  let bestLag = 0;
  for (let lag = Math.floor(sr / 1500); lag < Math.floor(sr / 60); lag++) {
    const s = r(lag);
    if (s > best) {
      best = s;
      bestLag = lag;
    }
  }
  const a = r(bestLag - 1);
  const b = r(bestLag);
  const c = r(bestLag + 1);
  return sr / (bestLag + (a - c) / (2 * (a - 2 * b + c)));
}
const cents = (f: number, midi: number) => 1200 * Math.log2(f / (440 * 2 ** ((midi - 69) / 12)));

describe('renderElectric', () => {
  it('is in tune on every string (within 6 cents)', () => {
    for (const [midi, string] of [[40, 6], [47, 6], [50, 4], [59, 2], [64, 1], [72, 1], [79, 1], [55, 5]]) {
      const y = renderElectric(midi, 44100, { seconds: 1, string });
      expect(Math.abs(cents(pitchOf(y, 44100, 4410), midi))).toBeLessThan(6);
    }
  });

  it('rings longer than it is loud at first, fades out, is deterministic and never clips', () => {
    const y = renderElectric(52, 22050, { seconds: 4, string: 5, vel: 0.9, seed: 2 });
    expect(renderElectric(52, 22050, { seconds: 4, string: 5, vel: 0.9, seed: 2 })).toEqual(y);
    const rms = (a: number, b: number) => Math.sqrt(y.subarray(a, b).reduce((s, v) => s + v * v, 0) / (b - a));
    const start = rms(0, 2205);
    // still clearly ringing after 2 s (an electric sustains), quieter than the attack, silent at the end
    expect(rms(22050 * 2, 22050 * 2.2)).toBeGreaterThan(start * 0.05);
    expect(rms(22050 * 2, 22050 * 2.2)).toBeLessThan(start * 0.8);
    expect(Math.abs(y[y.length - 1])).toBeLessThan(1e-3);
    for (const midi of [40, 64, 84]) {
      const z = renderElectric(midi, 48000, { seconds: 1, vel: 1 });
      expect(z.reduce((m, v) => Math.max(m, Math.abs(v)), 0)).toBeLessThanOrEqual(1.05);
    }
  });
});

describe('pickSample (the recording a note plays)', () => {
  const OPEN = [64, 59, 55, 50, 45, 40];
  const notes = OPEN.flatMap((open, i) => [0, 3, 6, 9, 12, 15, 18, 21].map((fret) => ({ string: i + 1, fret, midi: open + fret, file: `x/${i + 1}-${fret}.mp3`, seconds: 3 })));

  it('plays the note’s own string, nearest fret, retuned at most 1.5 semitones', () => {
    for (let s = 1; s <= 6; s++) {
      for (let fret = 0; fret <= 24; fret++) {
        const midi = OPEN[s - 1] + fret;
        const p = pickSample(notes, midi, s)!;
        expect(p.note.string).toBe(s);
        const shift = 12 * Math.log2(p.rate);
        expect(Math.abs(shift - (midi - p.note.midi))).toBeLessThan(1e-9);
        // frets past the last recording (21) are tuned up from it
        expect(Math.abs(shift)).toBeLessThanOrEqual((fret > 21 ? fret - 21 : 1.5) + 1e-9);
      }
    }
    // a tie goes to the lower recording (tuned up, as fretting higher does)
    expect(pickSample(notes, 64 + 1, 1)!.note.fret).toBe(0);
    expect(pickSample(notes, 64 + 2, 1)!.note.fret).toBe(3);
  });

  it('no usable string: the nearest recording on any string', () => {
    expect(pickSample(notes, 52, 0)!.rate).toBeCloseTo(1, 9);
    // below the string's open note
    const low = pickSample(notes, 41, 1)!;
    expect(low.note.string).toBe(6);
    expect(pickSample([], 60, 1)).toBeNull();
  });
});
