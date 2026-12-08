/** Fixes from the December code review: MIDI export of overlapping same-key notes. */
import { describe, expect, it } from 'vitest';
import { Midi } from '@tonejs/midi';
import { exportMidi } from '../../src/lib/music/midi';
import type { Note, TempoInfo } from '../../src/lib/music/types';

const tempo = { bpm: 120, beatsPerBar: 4, beatUnit: 4, beats: [], downbeats: [], source: 'manual' } as unknown as TempoInfo;
const note = (id: string, midi: number, start: number, dur: number, hand: 'L' | 'R' = 'R'): Note => ({ id, midi, start, dur, vel: 0.7, hand }) as Note;

describe('MIDI export', () => {
  it('a long note re-struck under itself ends at the new strike, not at the short note’s end', () => {
    const bytes = exportMidi([note('a', 60, 0, 2), note('b', 60, 0.5, 0.25, 'L')], [], tempo, 't');
    const notes = new Midi(bytes).tracks.flatMap((t) => t.notes).filter((n) => n.midi === 60).sort((x, y) => x.time - y.time);
    expect(notes).toHaveLength(2);
    expect(notes[0].time).toBeCloseTo(0, 3);
    expect(notes[0].duration).toBeCloseTo(0.5, 2);
    expect(notes[1].time).toBeCloseTo(0.5, 3);
    expect(notes[1].duration).toBeCloseTo(0.25, 2);
  });

  it('two strikes of one key at the same moment are one note', () => {
    const bytes = exportMidi([note('a', 64, 1, 1), note('b', 64, 1, 0.5, 'L')], [], tempo, 't');
    const notes = new Midi(bytes).tracks.flatMap((t) => t.notes).filter((n) => n.midi === 64);
    expect(notes).toHaveLength(1);
    expect(notes[0].duration).toBeCloseTo(1, 2);
  });
});
