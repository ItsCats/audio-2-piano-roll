// Tempo read from a page picture (src/lib/omr/tempoOcr.ts): what is read, and the files it needs.
import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { firstStaffTop, ocrCropSize, ocrItems, sparseItems } from '../../src/lib/omr/tempoOcr';
import { tempoFromLines, tempoFromPageText, textPieces } from '../../src/lib/score/pageTempo';
import { OCR_FILES } from '../../scripts/ocr-assets';

describe('tempo from a page picture', () => {
  /** the OCR's lines of words on a picture 400 px tall: text, left edge, top, height */
  const words = (...lines: [string, number, number, number?][][]) =>
    ocrItems(
      [{ paragraphs: [{ lines: lines.map((w) => ({ bbox: { y1: Math.max(...w.map(([, , y0, h = 20]) => y0 + h)) }, words: w.map(([text, x0, y0, h = 20]) => ({ text, bbox: { x0, y0, x1: x0 + text.length * h * 0.55, y1: y0 + h } })) })) }] }] as never,
      400,
    );
  it('finds a metronome mark in OCR text, the note before "=" read as a letter', () => {
    const items = words([['Tempo', 500, 10, 40], ['Study', 640, 10, 40]], [['A.', 900, 70], ['Composer', 940, 70]], [['J=105', 80, 140]]);
    expect(textPieces(items).map((p) => p.text)).toEqual(['Tempo Study', 'Composer', 'J=105']);
    expect(tempoFromPageText(items, 400, { ocr: true, share: 1 })).toMatchObject({ bpm: 105, unit: null, guess: false });
  });
  it('two marks over the first line: the leftmost, also when the other is a little higher', () => {
    const items = words([['Molto', 90, 120], ['Rubato.', 160, 120]], [['J', 880, 140], ['=', 905, 145, 10], ['85', 930, 140]], [['J', 160, 146], ['=', 185, 151, 10], ['100', 210, 146]]);
    expect(tempoFromPageText(items, 400, { ocr: true, share: 1 })).toMatchObject({ bpm: 100 });
  });
  it('tempo words are a guess; staff noise and other numbers are not a tempo', () => {
    expect(tempoFromLines(['Andante'])).toMatchObject({ unit: 'q', guess: true });
    expect(tempoFromLines(['— — —', '3', 'mf', 'Op. 28 No. 4', '1 = 5'])).toBeNull();
  });
  it('counts words, not fingering numbers; a long title is still not a tempo', () => {
    expect(tempoFromLines(['Allegro 5 3 3'])).toMatchObject({ bpm: 132, guess: true });
    expect(tempoFromLines(['Allegro molto e con brio'])).toMatchObject({ bpm: 132, guess: true });
    expect(tempoFromLines(['Poco moto.'])).toMatchObject({ bpm: 100, guess: true });
    expect(tempoFromLines(['Sonata in the style of an Allegro'])).toBeNull();
  });
  it('read from a picture, staff lines that look like "= 32" are not a metronome mark', () => {
    const junk = ['= 32=Z 0202 «0001 oF ge IF oo | Il 1 | #1 | #11 I | FT F', '= == 252'];
    expect(tempoFromLines(junk, { ocr: true })).toBeNull();
    expect(tempoFromLines(['Allegro, molto agitato (J = 96)'], { ocr: true })).toMatchObject({ bpm: 96, guess: false });
    // as sparse text, a piece starting with "=" is a bit of staff
    expect(tempoFromPageText(sparseItems(words([['Sinfonia', 300, 20]], [['=', 60, 90], ['55', 90, 90]], [['J', 60, 150], ['=72', 80, 150]])), 400, { ocr: true, share: 1 })).toMatchObject({ bpm: 72 });
  });
  it('reads the top of the page at about 2000 px wide (a small picture enlarged up to 4x)', () => {
    expect(ocrCropSize(1275, 1650)).toMatchObject({ srcH: 660, outW: 2000 });
    expect(ocrCropSize(500, 660)).toMatchObject({ scale: 4, outW: 2000, srcH: 264 });
    expect(ocrCropSize(500, 660, 88)).toMatchObject({ srcH: 88, outH: 352 });
    expect(ocrCropSize(300, 400).scale).toBe(4);
    expect(ocrCropSize(4000, 3000)).toMatchObject({ srcH: 1200, outW: 2000, outH: 600 });
  });
  it('finds the first staff (five evenly spaced long lines), below the title and tempo mark', () => {
    const w = 400;
    const h = 600;
    const d = new Uint8Array(w * h).fill(255);
    const row = (y: number, x0 = 20, x1 = 380) => d.fill(0, y * w + x0, y * w + x1);
    row(30, 100, 300); // the title: short, not a staff line
    row(60); // a lone rule under the title
    for (const y of [100, 108, 116, 124, 132]) row(y);
    expect(firstStaffTop({ w, h, d })).toBe(100);
    expect(firstStaffTop({ w, h, d: new Uint8Array(w * h).fill(255) })).toBeNull();
  });
  it('the OCR files come from installed packages (served under /ocr/, nothing from a CDN)', () => {
    for (const rel of Object.values(OCR_FILES)) expect(fs.existsSync(rel), rel).toBe(true);
  });
});

describe('SVG pages', () => {
  it('takes the page shape from the viewBox, else width and height, else a portrait page', async () => {
    const { svgSize } = await import('../../src/lib/omr');
    const el = (attrs: Record<string, string>) => ({ getAttribute: (k: string) => attrs[k] ?? null }) as unknown as Element;
    expect(svgSize(el({ viewBox: '0 0 612 792', width: '100%' }))).toEqual({ w: 612, h: 792 });
    expect(svgSize(el({ width: '210mm', height: '297mm' }))).toEqual({ w: 210, h: 297 });
    expect(svgSize(el({}))).toEqual({ w: 210, h: 297 });
  });
});
