// One-tap rhythm fixes for every song made from audio (music/tempoFix.ts, the Notes tab's "Fix the
// rhythm"): Tempo ×2 / ÷2, the time signature (4/4, 3/4, 6/8, 2/2), bar lines a beat earlier or later and
// "Beat 1 is here"; the levels, the sheet music and the MIDI export follow the new grid.
import { describe, expect, it } from 'vitest';
import { regularBeats } from '../../src/lib/music/beats';
import { audioMeterOf, doubleTempo, gridTempoText, halveTempo, quarterGrid, setDownbeatAt, shiftBarlines, withMeter } from '../../src/lib/music/tempoFix';
import { arrangementOptions, buildSong, withTempo } from '../../src/lib/songs';
import { buildSheet, toMusicXml } from '../../src/lib/sheet';
import { exportMidi } from '../../src/lib/music/midi';
import { Midi } from '@tonejs/midi';
import type { Note, Song, TempoInfo, TranscriptionInfo } from '../../src/lib/music/types';

let id = 0;
const n = (midi: number, start: number, dur: number, hand: 'L' | 'R', vel = 0.6): Note => ({ id: ++id, midi, start, dur, vel, hand });

/** Bar-line times of a grid (every downbeat on its beats). */
function barTimes(t: TempoInfo): number[] {
  const out: number[] = [];
  for (let i = t.downbeatIndex; i < t.beats.length; i += t.beatsPerBar) out.push(Math.round(t.beats[i] * 1000) / 1000);
  return out;
}
const near = (a: number[], b: number[]) => {
  const k = Math.min(a.length, b.length) - 1; // the last bar may differ by the beat added at the end
  expect(k).toBeGreaterThan(2);
  for (let i = 0; i < k; i++) expect(a[i]).toBeCloseTo(b[i], 3);
};

// 100 BPM, quarter = 0.6 s, the first downbeat on beat 1 (beat 0 is a pickup)
const est = (bpb: number, bpm = 100): TempoInfo => ({ bpm, beats: regularBeats(bpm, 0.3, 40), beatsPerBar: bpb, downbeatIndex: 1, confidence: 0.4, source: 'estimated' });

describe('time signature', () => {
  it('3/4 ↔ 6/8 keeps every bar line; 6/8 counts eighth notes, in two groups of three', () => {
    const t = est(3);
    const six = withMeter(t, '6/8');
    expect(audioMeterOf(six)).toBe('6/8');
    expect(six.beatUnit).toBe(8);
    expect(six.beats.length).toBe(t.beats.length * 2);
    expect(six.bpm).toBeCloseTo(200, 0);
    near(barTimes(six), barTimes(t));
    expect(six.source).toBe('manual');
    // the tempo the grid was found with is kept (only the grouping changed)
    expect(six.confidence).toBe(t.confidence);
    expect(gridTempoText(six)).toBe('♩. = 66.7');
    const back = withMeter(six, '3/4');
    expect(back.beatUnit).toBe(4);
    expect(back.beats.slice(0, t.beats.length)).toEqual(t.beats.map((x) => Math.round(x * 10000) / 10000));
    near(barTimes(back), barTimes(t));
  });

  it('4/4 ↔ 2/2 keeps every bar line; 2/2 counts half notes', () => {
    const t = est(4);
    const cut = withMeter(t, '2/2');
    expect(audioMeterOf(cut)).toBe('2/2');
    expect(cut.bpm).toBeCloseTo(50, 0);
    expect(gridTempoText(cut)).toBe('𝅗𝅥 = 50');
    near(barTimes(cut), barTimes(t));
    const back = withMeter(cut, '4/4');
    near(barTimes(back), barTimes(t));
    expect(back.beats[back.downbeatIndex]).toBeCloseTo(t.beats[t.downbeatIndex], 4);
  });

  it('4/4 → 3/4 keeps beat 1 and makes the bars three beats long', () => {
    const t = est(4);
    const w = withMeter(t, '3/4');
    expect(w.beats).toEqual(t.beats);
    expect(w.beats[w.downbeatIndex]).toBe(t.beats[t.downbeatIndex]);
    const bars = barTimes(w);
    expect(bars[1] - bars[0]).toBeCloseTo(1.8, 3);
  });

  it('counts the grid in quarter notes for the levels', () => {
    const q6 = quarterGrid(withMeter(est(3), '6/8'));
    expect(q6.beatUnit).toBe(4);
    expect(q6.beatsPerBar).toBe(3);
    near(barTimes(q6), barTimes(est(3)));
    const q2 = quarterGrid(withMeter(est(4), '2/2'));
    expect(q2.beatsPerBar).toBe(4);
    near(barTimes(q2), barTimes(est(4)));
    const t = est(4);
    expect(quarterGrid(t)).toBe(t);
  });
});

describe('bar lines and speed', () => {
  it('moves every bar line one beat earlier or later; the beats stay', () => {
    const t = est(4);
    const later = shiftBarlines(t, 1);
    expect(later.beats).toEqual(t.beats);
    expect(later.beats[later.downbeatIndex]).toBeCloseTo(t.beats[t.downbeatIndex + 1], 6);
    const earlier = shiftBarlines(t, -1);
    expect(earlier.beats[earlier.downbeatIndex]).toBeCloseTo(t.beats[t.downbeatIndex - 1], 6);
    expect(shiftBarlines(earlier, -1).downbeatIndex).toBe(3);
    expect(later.confidence).toBe(t.confidence);
  });

  it('acts on the beats the sheet shows: a fast estimate written at half speed doubles to its own speed', () => {
    // the tracker's 200 BPM: the sheet writes every other beat (100 BPM)
    const fast: TempoInfo = { bpm: 200, beats: regularBeats(200, 0, 20), beatsPerBar: 4, downbeatIndex: 0, confidence: 0.5, source: 'estimated' };
    const d = doubleTempo(fast);
    expect(d.bpm).toBe(200);
    expect(d.beats.length).toBeCloseTo(fast.beats.length, -1);
    expect(halveTempo(fast).bpm).toBe(50);
    const s = shiftBarlines(fast, 1);
    expect(s.bpm).toBeCloseTo(100, 0);
    expect(s.beats[s.downbeatIndex]).toBeCloseTo(0.6, 3);
  });

  it('Beat 1 is here works in 6/8 too (the beat nearest the time starts a bar)', () => {
    const six = withMeter(est(3), '6/8');
    const b = setDownbeatAt(six, six.beats[7] + 0.02);
    expect(b.beats[b.downbeatIndex] === six.beats[7] || (b.downbeatIndex - 7) % 6 === 0).toBe(true);
  });
});

// a waltz-like piano piece: a bass on beat 1, chords on beats 2-3, eighth notes in the right hand
const Q = 0.6;
function piece(bars: number): Note[] {
  const out: Note[] = [];
  for (let b = 0; b < bars; b++) {
    const t = Q / 2 + Q + b * 3 * Q; // bar 1 starts at beat 1 (0.9 s)
    out.push(n(43 + (b % 2) * 5, t, 3 * Q - 0.05, 'L', 0.5), n(55, t + Q, Q * 0.9, 'L', 0.4), n(59, t + 2 * Q, Q * 0.9, 'L', 0.4));
    for (let e = 0; e < 6; e++) out.push(n([72, 74, 76, 77, 76, 74][e], t + (e * Q) / 2 + 0.012 * ((e % 3) - 1), Q / 2 - 0.03, 'R', 0.6));
  }
  return out;
}
const PIANO: TranscriptionInfo = { method: 'piano-specialist', estimated: true, warnings: [], pianoModel: 'normal' } as TranscriptionInfo;
const notes = piece(8);
const DUR = 0.9 + 8 * 3 * Q + 1;
const song0: Song = buildSong({ title: 'Waltz test', source: { kind: 'audio', fileName: 'x.mp3' } as Song['source'], notes, pedal: [], tempo: est(4), duration: DUR, transcription: PIANO, hasAudio: true, hasPosteriors: false });

describe('the song follows the new grid', () => {
  it('songs from audio count the levels in quarter notes; MIDI files keep their grid', () => {
    expect(arrangementOptions(song0).quarterGrid).toBe(true);
    expect(arrangementOptions({ transcription: { method: 'midi-file', estimated: false, warnings: [] } }).quarterGrid).toBeUndefined();
  });

  it('a solo piano song in 3/4 or 6/8 has the same Easy and Medium notes (eighth notes stay eighth notes)', () => {
    const three = withTempo(song0, withMeter(song0.tempo, '3/4'));
    const six = withTempo(song0, withMeter(song0.tempo, '6/8'));
    const sig = (s: Song, d: 'easy' | 'medium') => s.arrangements[d].notes.map((x) => `${x.midi}@${x.start.toFixed(3)}`).sort();
    expect(sig(six, 'easy')).toEqual(sig(three, 'easy'));
    expect(sig(six, 'medium')).toEqual(sig(three, 'medium'));
    // and 4/4 vs 2/2
    const four = withTempo(song0, withMeter(song0.tempo, '4/4'));
    const cut = withTempo(song0, withMeter(song0.tempo, '2/2'));
    expect(sig(cut, 'easy')).toEqual(sig(four, 'easy'));
  });

  it('the sheet music is written in the new time signature with the same bars', () => {
    const three = withTempo(song0, withMeter(song0.tempo, '3/4'));
    const six = withTempo(song0, withMeter(song0.tempo, '6/8'));
    const s3 = buildSheet(three, 'hard');
    const s6 = buildSheet(six, 'hard');
    expect(s6.measureCount).toBe(s3.measureCount);
    for (let m = 0; m < s3.measureCount; m++) expect(s6.measureStartTimes[m]).toBeCloseTo(s3.measureStartTimes[m], 2);
    const xml = toMusicXml(s6, { title: 'Waltz test' });
    expect(xml).toContain('<beats>6</beats><beat-type>8</beat-type>');
    // the right hand's eighth notes, not 16ths, and beamed in threes
    expect(xml).not.toContain('<type>16th</type>');
    expect(xml).toContain('<type>eighth</type>');
  });

  it('the MIDI export carries the new time signature and the same quarter-note tempo', () => {
    const six = withTempo(song0, withMeter(song0.tempo, '6/8'));
    const midi = new Midi(exportMidi(six.arrangements.hard.notes, [], six.tempo, 'x'));
    expect(midi.header.timeSignatures[0].timeSignature).toEqual([6, 8]);
    expect(midi.header.tempos[0].bpm).toBeCloseTo(100, 0);
  });

  it('Tempo ×2 on a solo piano song re-grids every level', () => {
    const d = withTempo(song0, doubleTempo(song0.tempo));
    expect(d.tempo.bpm).toBe(200);
    expect(d.arrangements.easy.notes.length).toBeGreaterThan(0);
    expect(d.sheet).toBeUndefined();
  });
});
