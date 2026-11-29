/**
 * Exporting a guitar part as MusicXML tab: read back by the app's own importer (every note on the
 * same string and fret, at the same time, with the tuning and capo) and by alphaTab's MusicXML reader
 * (another program: the file is valid tab for other software too).
 */
import { describe, expect, it } from 'vitest';
import * as at from '@coderline/alphatab/core';
import { guitarTabMusicXml } from '../../src/lib/guitar/tabMusicXml';
import { importMusicXml } from '../../src/lib/score';
import { readGuitarPro } from '../../src/lib/guitar/guitarPro';
import { guitarPartsFromScore } from '../../src/lib/guitar/importTab';
import type { GuitarPart } from '../../src/lib/guitar/types';
import type { TempoInfo } from '../../src/lib/music/types';

const SPB = 0.5; // 120 bpm
const tempo: TempoInfo = { bpm: 120, qpm: 120, beats: Array.from({ length: 40 }, (_, i) => i * SPB), beatsPerBar: 4, beatUnit: 4, downbeatIndex: 0, confidence: 1, source: 'manual' };
const TUNING = [64, 59, 55, 50, 45, 38]; // drop D
const CAPO = 2;
// (beat, length in beats, string, fret): a chord, eighths, a triplet, a note tied over the bar line
const NOTES: [number, number, number, number][] = [
  [0, 1, 6, 0], [0, 1, 5, 2], [0, 1, 4, 2],
  [1, 0.5, 3, 4], [1.5, 0.5, 2, 3],
  [2, 1 / 3, 1, 0], [2 + 1 / 3, 1 / 3, 1, 2], [2 + 2 / 3, 1 / 3, 1, 3],
  [3, 2, 2, 5],
  [5.5, 0.5, 3, 7],
  [6, 2, 4, 0],
];
const part: GuitarPart = {
  v: 1,
  id: 'p1',
  name: 'Lead & Rhythm',
  tuning: TUNING,
  capo: CAPO,
  source: { kind: 'tab-file', format: 'gp' },
  estimated: false,
  createdAt: 0,
  notes: NOTES.map(([b, l, s, f], i) => ({ id: i + 1, midi: TUNING[s - 1] + CAPO + f, start: b * SPB, dur: l * SPB * 0.98, vel: 0.8, string: s, fret: f })),
};
const song = { tempo, key: { tonic: 2, mode: 'major' as const, name: 'D major', fifths: 2 }, duration: 5 };

describe('guitar tab MusicXML export', () => {
  const xml = guitarTabMusicXml(song as never, part, { title: 'Tab <test>', date: '2026-01-01' });

  it('has a tab staff with the tuning and capo, and escapes the title', () => {
    expect(xml).toContain('<sign>TAB</sign>');
    expect(xml).toContain('<capo>2</capo>');
    expect(xml).toContain('<work-title>Tab &lt;test&gt;</work-title>');
    expect(xml).toContain('<staff-tuning line="1"><tuning-step>D</tuning-step><tuning-octave>2</tuning-octave></staff-tuning>');
  });

  it('reads back with every note on its string and fret, at its time', () => {
    const p = importMusicXml(xml, { fileName: 'x.musicxml' });
    expect(p.guitar).toHaveLength(1);
    const g = p.guitar![0];
    expect(g.name).toBe('Lead & Rhythm');
    expect(g.tuning).toEqual(TUNING);
    expect(g.capo).toBe(CAPO);
    expect(g.notes).toHaveLength(NOTES.length);
    const got = g.notes.map((n) => `${Math.round((n.start / SPB) * 300) / 300}|${n.string}:${n.fret}`).sort();
    const want = NOTES.map(([b, , s, f]) => `${Math.round(b * 300) / 300}|${s}:${f}`).sort();
    expect(got).toEqual(want);
    // the note tied over the bar line is one note of two beats
    const long = g.notes.find((n) => n.string === 2 && n.fret === 5)!;
    expect(long.dur / SPB).toBeCloseTo(2, 1);
  });

  it('another program reads it as tab (alphaTab)', () => {
    const score = at.importer.ScoreLoader.loadScoreFromBytes(new TextEncoder().encode(xml));
    // alphaTab keeps the notation staff and the tab staff apart: the tab staff has the tuning
    const st = score.tracks[0].staves.find((x) => x.tuning.length > 0)!;
    expect(st.tuning).toEqual(TUNING);
    expect(st.capo).toBe(CAPO);
    const frets: string[] = [];
    for (const bar of st.bars) for (const v of bar.voices) for (const beat of v.beats) for (const n of beat.notes) if (!n.isTieDestination) frets.push(`${st.tuning.length - n.string + 1}:${n.fret}`);
    expect(frets.sort()).toEqual(NOTES.map(([, , s, f]) => `${s}:${f}`).sort());
  });

  it('round trip through Guitar Pro (notation and tab staves): the same notes, none twice', async () => {
    const score = at.importer.ScoreLoader.loadScoreFromBytes(new TextEncoder().encode(xml));
    const gp = new at.exporter.Gp7Exporter().export(score, new at.Settings());
    const parsed = await readGuitarPro('round.gp', gp);
    const [back] = guitarPartsFromScore(parsed.guitar!, parsed.format);
    expect(back.tuning).toEqual(TUNING);
    expect(back.capo).toBe(CAPO);
    expect(back.notes.map((n) => `${n.string}:${n.fret}`).sort()).toEqual(NOTES.map(([, , st, f]) => `${st}:${f}`).sort());
  });
});
