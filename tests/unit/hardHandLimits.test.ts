// Hard for songs arranged from a whole band: no hand holds more than a ninth (held notes let go,
// doubled notes dropped); piano recordings keep every note on Hard.
import { describe, expect, it } from 'vitest';
import { generateHard } from '../../src/lib/music/difficulty';
import { spanStats } from '../../src/lib/music/playability';
import { arrangementOptions, fromWholeSong } from '../../src/lib/songs';
import type { Note, TranscriptionInfo } from '../../src/lib/music/types';

let id = 0;
const n = (midi: number, start: number, dur: number, hand: 'L' | 'R'): Note => ({ id: ++id, midi, start, dur, vel: 0.7, hand });

// a band bar: bass in octaves (C1 C2 C3) held, chord tones over it, a wide right hand
const bar = (t: number): Note[] => [n(24, t, 2, 'L'), n(36, t, 2, 'L'), n(48, t, 1, 'L'), n(51, t + 0.5, 0.5, 'L'), n(55, t, 1, 'R'), n(60, t, 1, 'R'), n(63, t, 1, 'R'), n(79, t, 1, 'R'), n(90, t + 1, 1, 'R')];
const notes = [0, 2, 4, 6].flatMap(bar);

describe('Hard hand limits', () => {
  it('keeps every hand within a ninth for whole-song arrangements', () => {
    const before = spanStats(notes, 14);
    expect(before.L.over + before.R.over).toBeGreaterThan(0);
    const limited = generateHard(notes, { handLimits: true });
    const after = spanStats(limited, 14);
    expect(after.L.over).toBe(0);
    expect(after.R.over).toBe(0);
    expect(limited.length).toBeLessThan(notes.length);
  });

  it('keeps every note for piano recordings', () => {
    expect(generateHard(notes, {}).length).toBe(notes.length);
  });

  it('applies to band-model and separated full-song transcriptions only', () => {
    const base: TranscriptionInfo = { method: 'basic-pitch', estimated: true, warnings: [] };
    const sep = { engine: 'scnet-browser' as const, vocals: true, ms: 1 };
    expect(fromWholeSong({ ...base, bandModel: { v: 1, status: 'ok' } })).toBe(true);
    expect(fromWholeSong({ ...base, separation: sep })).toBe(true);
    expect(fromWholeSong({ ...base, separation: { ...sep, pianoPart: true } })).toBe(false);
    expect(fromWholeSong(base)).toBe(false);
    expect(fromWholeSong({ ...base, method: 'piano-specialist' })).toBe(false);
    expect(fromWholeSong({ ...base, method: 'score-file', estimated: false })).toBe(false);
    expect(arrangementOptions({ transcription: { ...base, bandModel: { v: 1, status: 'ok' } } }).handLimits).toBe(true);
  });
});
