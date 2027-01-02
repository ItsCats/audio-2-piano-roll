/** Tempo changes printed on a page (src/lib/omr/homr/tempoSpots.ts, src/lib/omr/tempoMarks.ts): found, put on their bars, played. */
import { describe, expect, it, vi } from 'vitest';
import { img, type Img } from '../../src/lib/omr/homr/cv';
import { MultiStaff, Staff, StaffPoint } from '../../src/lib/omr/homr/model';
import { El } from '../../src/lib/omr/homr/xml';
import { onPage, systemPlaces, tempoSpots } from '../../src/lib/omr/homr/tempoSpots';
import type { HomrPageResult, PagePlaces, SystemPlace } from '../../src/lib/omr/homr/protocol';
import { placeMark, tempoMarks } from '../../src/lib/omr/tempoMarks';
import { spotNumber } from '../../src/lib/omr/spotOcr';
import { firstSpot } from '../../src/lib/omr/tempoOcr';
import { importMusicXml } from '../../src/lib/score';

const U = 16; // staff space
const box = (g: Img, x0: number, y0: number, x1: number, y1: number, v = 0) => {
  for (let y = y0; y < y1; y++) g.d.fill(v, y * g.w + x0, y * g.w + x1);
};
const LEFT = 60;
const RIGHT = 1060;
/** a grand staff drawn from `top`, bar lines at `bars`, as homr describes it */
function system(g: Img, top: number, bars: number[], hole = [0, 0]): MultiStaff {
  const ys = [0, 1, 2, 3, 4, 10, 11, 12, 13, 14].map((k) => top + k * U);
  for (const y of ys) box(g, LEFT, y - 1, RIGHT, y + 1);
  for (const x of [LEFT, ...bars, RIGHT - 2]) box(g, x, top, x + 2, top + 14 * U);
  const points = Array.from({ length: 41 }, (_, i) => new StaffPoint(LEFT + i * 25, ys, 0)).filter((p) => p.x <= hole[0] || p.x >= hole[1]);
  const staff = new Staff(points);
  staff.isGrandstaff = true;
  return new MultiStaff([staff], []);
}
/** a stem with its head through the upper staff, from above it to below */
const stem = (g: Img, x: number, top: number) => box(g, x, top - 2 * U, x + 2, top + 6 * U);
/** "♩ = 85" from x: a note, two strokes, two figures */
function mark(g: Img, x: number, y: number, figures = 2) {
  box(g, x, y - 20, x + 2, y + 14);
  box(g, x - 8, y + 6, x + 2, y + 14);
  box(g, x + 14, y - 5, x + 30, y - 2);
  box(g, x + 14, y + 3, x + 30, y + 6);
  for (let i = 0; i < figures; i++) box(g, x + 40 + i * 16, y - 12, x + 50 + i * 16, y + 12);
}
/** the written score: `counts` bars per line */
function score(counts: number[]): El {
  const root = new El('score-partwise');
  const part = root.sub('part', { id: 'P1' });
  counts.forEach((n, line) => {
    for (let i = 0; i < n; i++) {
      const m = part.sub('measure');
      if (line && !i) m.sub('print', { 'new-system': 'yes' });
    }
  });
  return root;
}

describe('tempo marks on a picture of a page', () => {
  const g = img(1120, 1000, 1, 250);
  const lines = [system(g, 200, [300, 560, 820], [440, 700]), system(g, 640, [400, 740])];
  mark(g, 90, 140);
  mark(g, 806, 132);
  mark(g, 420, 590, 3);
  stem(g, 450, 200);
  // not marks: a lone "=" without a note, two long rules, a slur-like stroke
  box(g, 600, 130, 616, 133);
  box(g, 600, 138, 616, 141);
  box(g, 200, 90, 500, 93);
  box(g, 200, 100, 500, 103);
  const places = systemPlaces(g, lines, score([4, 3]))!;

  it('finds the bar lines (not stems, and also where the staff has a hole), and which bars each line has', () => {
    expect(places.map((p) => p.bars.map(Math.round))).toEqual([[300, 560, 820].map((x) => expect.closeTo(x, -0.5)), [400, 740].map((x) => expect.closeTo(x, -0.5))]);
    expect(places.map((p) => [p.first, p.count])).toEqual([[0, 4], [4, 3]]);
  });
  it('no places when the score has other lines than the page', () => {
    expect(systemPlaces(g, lines, score([4, 2, 1]))).toBeNull();
  });
  it('finds the marks, and only them, with just the figures as the picture', () => {
    const spots = tempoSpots(g, places);
    expect(spots).toHaveLength(3);
    expect(spots.map((s) => Math.abs(s.x - [82, 798, 412][spots.indexOf(s)]) <= 1)).toEqual([true, true, true]);
    for (const s of spots) expect(s.d).toHaveLength(s.w * s.h);
    expect(spots[2].w).toBeGreaterThan(spots[0].w);
    // the first column is paper: the tip of the equals sign would read as a 1
    for (const s of spots) expect(Array.from({ length: s.h }, (_, y) => s.d[y * s.w]).every((v) => v === 250)).toBe(true);
  });
  it('puts them on their bars', () => {
    const page = onPage(places, { w: 1120, h: 1000 }, 1, 0, 0);
    const at = tempoSpots(g, places).map((s) => placeMark(s.x, s.y, page));
    // (the second one starts just before its bar line, as notation programs print it)
    expect(at).toEqual([{ bar: 0, at: 0 }, { bar: 3, at: 0 }, { bar: 5, at: 0 }]);
  });
});

describe('the first tempo of a picture', () => {
  it('the leftmost mark over the first staff, also on a tilted page without straight staff lines', () => {
    const page = (tilt: number) => {
      const g = img(1100, 1500, 1, 250);
      for (const top of [300, 640]) for (let k = 0; k < 5; k++) for (let x = 40; x < 1060; x++) box(g, x, Math.round(top + k * 9 + tilt * x), x + 1, Math.round(top + k * 9 + tilt * x) + 2);
      const small = (x: number, y: number, figures: number) => mark(g, x, Math.round(y + tilt * x), figures);
      small(700, 244, 2); // a later change, printed a little higher
      small(90, 250, 3);
      small(300, 590, 2); // over the second staff
      return { w: g.w, h: g.h, d: g.d };
    };
    for (const tilt of [0, 0.02, -0.02]) {
      const s = firstSpot(page(tilt))!;
      expect(Math.abs(s.x - 82)).toBeLessThanOrEqual(1);
    }
    expect(firstSpot({ w: 1100, h: 1500, d: new Uint8Array(1100 * 1500).fill(250) })).toBeNull();
  });
});

describe('the bar a mark stands over', () => {
  const sys = (o: Partial<SystemPlace>): SystemPlace => ({ top: 100, bottom: 240, left: 50, right: 1050, unit: 10, bars: [300, 550, 800], first: 0, count: 4, ...o });
  const places: PagePlaces = { w: 1100, h: 800, systems: [sys({}), sys({ top: 400, bottom: 540, first: 4, count: 4 })] };
  it('the first bar of a line begins with its clef', () => {
    expect(placeMark(150, 80, places)).toEqual({ bar: 0, at: 0 });
    expect(placeMark(60, 380, places)).toEqual({ bar: 4, at: 0 });
  });
  it('in the middle of a bar: how far into it; near its end: the next one', () => {
    expect(placeMark(430, 80, places)).toEqual({ bar: 1, at: expect.closeTo(0.52, 2) });
    expect(placeMark(530, 80, places)).toEqual({ bar: 2, at: 0 });
  });
  it('a late first note is still the start: after six sharps and the time, or after a new key', () => {
    // (Beethoven's op. 78: "Adagio cantabile" is at 60 % of its narrow first bar)
    expect(placeMark(200, 80, places)).toEqual({ bar: 0, at: 0 });
    expect(placeMark(385, 80, { ...places, systems: [sys({ bars: [300, 520, 800] })] })).toEqual({ bar: 1, at: 0 });
  });
  it('text inside or far above a line of music, or under the last one, is not over a bar', () => {
    expect(placeMark(400, 180, places)).toBeNull();
    expect(placeMark(400, 600, places)).toBeNull();
    expect(placeMark(400, 20, { ...places, systems: [sys({ top: 500 })] })).toBeNull();
  });
  it('a bar line not found: about the right bar, at its start', () => {
    const some = { ...places, systems: [sys({ bars: [300, 800] })] };
    expect(placeMark(310, 80, some)).toEqual({ bar: 1, at: 0 });
    expect(placeMark(810, 80, some)).toMatchObject({ at: 0 });
  });
});

describe('the marks of a whole score', () => {
  const places = (count: number): PagePlaces => ({ w: 1000, h: 1400, systems: [{ top: 200, bottom: 340, left: 50, right: 950, unit: 10, bars: Array.from({ length: count - 1 }, (_, i) => 50 + ((i + 1) * 900) / count), first: 0, count }] });
  const page = (o: Partial<HomrPageResult>): HomrPageResult => ({ staves: 2, systems: 1, ms: 1, bars: 3, places: places(3), ...o });
  it('reads a PDF’s text, page after page', async () => {
    const text = vi.fn(async (i: number) => ({ w: 500, h: 700, items: i ? [{ str: 'Allegro', x: 180, y: 620, h: 8 }] : [{ str: '', x: 30, y: 615, h: 8 }, { str: '= 85', x: 38, y: 615, h: 8 }, { str: 'cantabile', x: 200, y: 615, h: 8 }] }));
    const marks = await tempoMarks([page({}), page({ places: undefined, bars: 2 }), page({})], text);
    expect(marks).toEqual([
      { bar: 0, at: 0, bpm: 85, unit: null },
      { bar: 6, at: 0, bpm: 132, unit: 'q', words: 'Allegro' },
    ]);
  });
  it('"Tempo I" goes back to the first tempo, or to the given one', async () => {
    const at = (first: string) => async (i: number) => ({ w: 500, h: 700, items: i ? [{ str: 'Tempo I.', x: 30, y: 615, h: 8 }, { str: 'a tempo', x: 200, y: 615, h: 8 }] : [{ str: first, x: 30, y: 615, h: 8 }, { str: 'Presto', x: 180, y: 615, h: 8 }] });
    expect((await tempoMarks([page({}), page({})], at('q. = 66'))).map((m) => [m.bar, m.bpm, m.unit])).toEqual([[0, 66, 'q.'], [1, 176, 'q'], [3, 66, 'q.']]);
    expect((await tempoMarks([page({}), page({})], at('dolce'), { bpm: 90, unit: null })).map((m) => [m.bar, m.bpm])).toEqual([[1, 176], [3, 90]]);
    expect((await tempoMarks([page({}), page({})], at('dolce'))).map((m) => m.bar)).toEqual([1]);
  });
  it('a page without text or places gives none, and never an error', async () => {
    expect(await tempoMarks([page({ places: undefined }), page({})], async () => null)).toEqual([]);
    expect(await tempoMarks([page({})], async () => Promise.reject(new Error('closed')))).toEqual([]);
    expect(await tempoMarks([page({ tempoSpots: [{ x: 60, y: 180, w: 1, h: 1, d: new Uint8Array(1) }] })])).toEqual([]); // no OCR here
  });
  it('figures as the OCR gives them', () => {
    expect(['85', ' 160 ', '85.', '85-90', '. 72', '', '7', '999', '1000'].map(spotNumber)).toEqual([85, 160, 85, 85, 72, null, null, null, null]);
  });
});

describe('the song follows them', () => {
  const xml = (bars: number, beats = 3, type = 4) =>
    `<score-partwise version="4.0"><part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list><part id="P1">${Array.from({ length: bars }, (_, i) => `<measure number="${i + 1}">${i ? '' : `<attributes><divisions>2</divisions><time><beats>${beats}</beats><beat-type>${type}</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes>`}${Array.from({ length: beats }, () => `<note><pitch><step>C</step><octave>5</octave></pitch><duration>${8 / type}</duration><type>${type === 8 ? 'eighth' : 'quarter'}</type></note>`).join('')}</measure>`).join('')}</part></score-partwise>`;
  const starts = (p: { notes: { start: number }[] }) => p.notes.map((n) => n.start);
  const M = (bar: number, bpm: number, at = 0) => ({ bar, at, bpm, unit: null });
  it('each from its bar on', () => {
    const p = importMusicXml(xml(4), { tempoMarks: [M(0, 100), M(2, 60), M(3, 120)] });
    const s = starts(p);
    expect(p.tempo.bpm).toBeCloseTo(100);
    expect(s[1] - s[0]).toBeCloseTo(0.6);
    expect(s[7] - s[6]).toBeCloseTo(1);
    expect(s[10] - s[9]).toBeCloseTo(0.5);
  });
  it('inside a bar: from the nearest beat; in 6/8 the number counts dotted quarters', () => {
    const s = starts(importMusicXml(xml(2), { tempoMarks: [M(0, 60), M(0, 120, 0.4)] }));
    expect([s[1] - s[0], s[2] - s[1]]).toEqual([expect.closeTo(1), expect.closeTo(0.5)]);
    const e = starts(importMusicXml(xml(2, 6, 8), { tempoMarks: [M(0, 60)] }));
    expect(e[3] - e[0]).toBeCloseTo(1);
  });
  it('a start typed by hand scales them all; the page’s own start counts when its mark was not found', () => {
    const typed = starts(importMusicXml(xml(4), { tempoMarks: [M(0, 100), M(2, 50)], tempo: { bpm: 50, unit: null, from: 'set' } }));
    expect([typed[1] - typed[0], typed[7] - typed[6]]).toEqual([expect.closeTo(1.2), expect.closeTo(2.4)]);
    const late = starts(importMusicXml(xml(4), { tempoMarks: [M(2, 60)], tempo: { bpm: 120, unit: null, from: 'page' } }));
    expect([late[1] - late[0], late[7] - late[6]]).toEqual([expect.closeTo(0.5), expect.closeTo(1)]);
  });
  it('the Studio says it was read from the page, in the page’s words', () => {
    const from = (o: Parameters<typeof importMusicXml>[1]) => importMusicXml(xml(4), o).tempo;
    expect(from({ tempoMarks: [M(0, 72)], tempo: { bpm: 72, unit: null, from: 'page', text: 'Andante = 72' } })).toMatchObject({ from: 'page', fromText: 'Andante = 72' });
    expect(from({ tempoMarks: [M(0, 100)], tempo: { bpm: 85, unit: null, from: 'page', text: '= 85' } })).toMatchObject({ from: 'page', fromText: '= 100' });
    expect(from({ tempoMarks: [{ ...M(0, 76), words: 'Andante' }] })).toMatchObject({ from: 'words', fromText: 'Andante' });
  });
  it('marks past the end or out of range are left out', () => {
    expect(() => importMusicXml(xml(2), { tempoMarks: [M(9, 60), M(1, 5)] })).not.toThrow();
  });
});
