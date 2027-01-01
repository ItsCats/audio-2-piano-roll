/** Note names on the notes and keys (music/theory.ts, render/noteLabel.ts): ドレミ for Japanese visitors, letters for everyone else. */
import { describe, expect, it } from 'vitest';
import { formatLabel, keyMark, shortName, shownStyle } from '../../src/lib/music/theory';
import { fitLabel, labelWays, LINE } from '../../src/lib/render/noteLabel';
import { DEFAULT_VISUAL } from '../../src/lib/render/settings';
import { LANGS } from '../../src/i18n/langs';

const octave = Array.from({ length: 12 }, (_, i) => 60 + i);

describe('the default note names', () => {
  it('are ドレミ in Japanese and letters in every other language', () => {
    const style = DEFAULT_VISUAL.labels.style;
    for (const { code } of LANGS) expect(formatLabel(60, style, 'sharps', undefined, code)).toBe(code === 'ja' ? 'ド' : 'C');
    expect(octave.map((m) => formatLabel(m, style, 'sharps', undefined, 'ja')).join(' ')).toBe('ド ド♯ レ レ♯ ミ ファ ファ♯ ソ ソ♯ ラ ラ♯ シ');
    expect(octave.map((m) => formatLabel(m, style, 'flats', undefined, 'ja')).join(' ')).toBe('ド レ♭ レ ミ♭ ミ ファ ソ♭ ソ ラ♭ ラ シ♭ シ');
  });
  it('a style picked by hand is what it says, in Japanese too', () => {
    expect(formatLabel(60, 'letter', 'sharps', undefined, 'ja')).toBe('C');
    expect(formatLabel(61, 'letter-octave', 'sharps', undefined, 'ja')).toBe('C♯4');
    expect(formatLabel(60, 'none', 'sharps', undefined, 'ja')).toBe('');
    expect(formatLabel(60, 'custom', 'sharps', ['x'], 'ja')).toBe('x');
    expect(formatLabel(60, 'solfege', 'sharps', undefined, 'fr')).toBe('Do');
    expect(shownStyle('number', 'ja')).toBe('number');
  });
  it('the C keys say ド only where the notes are named that way', () => {
    expect(keyMark(60, 'auto', 'ja')).toBe('ド');
    expect(keyMark(60, 'letter', 'ja')).toBe('C4');
    expect(keyMark(60, 'solfege', 'es')).toBe('C4');
    expect(keyMark(24, 'auto', 'en')).toBe('C1');
    expect([shortName(66, 'ja'), shortName(66, 'en')]).toEqual(['ファ♯', 'F♯']);
  });
});

describe('a name on a narrow note', () => {
  // a wide character is as wide as the font is high, a sign or a letter about 0.6 of it
  const measure = (size: number) => (t: string) => [...t].reduce((w, c) => w + (/[\u30a0-\u30ff]/.test(c) ? size : 0.6 * size), 0);
  it('stays on one line where it fits', () => {
    expect(fitLabel('ファ', measure(15), 15, 40, 100, 7)).toEqual({ lines: ['ファ'], size: 15 });
    expect(fitLabel('ド', measure(15), 15, 16, 100, 7)).toEqual({ lines: ['ド'], size: 15 });
  });
  it('is written downwards on a thin note, as big as before', () => {
    expect(fitLabel('ド♯', measure(15), 15, 16, 100, 7)).toEqual({ lines: ['ド', '♯'], size: 15 });
    expect(fitLabel('ファ♯', measure(15), 15, 16, 100, 7)).toEqual({ lines: ['フ', 'ァ', '♯'], size: 15 });
  });
  it('fits the note’s height too, and goes back to one line on a short note', () => {
    const low = fitLabel('ファ♯', measure(15), 15, 16, 30, 7);
    expect(low.lines.length * low.size * LINE).toBeLessThanOrEqual(30 + 1e-9);
    expect(fitLabel('ファ♯', measure(15), 15, 16, 9, 7).lines).toEqual(['ファ♯']);
  });
  it('letters are never broken up, only made smaller', () => {
    expect(labelWays('F♯')).toEqual([['F♯']]);
    expect(labelWays('Sol♯')).toEqual([['Sol♯']]);
    expect(fitLabel('F♯', measure(15), 15, 9, 100, 7)).toEqual({ lines: ['F♯'], size: 7.5 });
    expect(fitLabel('F♯', measure(15), 15, 3, 100, 7)).toEqual({ lines: ['F♯'], size: 7 });
  });
});
