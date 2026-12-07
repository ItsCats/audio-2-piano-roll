// Hard as a piano cover for songs arranged from a whole band (music/cover.ts): the tune and the band's
// figures in a tidied right hand, a steady broken-chord left hand following the band's chords.
import { describe, expect, it } from 'vitest';
import { generateArrangement, generateCover } from '../../src/lib/music/difficulty';
import { chordWindows, findChords } from '../../src/lib/music/cover';
import { regularBeats } from '../../src/lib/music/beats';
import { arrangementOptions } from '../../src/lib/songs';
import type { Note, TempoInfo, TranscriptionInfo } from '../../src/lib/music/types';

let id = 0;
const n = (midi: number, start: number, dur: number, hand: 'L' | 'R', vel = 0.6): Note => ({ id: ++id, midi, start, dur, vel, hand });

// 100 BPM 4/4, one chord per half bar (1.2 s): C, G, Am, F, twice
const tempo: TempoInfo = { bpm: 100, beats: regularBeats(100, 0, 20), beatsPerBar: 4, downbeatIndex: 0, confidence: 0.9, source: 'estimated' };
const CHORDS: [number, number[]][] = [
  [36, [60, 64, 67]],
  [43, [59, 62, 67]],
  [45, [60, 64, 69]],
  [41, [60, 65, 69]],
];
const band: Note[] = [];
const tune: Note[] = [];
for (let k = 0; k < 8; k++) {
  const t = k * 1.2;
  const [bass, pad] = CHORDS[k % 4];
  // bass in octaves, a held pad, a strummed chord on every beat: a band's thick texture
  band.push(n(bass - 12, t, 1.2, 'L'), n(bass, t, 1.2, 'L'));
  for (const p of pad) band.push(n(p, t, 1.2, 'R', 0.4));
  for (const b of [0, 0.6]) for (const p of pad) band.push(n(p, t + b, 0.3, 'R', 0.45));
  // the tune: four quarter notes above it, loud
  for (let q = 0; q < 2; q++) tune.push(n([79, 76, 77, 74][(k + q) % 4], t + q * 0.6, 0.55, 'R', 0.9));
}
const song = [...band, ...tune];

const heldAtOnce = (notes: Note[], hand: 'L' | 'R') => {
  const h = notes.filter((x) => x.hand === hand);
  let worst = 0;
  for (const a of h) worst = Math.max(worst, h.filter((b) => b.start <= a.start + 0.01 && b.start + b.dur > a.start + 0.02).length);
  return worst;
};

describe('piano cover', () => {
  it('finds the band chords every half bar', () => {
    const chords = findChords(band, chordWindows(tempo, 9.6), undefined);
    expect(chords.map((c) => (c ? `${c.root}:${c.third}` : '-'))).toEqual(['0:4', '7:4', '9:3', '5:4', '0:4', '7:4', '9:3', '5:4']);
  });

  it('keeps the tune on top of a tidy right hand over a broken-chord left hand', () => {
    const cover = generateCover(song, tempo, 9.6);
    const rh = cover.filter((x) => x.hand === 'R');
    const lh = cover.filter((x) => x.hand === 'L');
    // every tune note is there, as loud as it was (the transcription's dynamics stay)
    for (const t of tune) expect(rh.some((x) => Math.abs(x.start - t.start) < 0.05 && x.midi === t.midi && x.vel === t.vel)).toBe(true);
    // fewer notes than the band, at most three per strike and three held at once in a hand
    expect(cover.length).toBeLessThan(song.length * 0.85);
    const perStrike = new Map<number, number>();
    for (const x of rh) perStrike.set(Math.round(x.start * 50), (perStrike.get(Math.round(x.start * 50)) ?? 0) + 1);
    expect(Math.max(...perStrike.values())).toBeLessThanOrEqual(3);
    expect(heldAtOnce(cover, 'R')).toBeLessThanOrEqual(3);
    expect(heldAtOnce(cover, 'L')).toBeLessThanOrEqual(3);
    // the right hand stays above the left
    expect(Math.min(...rh.map((x) => x.midi))).toBeGreaterThan(Math.max(...lh.map((x) => x.midi)) - 12);
    // the left hand starts each chord on its root, in the bass register
    for (let k = 0; k < 8; k++) {
      const first = lh.filter((x) => Math.abs(x.start - k * 1.2) < 0.02).sort((a, b) => a.midi - b.midi)[0];
      expect(first.midi % 12).toBe(CHORDS[k % 4][0] % 12);
      expect(first.midi).toBeGreaterThanOrEqual(38);
      expect(first.midi).toBeLessThanOrEqual(50);
    }
    // a steady 8th-note pattern: 4 strikes per half bar at 100 BPM
    expect(new Set(lh.map((x) => Math.round(x.start * 50))).size).toBe(32);
  });

  it('plays soft chords where the tune rests', () => {
    // the tune stops after the first two bars; the band goes on
    const early = tune.filter((x) => x.start < 4.8);
    const cover = generateCover([...band.filter((x) => x.hand === 'L'), ...early], tempo, 9.6);
    const late = cover.filter((x) => x.hand === 'R' && x.start >= 4.8);
    expect(late.length).toBeGreaterThan(0);
    for (const x of late) {
      const [, pad] = CHORDS[Math.floor(x.start / 1.2 + 0.01) % 4];
      expect(pad.map((m) => m % 12)).toContain(x.midi % 12);
      expect(x.vel).toBeLessThan(0.9);
    }
  });

  it('is Hard only for whole-song songs set to piano cover', () => {
    const info: TranscriptionInfo = { method: 'basic-pitch', estimated: true, warnings: [], bandModel: { v: 1, status: 'ok' } };
    expect(arrangementOptions({ transcription: info, pianoCover: true }).cover).toBe(true);
    expect(arrangementOptions({ transcription: info }).cover).toBeUndefined();
    expect(arrangementOptions({ transcription: { ...info, bandModel: undefined }, pianoCover: true }).cover).toBeUndefined();
    const hard = generateArrangement('hard', song, [], tempo, 9.6, { cover: true, handLimits: true });
    expect(hard.notes.length).toBe(generateCover(song, tempo, 9.6).length);
  });

  it('copes with no notes', () => {
    expect(generateCover([], tempo, 0)).toEqual([]);
  });
});
