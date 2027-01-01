/** Easy and Medium (music/difficulty.ts, levelShape.ts, tuneNet.ts): still the song, and easier to play. */
import { describe, expect, it } from 'vitest';
import { generateAllArrangements, generateEasy, generateMedium } from '../../src/lib/music/difficulty';
import { fitTune, ringingBass, withPartners } from '../../src/lib/music/levelShape';
import { netLine, tuneScores } from '../../src/lib/music/tuneNet';
import { trackedTempo } from '../../src/lib/sheet/grid';
import { regularBeats } from '../../src/lib/music/beats';
import { demoSong } from '../../src/lib/songs';
import type { Note, TempoInfo } from '../../src/lib/music/types';

let id = 1;
const n = (midi: number, start: number, dur: number, hand: 'L' | 'R' = 'R', vel = 0.7): Note => ({ id: id++, midi, start, dur, vel, hand });
const tempo = (bpm: number, seconds: number, more: Partial<TempoInfo> = {}): TempoInfo => ({ bpm, confidence: 0.9, beats: regularBeats(bpm, 0, seconds), beatsPerBar: 4, downbeatIndex: 0, source: 'midi', ...more });
const hand = (notes: Note[], h: 'L' | 'R') => notes.filter((x) => x.hand === h).sort((a, b) => a.start - b.start || a.midi - b.midi);
/** the strikes of one hand: [time, lowest note, highest note, how many] */
const strikes = (notes: Note[], h: 'L' | 'R') => {
  const out: [number, number, number, number][] = [];
  for (const x of hand(notes, h)) {
    const last = out[out.length - 1];
    if (last && x.start - last[0] < 0.035) [last[1], last[2], last[3]] = [Math.min(last[1], x.midi), Math.max(last[2], x.midi), last[3] + 1];
    else out.push([x.start, x.midi, x.midi, 1]);
  }
  return out;
};

describe('the tune in easy rhythm', () => {
  const t = tempo(60, 20);
  const fit = (line: Note[]) => fitTune(line, t, 2).map((x) => [x.slot, x.n.midi]);
  it('a dotted rhythm keeps its notes: the last 16th goes to the free 8th before it', () => {
    expect(fit([n(60, 0, 0.7), n(62, 0.75, 0.2), n(64, 1, 0.9)])).toEqual([[0, 60], [1, 62], [2, 64]]);
  });
  it('of four 16ths the two on the 8ths stay, also when the others are louder', () => {
    expect(fit([n(60, 0, 0.24, 'R', 0.6), n(62, 0.25, 0.24, 'R', 0.8), n(64, 0.5, 0.24, 'R', 0.6), n(65, 0.75, 0.24, 'R', 0.8), n(67, 1, 1)])).toHaveLength(3);
    expect(fit([n(60, 0, 0.24, 'R', 0.6), n(62, 0.25, 0.24, 'R', 0.8), n(64, 0.5, 0.24, 'R', 0.6), n(65, 0.75, 0.24, 'R', 0.8), n(67, 1, 1)])[0]).toEqual([0, 60]);
  });
  it('notes too fast for a beginner are thinned out', () => {
    const fast = tempo(200, 10);
    const line = Array.from({ length: 32 }, (_, i) => n(60 + (i % 8), i * 0.15, 0.14));
    const kept = fitTune(line, fast, 2);
    expect(kept.length).toBeLessThanOrEqual(18);
    for (let i = 1; i < kept.length; i++) expect((kept[i].slot - kept[i - 1].slot) * 0.15).toBeGreaterThan(0.19);
  });
  it('nothing in, nothing out', () => expect(fitTune([], t, 2)).toEqual([]));
});

describe('Easy', () => {
  // C and G7 bars: broken chords under a tune, 100 to the minute
  const beat = 0.6;
  const song = (): Note[] => {
    const out: Note[] = [];
    [[48, 52, 55], [43, 47, 53], [48, 52, 55], [48, 52, 55]].forEach((c, b) => {
      for (let i = 0; i < 8; i++) out.push(n(c[[0, 1, 2, 1][i % 4]], (b * 4 + i / 2) * beat, beat * 0.5, 'L', 0.5));
      [72, 74, 76, 79].forEach((m, i) => out.push(n(m, (b * 4 + i) * beat, beat * 0.95, 'R', 0.8)));
    });
    return out;
  };
  const t = tempo(100, 12);
  const easy = generateEasy(song(), t, 16 * beat);
  it('the right hand is the tune, one note at a time', () => {
    expect(hand(easy, 'R').map((x) => x.midi)).toEqual([72, 74, 76, 79, 72, 74, 76, 79, 72, 74, 76, 79, 72, 74, 76, 79]);
  });
  it('the left hand holds the bass with one more note of the chord, within a fifth, and plays it again every bar', () => {
    const s = strikes(easy, 'L');
    for (const [at, low, high, count] of s) {
      expect(count).toBeLessThanOrEqual(2);
      expect(high - low).toBeLessThanOrEqual(7);
      const g7 = at > 4 * beat - 0.05 && at < 8 * beat - 0.05;
      for (const m of [low, high]) expect(g7 ? [7, 11, 2, 5] : [0, 4, 7]).toContain(m % 12);
    }
    for (let b = 0; b < 4; b++) expect(s.some(([at]) => Math.abs(at - b * 4 * beat) < 0.05)).toBe(true);
    expect(s.some((x) => x[3] === 2)).toBe(true);
  });
  it('the low note of a broken chord is held under it, a walking bass walks on', () => {
    const walk = [48, 50, 52, 53, 55, 53, 52, 50].map((m, i) => n(m, i * beat, beat * 0.9, 'L'));
    for (const x of ringingBass(walk, t)) expect(x.dur).toBeLessThanOrEqual(beat);
    const broken = [48, 55, 60, 55, 53, 57, 60, 57].map((m, i) => n(m, (i * beat) / 2, beat * 0.45, 'L'));
    const rung = ringingBass(broken, t);
    expect(rung[0].start + rung[0].dur).toBeCloseTo(2 * beat, 1);
    expect(rung[4].start + rung[4].dur).toBeCloseTo(4 * beat, 1);
    expect(strikes(generateEasy([...broken, n(76, 0, 2), n(77, 1.2, 1.2)], t, 2.4), 'L').map((x) => x[1])).toEqual([48, 53]);
  });
  it('two single lines stay two single lines (no note is made up)', () => {
    const two = [0, 1, 2, 3, 4, 5, 6, 7].flatMap((i) => [n(72 + (i % 3), i * beat, beat * 0.9), n([48, 50, 52, 53, 55, 53, 52, 50][i], i * beat, beat * 0.9, 'L')]);
    const e = generateEasy(two, t, 8 * beat);
    expect(e.length).toBeLessThanOrEqual(two.length);
    expect(strikes(e, 'L').every((x) => x[3] === 1)).toBe(true);
  });
  it('the second note is only one the music plays', () => {
    const bass = [n(48, 0, 2, 'L')];
    expect(withPartners(bass, [...bass, n(72, 0, 2), n(67, 0, 2), n(67, 1, 1)], [n(72, 0, 2)]).map((x) => x.midi)).toEqual([48, 55]);
    expect(withPartners(bass, [...bass, n(72, 0, 2), n(60, 1, 1), n(60, 0, 1)], [n(72, 0, 2)]).map((x) => x.midi)).toEqual([48]);
  });
});

describe('Medium', () => {
  it('a waltz: the left hand takes the chord the right can’t reach, the bass rings on under the pedal', () => {
    const t = tempo(60, 16, { beatsPerBar: 3 });
    const notes: Note[] = [];
    for (let b = 0; b < 4; b++) {
      notes.push(n(b % 2 ? 38 : 43, b * 3, 3, 'L'));
      for (const m of b % 2 ? [57, 61, 66] : [59, 62, 66]) notes.push(n(m, b * 3 + 1, 2, 'R', 0.5));
      notes.push(n(78, b * 3 + 1, 1), n(81, b * 3 + 2, 1));
    }
    const a = generateAllArrangements(notes, [], t, 12, { handsFromScore: true }).medium;
    const s = strikes(a.notes, 'L');
    expect(s[0].slice(1)).toEqual([43, 43, 1]);
    expect(s[1][0]).toBeCloseTo(1, 1);
    expect(s[1][3]).toBeGreaterThanOrEqual(2);
    expect(s[1][2]).toBeLessThanOrEqual(66);
    expect(a.pedal.length).toBe(4);
    expect(a.pedal[0]).toEqual({ start: 0, end: expect.closeTo(2.97, 1) });
    for (let b = 0; b < 4; b++) expect(hand(a.notes, 'R').filter((x) => x.midi >= 78 && x.start >= b * 3 - 0.01 && x.start < b * 3 + 3).map((x) => x.midi)).toEqual([78, 81]);
  });
  it('no quick left-hand leaps of more than an octave', () => {
    const t = tempo(140, 20);
    const beat = 60 / 140;
    const stride: Note[] = [];
    for (let i = 0; i < 32; i++) {
      if (i % 2) stride.push(n(60, i * beat, 0.3, 'L', 0.5), n(64, i * beat, 0.3, 'L', 0.5));
      else stride.push(n(i % 4 ? 31 : 36, i * beat, 0.35, 'L'));
      stride.push(n(76 + (i % 3), i * beat, 0.4));
    }
    const s = strikes(generateMedium(stride, t), 'L');
    expect(s.length).toBeGreaterThan(20);
    for (let i = 1; i < s.length; i++) expect(Math.abs(s[i][1] - s[i - 1][1])).toBeLessThanOrEqual(12);
  });
  it('an ornament never takes the place of the note it decorates', () => {
    const t = tempo(100, 12);
    const notes = [0, 1, 2, 3, 4, 5, 6, 7].flatMap((i) => [n(77, i * 0.6 - 0.066 + 0.6, 0.06), n(76 - (i % 3), (i + 1) * 0.6, 0.5), n(48, (i + 1) * 0.6, 0.5, 'L')]);
    const rh = hand(generateMedium(notes, t), 'R');
    for (let i = 0; i < 8; i++) expect(rh.some((x) => x.midi === 76 - (i % 3) && Math.abs(x.start - (i + 1) * 0.6) < 0.05)).toBe(true);
  });
  it('the demo: Easy has fewer notes than Medium, Medium fewer than Hard', () => {
    const a = demoSong().arrangements;
    expect(a.easy.notes.length).toBeLessThan(a.medium.notes.length * 0.8);
    expect(a.medium.notes.length).toBeLessThan(a.hard.notes.length * 0.95);
  });
});

describe('the tune finder', () => {
  // a sung tune in the middle, piano chords above and below it
  const tune = [67, 69, 71, 72, 71, 69, 67, 64, 65, 67, 69, 67, 65, 64, 62, 60];
  const notes: Note[] = [];
  const at = (i: number) => i * 0.5;
  tune.forEach((m, i) => notes.push(n(m, at(i), 0.45, 'R', 0.75)));
  for (let b = 0; b < 4; b++) for (const m of [48, 55, 76, 79]) notes.push(n(m, b * 2, 1.9, m < 60 ? 'L' : 'R', 0.6));
  it('follows the moving line, not the held chord above it', () => {
    const line = netLine(notes);
    const right = line.filter((x) => tune.some((m, i) => m === x.midi && Math.abs(at(i) - x.start) < 0.01)).length;
    expect(right).toBeGreaterThanOrEqual(13);
    expect(right / line.length).toBeGreaterThan(0.85);
  });
  it('damaged notes (no real time) never stop it', () => {
    const bad = [...notes, { ...n(60, NaN, 1) }, { ...n(61, 1, NaN) }];
    expect(netLine(bad).length).toBe(netLine(notes).length);
    // (a song of only such notes opens, empty)
    expect(generateAllArrangements([n(60, NaN, NaN), n(64, NaN, 1)], [], tempo(100, 4), 3).easy.notes).toEqual([]);
  }, 3000);
  it('gives every note a score, whatever the order they come in', () => {
    const a = tuneScores(notes);
    const b = tuneScores([...notes].reverse());
    expect(a.size).toBe(notes.length);
    for (const [k, v] of a) expect(b.get(k)).toBeCloseTo(v, 4);
    expect(tuneScores([]).size).toBe(0);
    expect(netLine([])).toEqual([]);
  });
});

describe('a MIDI file begun off the count', () => {
  const beat = 60 / 90;
  const piece = (late: number) => Array.from({ length: 64 }, (_, i) => [n(72 + (i % 5), late + i * beat * 0.5, 0.3), ...(i % 2 ? [] : [n(48, late + i * beat * 0.5, 0.6, 'L')])]).flat();
  it('gets its beats where the playing is, at the file’s own speed', () => {
    for (const late of [0.11, 0.2, 0.43]) {
      const t = trackedTempo(tempo(90, 30), piece(late), 24);
      expect(t.bpm).toBe(90);
      const off = t.beats.slice(2, 30).map((b) => (((b - late) / beat) % 1 + 1) % 1);
      for (const x of off) expect(Math.min(x, 1 - x)).toBeLessThan(0.03);
    }
  });
  it('a file on its beats is left alone', () => {
    const t = tempo(90, 30);
    expect(trackedTempo(t, piece(0), 24)).toBe(t);
    expect(trackedTempo(t, piece(beat * 2), 24)).toBe(t);
  });
});
