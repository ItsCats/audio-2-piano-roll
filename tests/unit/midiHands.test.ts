import { Midi } from '@tonejs/midi';
import { describe, expect, it } from 'vitest';
import { parseMidi } from '../../src/lib/music/midi';

type N = [midi: number, start: number, dur: number];

/** A MIDI file with these tracks, as another program would write it. */
function file(...tracks: { name: string; notes: N[] }[]): ArrayBuffer {
  const m = new Midi();
  for (const t of tracks) {
    const track = m.addTrack();
    track.name = t.name;
    for (const [midi, time, duration] of t.notes) track.addNote({ midi, time, duration, velocity: 0.7 });
  }
  const a = m.toArray();
  return a.buffer.slice(a.byteOffset, a.byteOffset + a.byteLength) as ArrayBuffer;
}

// 16 bars of a bass note and a chord far below a tune
const left: N[] = Array.from({ length: 16 }, (_, b) => [[36 + (b % 4), b * 2, 0.9], [48, b * 2 + 1, 0.9], [52, b * 2 + 1, 0.9]] as N[]).flat();
const right: N[] = Array.from({ length: 64 }, (_, i) => [72 + [0, 2, 4, 5][i % 4], i * 0.5, 0.45]);
const hands = (f: ArrayBuffer) => {
  const p = parseMidi(f);
  return { known: p.handsKnown, L: p.notes.filter((n) => n.hand === 'L').length, R: p.notes.filter((n) => n.hand === 'R').length };
};

describe('which hand plays a MIDI file’s notes', () => {
  it('keeps the two hands a file names', () => {
    expect(hands(file({ name: 'Right hand', notes: right }, { name: 'Left hand', notes: left }))).toEqual({ known: true, L: left.length, R: right.length });
  });

  it('splits music for two hands that the file says is all one hand', () => {
    for (const name of ['Right hand', 'Left hand']) {
      const h = hands(file({ name, notes: [...left, ...right] }));
      expect(h.known).toBe(false);
      expect(h.L).toBe(left.length);
      expect(h.R).toBe(right.length);
    }
  });

  it('leaves a file that really is one hand alone', () => {
    const chords: N[] = right.flatMap(([m, s, d]) => [[m, s, d], [m - 12, s, d]] as N[]);
    expect(hands(file({ name: 'Right hand', notes: chords }))).toEqual({ known: true, L: 0, R: chords.length });
    expect(hands(file({ name: 'Left hand', notes: left }))).toEqual({ known: true, L: left.length, R: 0 });
  });

  it('keeps one hand for a wide chord now and then', () => {
    const rolled: N[] = [...right, [55, 4, 0.4], [55, 20, 0.4]];
    expect(hands(file({ name: 'RH', notes: rolled }))).toEqual({ known: true, L: 0, R: rolled.length });
  });
});
