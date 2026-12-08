/**
 * Sheet display options (lib/sheet/display.ts): dynamics inferred from the notes' loudness, chord
 * symbols and pedal marks from the playback pedal. All display only: notes, velocities and the
 * arrangement's own marks stay as they are. Synthetic MIDI files made here (made-up notes).
 */
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import type { DynamicValue, SheetMark, Song } from '../../src/lib/music/types';
import { parseMidi } from '../../src/lib/music/midi';
import { songFromMidi } from '../../src/lib/songs';
import { buildSheet, songMusicXml } from '../../src/lib/sheet';
import { SHEET_DISPLAY_OFF as OFF } from '../../src/lib/sheet/display';
import { autoDynamics, dynamicOfLevel, segmentLevels } from '../../src/lib/sheet/autoDynamics';
import { harmonyText, spellRoot } from '../../src/lib/sheet/chordSymbols';

const require = createRequire(import.meta.url);
const { Midi } = require('@tonejs/midi');

type Add = (track: 0 | 1, midi: number, time: number, duration: number, velocity?: number) => void;
function midiSong(bpm: number, fill: (add: Add) => void): Song {
  const midi = new Midi();
  midi.header.setTempo(bpm);
  midi.header.timeSignatures.push({ ticks: 0, timeSignature: [4, 4] });
  midi.header.update();
  const tracks = [midi.addTrack(), midi.addTrack()];
  tracks[0].name = 'Right Hand';
  tracks[1].name = 'Left Hand';
  fill((t, m, time, duration, velocity = 0.7) => tracks[t].addNote({ midi: m, time: Math.max(0, time), duration, velocity }));
  const bytes: Uint8Array = midi.toArray();
  const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  return songFromMidi(parseMidi(buf), 'test.mid', bytes.byteLength);
}

const Q = 0.5; // 120 BPM
/** Bars of 4/4: right-hand 8ths over left-hand quarters, each bar at velocity vel(bar). */
function loudnessSong(bars: number, vel: (bar: number, i: number) => number): Song {
  return midiSong(120, (add) => {
    const scale = [0, 2, 4, 5, 7, 9, 11, 12];
    for (let bar = 0; bar < bars; bar++) {
      const t0 = bar * 4 * Q;
      for (let i = 0; i < 8; i++) add(0, 67 + scale[(i + bar) % 8], t0 + (i * Q) / 2, (Q / 2) * 0.9, vel(bar, i));
      for (let i = 0; i < 4; i++) add(1, 48 + (i % 2) * 7, t0 + i * Q, Q * 0.9, vel(bar, i) * 0.85);
    }
  });
}

const DYN = { ...OFF, dynamics: true };
const dyns = (marks: SheetMark[] | undefined) => (marks ?? []).filter((m): m is Extract<SheetMark, { kind: 'dyn' }> => m.kind === 'dyn');
const wedges = (marks: SheetMark[] | undefined) => (marks ?? []).filter((m): m is Extract<SheetMark, { kind: 'wedge' }> => m.kind === 'wedge');
const BAR = 48; // divisions in a 4/4 bar

describe('automatic dynamics', () => {
  it('names velocity levels with the usual dynamics', () => {
    const names: DynamicValue[] = [0.25, 0.4, 0.5, 0.62, 0.74, 0.9].map(dynamicOfLevel);
    expect(names).toEqual(['pp', 'p', 'mp', 'mf', 'f', 'ff']);
  });

  it('writes p, a crescendo over the rise and f where it arrives', () => {
    // 4 bars p, 4 bars rising steadily, 8 bars f
    const song = loudnessSong(16, (b) => (b < 4 ? 0.4 : b < 8 ? 0.4 + ((b - 3) * 0.35) / 5 : 0.75));
    const score = buildSheet(song, 'hard', DYN);
    const d = dyns(score.autoMarks);
    const w = wedges(score.autoMarks);
    expect(d[0]).toMatchObject({ pos: 0, value: 'p', staff: 0 });
    expect(d.at(-1)!.value).toBe('f');
    expect(w).toHaveLength(1);
    expect(w[0].dir).toBe('cresc');
    expect(w[0].pos).toBeGreaterThanOrEqual(3 * BAR);
    expect(w[0].pos).toBeLessThanOrEqual(5 * BAR);
    expect(d.at(-1)!.pos).toBe(w[0].end);
    // sparse: no more than one mark per two bars
    expect(score.autoMarks!.length).toBeLessThanOrEqual(8);
  });

  it('writes a sudden change (forte, then piano) as two marks at the bar line, no hairpin', () => {
    const song = loudnessSong(16, (b) => (b < 8 ? 0.76 : 0.4));
    const score = buildSheet(song, 'hard', DYN);
    expect(dyns(score.autoMarks).map((m) => [m.pos, m.value])).toEqual([
      [0, 'f'],
      [8 * BAR, 'p'],
    ]);
    expect(wedges(score.autoMarks)).toHaveLength(0);
  });

  it('writes nothing when every note is equally loud (a file without dynamics)', () => {
    const song = loudnessSong(12, () => 0.63);
    expect(buildSheet(song, 'hard', DYN).autoMarks).toBeUndefined();
  });

  it('writes one mark for uneven but steady playing', () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const song = loudnessSong(32, () => 0.6 + (rnd() - 0.5) * 0.25);
    const d = dyns(buildSheet(song, 'hard', DYN).autoMarks);
    expect(d).toHaveLength(1);
    expect(d[0].value).toBe('mf');
  });

  it('is display only: velocities and the arrangement marks are unchanged', () => {
    const song = loudnessSong(16, (b) => (b < 8 ? 0.76 : 0.4));
    const before = song.arrangements.hard.notes.map((n) => n.vel);
    const score = buildSheet(song, 'hard', DYN);
    expect(score.autoMarks?.length).toBeGreaterThan(0);
    expect(song.arrangements.hard.notes.map((n) => n.vel)).toEqual(before);
    expect(song.arrangements.hard.marks).toBeUndefined();
    expect(score.marks).toBeUndefined();
    // off: nothing
    expect(buildSheet(song, 'hard', OFF).autoMarks).toBeUndefined();
  });

  it('is written to MusicXML (dynamics and hairpins)', () => {
    const song = loudnessSong(16, (b) => (b < 4 ? 0.4 : b < 8 ? 0.4 + ((b - 3) * 0.35) / 5 : 0.75));
    const xml = songMusicXml(song, 'hard', DYN);
    expect(xml).toContain('<dynamics><p/></dynamics>');
    expect(xml).toContain('<dynamics><f/></dynamics>');
    expect(xml).toContain('<wedge type="crescendo"');
    expect(xml).toContain('<wedge type="stop"');
  });

  it('drops inferred marks near marks written on the sheet', () => {
    const song = loudnessSong(16, (b) => (b < 8 ? 0.76 : 0.4));
    const score = buildSheet(song, 'hard', OFF);
    const user: SheetMark[] = [{ id: 'u1', kind: 'dyn', pos: 9 * BAR, staff: 0, value: 'pp' }];
    const auto = autoDynamics(score, song.arrangements.hard.notes, user);
    expect(dyns(auto).map((m) => m.value)).toEqual(['f']);
  });

  it('splits bar levels into level stretches and ramps', () => {
    const x = [0.4, 0.4, 0.4, 0.4, 0.5, 0.6, 0.7, 0.8, 0.8, 0.8, 0.8, 0.8];
    const segs = segmentLevels(x, x.map(() => 1));
    expect(segs.map((s) => s.ramp)).toEqual([false, true, false]);
    expect(segs[1].a).toBeLessThanOrEqual(4);
    expect(segs[1].b).toBeGreaterThanOrEqual(7);
    expect(segs[0].mean).toBeCloseTo(0.4);
    expect(segs[2].mean).toBeCloseTo(0.8);
  });
});

/** One chord per bar: left-hand bass (half notes) and right-hand triads (quarters). */
function chordSong(chords: { bass: number; rh: number[] }[]): Song {
  return midiSong(120, (add) => {
    chords.forEach((c, bar) => {
      const t0 = bar * 4 * Q;
      for (let i = 0; i < 2; i++) add(1, c.bass, t0 + i * 2 * Q, 2 * Q * 0.95);
      for (let i = 0; i < 4; i++) for (const m of c.rh) add(0, m, t0 + i * Q, Q * 0.9);
    });
  });
}

describe('chord symbols', () => {
  it('spells roots with the key signature', () => {
    const name = (pc: number, fifths: number, minor = false) => {
      const r = spellRoot(pc, fifths, minor);
      return r.step + (r.alter < 0 ? 'b' : r.alter > 0 ? '#' : '');
    };
    expect(name(10, -1)).toBe('Bb'); // F major
    expect(name(6, 0)).toBe('F#'); // D/F♯ territory in C
    expect(name(8, 0)).toBe('Ab'); // ♭VI in C
    expect(name(8, 0, true)).toBe('G#'); // G♯m in C
    expect(name(10, 6, true)).toBe('A#'); // A♯m in F♯ major
    expect(name(1, -3)).toBe('Db'); // E♭ major's IV
  });

  it('names triads, 7ths and inversions, only where the chord changes', () => {
    const song = chordSong([
      { bass: 48, rh: [64, 67, 72] }, // C
      { bass: 48, rh: [64, 67, 72] }, // C again: no new symbol
      { bass: 47, rh: [62, 67, 74] }, // G/B
      { bass: 45, rh: [64, 69, 72] }, // Am
      { bass: 41, rh: [65, 69, 72] }, // F
      { bass: 43, rh: [65, 71, 74] }, // G7 (G B D F)
      { bass: 48, rh: [64, 67, 72] }, // C
      { bass: 46, rh: [62, 65, 70] }, // B♭
      { bass: 52, rh: [64, 67, 72] }, // C/E
    ]);
    const score = buildSheet(song, 'hard', { ...OFF, chords: true });
    expect(score.harmonies!.map(harmonyText)).toEqual(['C', 'G/B', 'Am', 'F', 'G7', 'C', 'B♭', 'C/E']);
    expect(score.harmonies![1].pos).toBe(2 * BAR);
    const xml = songMusicXml(song, 'hard', { ...OFF, chords: true });
    expect(xml).toContain('<harmony print-frame="no"><root><root-step>G</root-step></root><kind text="">major</kind><bass><bass-step>B</bass-step></bass><staff>1</staff></harmony>');
    expect(xml).toContain('<root-step>B</root-step><root-alter>-1</root-alter>');
    expect(xml).toContain('<kind text="7">dominant</kind>');
    // off by default
    expect(buildSheet(song, 'hard', OFF).harmonies).toBeUndefined();
    expect(songMusicXml(song, 'hard', OFF)).not.toContain('<harmony');
  });
});

describe('pedal marks from the playback pedal', () => {
  it('writes the arrangement pedal only when the option is on', () => {
    const base = loudnessSong(4, () => 0.6);
    const song: Song = { ...base, arrangements: { ...base.arrangements, hard: { ...base.arrangements.hard, pedal: [{ start: 0, end: 1.9 }, { start: 2, end: 3.9 }] } } };
    expect(song.arrangements.hard.showPedal).toBeUndefined();
    expect(buildSheet(song, 'hard', OFF).pedals).toBeUndefined();
    const on = buildSheet(song, 'hard', { ...OFF, pedal: true });
    expect(on.pedals).toEqual([
      { on: 0, off: 45 },
      { on: 48, off: 93 },
    ]);
    const xml = songMusicXml(song, 'hard', { ...OFF, pedal: true });
    expect(xml).toContain('<pedal type="start"');
    expect(xml).toContain('<pedal type="stop"');
    // nothing to write without pedal
    expect(buildSheet(base, 'hard', { ...OFF, pedal: true }).pedals).toBeUndefined();
  });
});
