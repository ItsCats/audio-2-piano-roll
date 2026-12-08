/**
 * Guitar Pro jumps (D.C., D.S., D.S.S., To Coda, Coda, Fine): the bars play in the order alphaTab
 * itself plays them (its MIDI generator's bar order is the answer key), not in the order written.
 * Each bar holds one whole note with its own pitch, so the notes' order is the bars' order.
 */
import { describe, expect, it } from 'vitest';
import * as at from '@coderline/alphatab/core';
import { directionMarks, readGuitarPro } from '../../src/lib/guitar/guitarPro';

/** One bar per entry: its bar-level alphaTex (`\jump Segno` …, `\ro`, `\rc 2`), its note is fret i+1 on the high e. */
function tex(bars: string[]): string {
  return `\\title "Jumps" \\tempo 120 .
\\track "Lead" \\staff {tabs} \\tuning (E4 B3 G3 D3 A2 E2) .
${bars.map((b, i) => `${b} :1 ${i + 1}.1`).join(' | ')} |`;
}

/** alphaTab's own playback order of the bars (1-based). */
function alphaTabOrder(score: at.model.Score): number[] {
  const midi = new at.midi.MidiFile();
  const gen = new at.midi.MidiFileGenerator(score, new at.Settings(), new at.midi.AlphaSynthMidiFileHandler(midi));
  gen.generate();
  return gen.tickLookup.masterBars.map((m) => m.masterBar.index + 1);
}

async function ourOrder(score: at.model.Score): Promise<number[]> {
  const bytes = new at.exporter.Gp7Exporter().export(score, new at.Settings());
  const parsed = await readGuitarPro('jumps.gp', bytes);
  // high e open = E4 (64): bar i's note is 64 + i
  return [...parsed.notes].sort((a, b) => a.start - b.start).map((n) => n.midi - 64);
}

const CASES: [string, string[]][] = [
  ['D.C.', ['', '', '\\jump DaCapo', '']],
  ['D.C. al Fine', ['', '\\jump Fine', '', '\\jump DaCapoAlFine']],
  ['D.S. al Coda', ['', '\\jump Segno', '\\jump DaCoda', '\\jump DalSegnoAlCoda', '\\jump Coda', '']],
  ['D.C. al Coda with a repeat (not taken again after the jump)', ['\\ro', '\\rc 2', '\\jump DaCoda', '\\jump DaCapoAlCoda', '\\jump Coda']],
  ['D.S. al Fine', ['', '\\jump Segno', '\\jump Fine', '', '\\jump DalSegnoAlFine']],
  ['D.S.S. al Double Coda next to a plain To Coda', ['\\jump Segno', '\\jump SegnoSegno', '\\jump DaCoda', '\\jump DaDoubleCoda', '\\jump DalSegnoSegnoAlDoubleCoda', '\\jump Coda', '\\jump DoubleCoda']],
];

describe('Guitar Pro jumps', () => {
  for (const [name, bars] of CASES) {
    it(`${name}: plays like alphaTab`, async () => {
      const score = at.importer.ScoreLoader.loadAlphaTex(tex(bars));
      const want = alphaTabOrder(score);
      expect(want.length).toBeGreaterThan(bars.length); // the jump is really there
      expect(await ourOrder(score)).toEqual(want);
    });
  }

  it('no longer warns that jumps are not followed', async () => {
    const score = at.importer.ScoreLoader.loadAlphaTex(tex(['', '\\jump Fine', '\\jump DaCapoAlFine']));
    const parsed = await readGuitarPro('jumps.gp', new at.exporter.Gp7Exporter().export(score, new at.Settings()));
    expect(parsed.warnings.join(' ')).not.toMatch(/not followed/);
  });

  it('maps each direction to the score form’s marks', () => {
    expect(directionMarks([1], -1)).toEqual({ segno: true });
    expect(directionMarks([3], -1)).toEqual({ coda: true, codaId: 'i' });
    expect(directionMarks([18], -1)).toEqual({ toCoda: true, toCodaId: 'ii' });
    expect(directionMarks([12], -1)).toEqual({ jump: { to: 'segno', alFine: true } });
    expect(directionMarks([14], 4)).toEqual({ jump: { to: 'segno', target: 4, alCoda: true, codaId: 'i' } });
  });
});
