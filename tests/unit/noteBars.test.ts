import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { noteBars } from '../../src/lib/sheet/barnet/noteBars';
import { offBeatFix, playedTempo, tempoFromBars } from '../../src/lib/sheet/barnet/index';
import type { BarResult } from '../../src/lib/sheet/barnet/decode';
import type { TempoInfo } from '../../src/lib/music/types';
import { BLIP_SECONDS, parseMidi } from '../../src/lib/music/midi';

const require = createRequire(import.meta.url);
const { Midi } = require('@tonejs/midi');

type N = { midi: number; start: number; dur: number; vel: number; hand: 'L' | 'R' };

/**
 * A made-up syncopated piece in 4/4: the left hand on the "and" more than on the beat (8th positions
 * 1 2 3 4 short, 5 and 7 long; bar 1 also on 1), a right hand on the off-beats from bar 5, the tempo
 * drifting ±6% around 160 BPM, timing noise up to ±15 ms. Returns the notes and the true bar starts.
 */
function syncopated(bars = 32, seed = 1, jitter = 0.015): { notes: N[]; downs: number[] } {
  let s = seed;
  const r = () => ((s = (s * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  const beatT = [1];
  for (let b = 0; b < bars * 4 + 8; b++) beatT.push(beatT[b] + 60 / (160 * (1 + 0.06 * Math.sin((b / 29) * 2 * Math.PI + seed))));
  const at = (beat: number) => {
    const i = Math.floor(beat);
    return beatT[i] + (beat - i) * (beatT[i + 1] - beatT[i]);
  };
  const notes: N[] = [];
  const add = (beat: number, len: number, midi: number, hand: 'L' | 'R') =>
    notes.push({ midi, start: at(beat) + (beat === 0 ? 0 : (r() * 2 - 1) * jitter), dur: at(beat + len) - at(beat) - 0.03, vel: 0.5 + 0.3 * r(), hand });
  const roots = [36, 41, 43, 36];
  for (let b = 0; b < bars; b++) {
    const root = roots[b % 4];
    const x = b * 4;
    if (b === 0) add(0, 0.5, root, 'L');
    [root + 7, root + 12, root, root + 7].forEach((m, k) => add(x + 0.5 + 0.5 * k, 0.5, m, 'L'));
    add(x + 2.5, 1, root + 12, 'L');
    add(x + 3.5, 1, root, 'L');
    if (b >= 4) {
      add(x + 1.5, 1, 76, 'R');
      add(x + 2, 1, 79, 'R');
      add(x + 3.5, 1.5, 77, 'R');
    }
  }
  return { notes, downs: Array.from({ length: bars }, (_, b) => at(b * 4)) };
}

const near = (xs: number[], t: number) => Math.min(...xs.map((x) => Math.abs(x - t)));

/** The model's mistake: beats on the off-beats (half a beat late), bars a beat and a half early. */
function offBeatResult(downs: number[]): BarResult {
  const beats: number[] = [downs[0] - (0.5 * (downs[1] - downs[0])) / 4];
  for (let b = 0; b + 1 < downs.length; b++) for (let q = 0; q < 4; q++) beats.push(downs[b] + ((q + 0.5) * (downs[b + 1] - downs[b])) / 4);
  return { beats, downs: beats.map((_, i) => i).filter((i) => i % 4 === 3), beatsPerBar: 4, compound: false, first: 0, pickup: false };
}
const asTempo = (r: BarResult): TempoInfo => ({ bpm: 160, beats: r.beats, beatsPerBar: 4, beatUnit: 4, downbeatIndex: r.downs[0], confidence: 0.8, source: 'manual' });

describe('bars from the notes (noteBars)', () => {
  it('follows a syncopated left hand through tempo drift and timing noise', () => {
    for (const seed of [1, 2, 3]) {
      const { notes, downs } = syncopated(32, seed);
      const bars = noteBars(notes, 60 / 160 / 2, 4)!;
      expect(bars).not.toBeNull();
      expect(bars[0]).toBeCloseTo(downs[0], 2);
      for (const d of downs) expect(near(bars, d)).toBeLessThan(0.05);
    }
  });

  it('gives up without a left hand to follow', () => {
    const { notes } = syncopated(16);
    expect(noteBars(notes.map((n) => ({ ...n, hand: 'R' as const })), 60 / 160 / 2, 4)).toBeNull();
    expect(noteBars(notes.slice(0, 10), 60 / 160 / 2, 4)).toBeNull();
  });
});

describe('off-beat fix of the barline model', () => {
  it('replaces bars built on the off-beats', () => {
    const { notes, downs } = syncopated(32, 4);
    const r = offBeatResult(downs);
    const fixed = offBeatFix(r, asTempo(r), notes, notes[0].start)!;
    expect(fixed).toBeDefined();
    expect(fixed.downbeatIndex).toBe(0);
    expect(fixed.beatsPerBar).toBe(4);
    const fd = fixed.beats.filter((_, i) => i % 4 === 0);
    for (const d of downs) expect(near(fd, d)).toBeLessThan(0.05);
    expect(fixed.bpm).toBeGreaterThan(150);
    expect(fixed.bpm).toBeLessThan(170);
  });

  it('keeps bars on the real beats, pickups and compound time', () => {
    const { notes, downs } = syncopated(32, 5);
    const beats: number[] = [];
    for (let b = 0; b + 1 < downs.length; b++) for (let q = 0; q < 4; q++) beats.push(downs[b] + (q * (downs[b + 1] - downs[b])) / 4);
    const right: BarResult = { beats, downs: [0, 4, 8], beatsPerBar: 4, compound: false, first: 0, pickup: false };
    expect(offBeatFix(right, asTempo(right), notes, notes[0].start)).toBeUndefined();
    const r = offBeatResult(downs);
    expect(offBeatFix({ ...r, pickup: true }, asTempo(r), notes, notes[0].start)).toBeUndefined();
    expect(offBeatFix({ ...r, compound: true }, asTempo(r), notes, notes[0].start)).toBeUndefined();
  });
});

describe('the tempo a played-in MIDI file is written in', () => {
  const beats = Array.from({ length: 33 }, (_, i) => 1 + 0.5 * i);
  const steady: BarResult = { beats, downs: [0, 4, 8], beatsPerBar: 4, compound: false, first: 0, pickup: false };
  const free: TempoInfo = { bpm: 100, beats: beats.map((t) => t * 1.2), beatsPerBar: 3, beatUnit: 4, downbeatIndex: 2, confidence: 0.9, source: 'estimated', heard: true };
  const notes = beats.map((start) => ({ midi: 48, start, dur: 0.4, vel: 0.6, hand: 'L' as const }));

  it('the free-tempo bars, locked like bars set by hand', () => {
    const t = playedTempo({ result: steady, tempo: free }, notes, 1)!;
    expect(t).toMatchObject({ beatsPerBar: 3, downbeatIndex: 2, source: 'manual' });
    expect(t.beats).toEqual(free.beats);
    expect('heard' in t).toBe(false);
    expect(playedTempo({ result: null, tempo: free }, notes, 1)!.beatsPerBar).toBe(3);
  });

  it('without them the steady bars, without either nothing', () => {
    expect(playedTempo({ result: steady }, notes, 1)).toEqual(tempoFromBars(steady, 1));
    expect(playedTempo({ result: null }, notes, 1)).toBeUndefined();
  });

  it('counted on the off-beats: the bars from the notes win', () => {
    const { notes: played, downs } = syncopated(32, 4);
    const r = offBeatResult(downs);
    const t = playedTempo({ result: r, tempo: free }, played, played[0].start)!;
    const fd = t.beats.filter((_, i) => i % t.beatsPerBar === t.downbeatIndex);
    for (const d of downs) expect(near(fd, d)).toBeLessThan(0.05);
  });
});

describe('MIDI key brushes', () => {
  it('lists notes shorter than 25 ms as blips', () => {
    const midi = new Midi();
    midi.header.setTempo(120);
    midi.header.update();
    const t = midi.addTrack();
    t.addNote({ midi: 60, time: 0, duration: 0.5, velocity: 0.7 });
    t.addNote({ midi: 63, time: 0.2, duration: 0.01, velocity: 0.5 });
    t.addNote({ midi: 64, time: 0.5, duration: 0.04, velocity: 0.5 });
    const bytes: Uint8Array = midi.toArray();
    const p = parseMidi(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
    expect(BLIP_SECONDS).toBe(0.025);
    expect(p.blips?.map((id) => p.notes.find((n) => n.id === id)?.midi)).toEqual([63]);
  });
});
