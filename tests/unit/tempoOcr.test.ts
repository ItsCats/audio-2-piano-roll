// Tempo read from a page picture (src/lib/omr/tempoOcr.ts): what is read, and the files it needs.
import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ocrCropSize, ocrLines } from '../../src/lib/omr/tempoOcr';
import { tempoFromLines } from '../../src/lib/score/pageTempo';
import { OCR_FILES } from '../../scripts/ocr-assets';

describe('tempo from a page picture', () => {
  it('finds a metronome mark in OCR text, the note before "=" read as a letter', () => {
    const lines = ocrLines('My Dress-Up Darling\n\nTakeshi Nakatsuka - piano cover\nJ=105\n  ');
    expect(lines).toEqual(['My Dress-Up Darling', 'Takeshi Nakatsuka - piano cover', 'J=105']);
    expect(tempoFromLines(lines)).toMatchObject({ bpm: 105, unit: null, guess: false });
    expect(tempoFromLines(ocrLines('d = 72'))).toMatchObject({ bpm: 72, guess: false });
  });
  it('tempo words are a guess; staff noise and other numbers are not a tempo', () => {
    expect(tempoFromLines(['Andante'])).toMatchObject({ unit: 'q', guess: true });
    expect(tempoFromLines(['— — —', '3', 'mf', 'Op. 28 No. 4', '1 = 5'])).toBeNull();
  });
  it('reads the top of the page at about 2000 px wide (never more than 2x)', () => {
    expect(ocrCropSize(1275, 1650)).toMatchObject({ srcH: 660, outW: 2000 });
    expect(ocrCropSize(800, 1000).scale).toBe(2);
    expect(ocrCropSize(4000, 3000)).toMatchObject({ srcH: 1200, outW: 2000, outH: 600 });
  });
  it('the OCR files come from installed packages (served under /ocr/, nothing from a CDN)', () => {
    for (const rel of Object.values(OCR_FILES)) expect(fs.existsSync(rel), rel).toBe(true);
  });
});
