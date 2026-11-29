/**
 * Guitar Pro files: a real .gp (Guitar Pro 7) file, written by alphaTab's own exporter from a small tab
 * (two tracks: a lead guitar in drop D with a capo, and a bass; a repeated bar), read the way the
 * Import page reads it: the piano notes, and a guitar part per fretted track with the file's strings
 * and frets (string 1 = the highest, as everywhere in the app).
 */
import { describe, expect, it } from 'vitest';
import * as at from '@coderline/alphatab/core';
import { readGuitarPro, isGuitarProFileName } from '../../src/lib/guitar/guitarPro';
import { guitarPartsFromScore } from '../../src/lib/guitar/importTab';

// alphaTex: "fret.string", strings counted from the highest (1) as in tab
const TEX = `\\title "GP test" \\tempo 120 .
\\track "Lead" \\staff {tabs} \\tuning (E4 B3 G3 D3 A2 D2) \\capo 2 .
\\ro 0.6 :4 2.5 2.4 (3.2 0.1) | \\rc 2 5.1 7.2 0.1 4.3 |
\\track "Bass" \\staff {tabs} \\tuning (G2 D2 A1 E1) .
\\ro :2 0.4 2.3 | \\rc 2 :1 3.2 |`;

function gpBytes(): Uint8Array {
  const score = at.importer.ScoreLoader.loadAlphaTex(TEX);
  return new at.exporter.Gp7Exporter().export(score, new at.Settings());
}

describe('Guitar Pro import', () => {
  it('knows Guitar Pro file names', () => {
    expect(['a.gp', 'b.GPX', 'c.gp5', 'd.gp4', 'e.gp3'].every(isGuitarProFileName)).toBe(true);
    expect(isGuitarProFileName('song.musicxml')).toBe(false);
  });

  it('reads the tracks, the repeat, the tempo and the tab', async () => {
    const parsed = await readGuitarPro('test.gp', gpBytes());
    expect(parsed.format).toBe('gp');
    expect(parsed.title).toBe('GP test');
    expect(parsed.tempo.qpm).toBe(120);
    expect(parsed.measures).toEqual({ written: 2, played: 4 });
    expect(parsed.guitar?.map((g) => g.name)).toEqual(['Lead', 'Bass']);
    const lead = parsed.guitar![0];
    expect(lead.tuning).toEqual([64, 59, 55, 50, 45, 38]);
    expect(lead.capo).toBe(2);
    // 9 notes a pass, the two bars played twice
    expect(lead.notes).toHaveLength(18);
    const first = lead.notes.slice(0, 5).map((n) => `${n.string}:${n.fret}`);
    expect(first).toEqual(['6:0', '5:2', '4:2', '2:3', '1:0']);
    for (const n of lead.notes) expect(n.midi).toBe(lead.tuning[n.string! - 1] + 2 + n.fret!);
    const bass = parsed.guitar![1];
    expect(bass.tuning).toEqual([43, 38, 33, 28]);
    expect(bass.notes.map((n) => `${n.string}:${n.fret}`).slice(0, 3)).toEqual(['4:0', '3:2', '2:3']);
    // the piano notes have every track's notes
    expect(parsed.notes.length).toBe(18 + 6);
  });

  it('becomes guitar parts with exactly those strings and frets', async () => {
    const parsed = await readGuitarPro('test.gp', gpBytes());
    const parts = guitarPartsFromScore(parsed.guitar!, parsed.format);
    expect(parts.map((p) => p.name)).toEqual(['Lead', 'Bass']);
    expect(parts[0].source).toEqual({ kind: 'tab-file', format: 'gp' });
    expect(parts[0].notes).toHaveLength(18);
    expect(parts[1].tuning).toHaveLength(4);
  });

  it('a damaged file says so in plain words', async () => {
    await expect(readGuitarPro('bad.gp5', new Uint8Array([1, 2, 3, 4, 5]))).rejects.toThrow(/could not be read/);
  });
});
