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
import { existsSync, readFileSync } from 'node:fs';
import { AMP_DATA, AMP_RATE } from '../../src/lib/guitar/ampData';
import { bendAt, decodeFloats, tapsAtRate } from '../../src/lib/guitar/amp';
import { lightStrings, lightTakes, pickSample, pickString, stringFor, type GuitarSampleManifest, type GuitarSampleNote } from '../../src/lib/guitar/samples';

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

describe('the recordings', () => {
  const manifest = JSON.parse(readFileSync('public/samples/guitar/manifest.json', 'utf8')) as GuitarSampleManifest;
  const note = (midi: number, take = 1, soft = false, cents = 0): GuitarSampleNote => ({ midi, take, cents, file: `${midi}-${soft ? 's' : 'h'}${take}`, seconds: 3, ...(soft ? { soft: true as const } : {}) });
  const semitones = (rate: number) => 12 * Math.log2(rate);

  it('plays the nearest recorded pitch, retuned; a tie goes to the lower one', () => {
    const notes = [note(40), note(44), note(50)];
    expect(pickSample(notes, 41, 1)!.note.midi).toBe(40);
    expect(semitones(pickSample(notes, 41, 1)!.rate)).toBeCloseTo(1, 9);
    expect(pickSample(notes, 42, 1)!.note.midi).toBe(40);
    expect(pickSample(notes, 90, 1)!.note.midi).toBe(50);
    expect(pickSample([], 60, 1)).toBeNull();
  });

  it('takes out the recording’s own tuning error', () => {
    expect(semitones(pickSample([note(40, 1, false, 18)], 40, 1)!.rate)).toBeCloseTo(-0.18, 9);
  });

  it('repeated notes take turns between the takes; soft notes play soft takes where there are some', () => {
    const notes = [note(40, 1), note(40, 2), note(40, 3), note(40, 1, true), note(52, 1)];
    expect([0, 1, 2, 3].map((k) => pickSample(notes, 40, 0.9, k)!.note.take)).toEqual([1, 2, 3, 1]);
    expect(pickSample(notes, 40, 0.3, 5)!.note.soft).toBe(true);
    expect(pickSample(notes, 52, 0.3)!.note.file).toBe('52-h1');
  });

  it('every set has its files, in tune, close enough together for any guitar note', () => {
    const { notes } = manifest.sounds.acoustic;
    for (const n of [...notes, ...manifest.strings.notes]) {
      expect(existsSync(`public/samples/guitar/${n.file}`)).toBe(true);
      expect(Math.abs(n.cents)).toBeLessThan(30);
    }
    for (const list of [notes, lightTakes(notes)])
      for (let midi = 40; midi <= 88; midi++) expect(Math.abs(pickSample(list, midi, 0.9)!.note.midi - midi)).toBeLessThanOrEqual(3);
    expect(lightTakes(notes).length).toBeLessThanOrEqual(notes.length);
  });

  it('the electric guitar has every fret of every string and plays the one the tab says', () => {
    const { notes } = manifest.strings;
    expect(notes.length).toBe(6 * 23);
    const at = (string: number | undefined, midi: number, turn = 0, list = notes) => {
      const p = pickString(list, string, midi, turn)!;
      return [p.note.string, p.note.fret, Math.round(semitones(p.rate) + p.note.cents / 100) + 0];
    };
    // E4: open on string 1, fret 5 on string 2, fret 9 on string 3
    expect([at(1, 64), at(2, 64), at(3, 64)]).toEqual([[1, 0, 0], [2, 5, 0], [3, 9, 0]]);
    // played again: a neighbor's recording, retuned; an open string stays open
    expect([0, 1, 2, 3, 4, 5].map((t) => at(2, 64, t)[1])).toEqual([5, 6, 4, 5, 7, 5]);
    expect([0, 1, 2].map((t) => at(1, 64, t)[1])).toEqual([0, 0, 0]);
    // drop D, a note past the last fret, a note without a string
    expect(at(6, 38)).toEqual([6, 0, -2]);
    expect(at(1, 90)).toEqual([1, 22, 4]);
    expect([stringFor(64), stringFor(63), stringFor(41), stringFor(38), stringFor(60, 5), stringFor(60, 7)]).toEqual([1, 2, 6, 6, 5, 2]);
    // phones: half the files, never more than a fret away
    const light = lightStrings(notes);
    expect(light.length).toBe(6 * 12);
    for (let f = 1; f <= 22; f++) for (let t = 0; t < 5; t++) expect(Math.abs(at(4, 50 + f, t, light)[2])).toBeLessThanOrEqual(3);
    expect(pickString([], 1, 64)).toBeNull();
  });
});

describe('the amp', () => {
  it('its numbers decode, and a filter keeps its loudness at another sample rate', () => {
    expect(Object.keys(AMP_DATA).sort()).toEqual(GUITAR_SOUNDS.filter((s) => s !== 'acoustic').sort());
    const h = decodeFloats(AMP_DATA.distorted.post.v, AMP_DATA.distorted.post.k);
    expect(h.length).toBe(2048);
    // how loud 700 Hz comes through
    const through = (taps: Float32Array, rate: number) => {
      let re = 0;
      let im = 0;
      taps.forEach((v, i) => {
        re += v * Math.cos((2 * Math.PI * 700 * i) / rate);
        im += v * Math.sin((2 * Math.PI * 700 * i) / rate);
      });
      return Math.hypot(re, im);
    };
    for (const rate of [44100, 96000]) expect(through(tapsAtRate(h, AMP_RATE, rate), rate) / through(h, AMP_RATE)).toBeCloseTo(1, 2);
  });

  it('a bend is a smooth curve that levels off', () => {
    const line = Float32Array.from({ length: 41 }, (_, i) => i / 20 - 1);
    expect(bendAt(line, 0)).toBeCloseTo(0, 6);
    expect(bendAt(line, 0.5)).toBeCloseTo(Math.tanh(0.5), 2);
    expect(bendAt(line, 50)).toBeCloseTo(1, 6);
    expect(bendAt(line, -50)).toBeCloseTo(-1, 6);
  });
});
