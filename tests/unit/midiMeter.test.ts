import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { parseMidi } from '../../src/lib/music/midi';
import { songFromMidi } from '../../src/lib/songs';
import { buildSheet } from '../../src/lib/sheet';

const require = createRequire(import.meta.url);
const { Midi } = require('@tonejs/midi');

/**
 * A one-track file at 120 BPM (a quarter = 0.5 s) as a notation program exports it: `sigs` time
 * signatures at quarter positions, a quarter note on every beat for `quarters` quarters.
 */
function file(sigs: [number, number, number][], quarters: number) {
  const midi = new Midi();
  midi.header.setTempo(120);
  for (const [q, n, d] of sigs) midi.header.timeSignatures.push({ ticks: q * midi.header.ppq, timeSignature: [n, d] });
  midi.header.update();
  const t = midi.addTrack();
  for (let q = 0; q < quarters; q++) t.addNote({ midi: 60 + (q % 12), time: q * 0.5, duration: 0.45, velocity: 0.7 });
  const bytes: Uint8Array = midi.toArray();
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

describe('MIDI time signatures', () => {
  it('reads a short first bar as a pickup', () => {
    const p = parseMidi(file([[0, 1, 4], [1, 4, 4]], 17));
    expect(p.tempo.beatsPerBar).toBe(4);
    expect(p.tempo.downbeatIndex).toBe(1);
    expect(p.tempo.beats[p.tempo.downbeatIndex]).toBeCloseTo(0.5);
    expect(p.meters).toBeUndefined();
    const score = buildSheet(songFromMidi(p, 'x.mid', 1), 'hard');
    expect(score.time.measureLenAt(0)).toBe(12);
    expect(score.time.measureLenAt(1)).toBe(48);
    expect(score.measureCount).toBe(5);
  });

  it('puts later time-signature changes on the sheet', () => {
    // 4 bars of 4/4, 4 of 3/4, 2 of 4/4
    const p = parseMidi(file([[0, 4, 4], [16, 3, 4], [28, 4, 4]], 36));
    expect(p.meters?.map((m) => [m.time, m.beatsPerBar])).toEqual([[8, 3], [14, 4]]);
    const song = songFromMidi(p, 'x.mid', 1);
    expect(song.sheet?.meters?.map((m) => [m.pos, m.beatsPerBar])).toEqual([[192, 3], [336, 4]]);
    const { time } = buildSheet(song, 'hard');
    expect(Array.from({ length: 10 }, (_, m) => time.measureLenAt(m))).toEqual([48, 48, 48, 48, 36, 36, 36, 36, 48, 48]);
  });

  it('ignores a short last bar written as its own signature', () => {
    const p = parseMidi(file([[0, 1, 4], [1, 4, 4], [33, 3, 4]], 36));
    expect(p.meters).toBeUndefined();
  });
});
