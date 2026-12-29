/** The "Guitar neck" look's numbers (lib/render/guitar/neckPath.ts): where notes are, bends, the camera's path, the layout. */
import { describe, expect, it } from 'vitest';
import { FRETS, NeckPath, bendAt, fretX, halfWidth, neckLayout, noteX, stringZ } from '../../src/lib/render/guitar/neckPath';
import { clusterNotes, nowAndNext } from '../../src/lib/render/guitar/cleanTab';
import type { GuitarNote } from '../../src/lib/guitar/types';

const n = (start: number, fret: number, string = 3, dur = 0.4): GuitarNote => ({ id: Math.round(start * 1000) + string, midi: 55 + fret, start, dur, vel: 0.8, string, fret });

describe('the neck', () => {
  it('has real fret distances, and a note sits between its wire and the one before', () => {
    expect(fretX(12)).toBeCloseTo(32.4, 9);
    for (let f = 1; f <= FRETS; f++) {
      expect(noteX(f)).toBeGreaterThan(fretX(f - 1));
      expect(noteX(f)).toBeLessThan(fretX(f));
    }
    expect(noteX(0)).toBeLessThan(0);
  });

  it('keeps 4 to 8 strings on the board, evenly spread, high string on the far side', () => {
    for (let strings = 4; strings <= 8; strings++)
      for (const x of [0, 20, 45]) {
        const z = Array.from({ length: strings }, (_, i) => stringZ(i + 1, x, strings));
        expect(z[0]).toBeCloseTo(-z[strings - 1], 9);
        expect(Math.max(...z)).toBeLessThan(halfWidth(x, strings));
        for (let i = 1; i < strings; i++) expect(z[i]).toBeGreaterThan(z[i - 1]);
      }
  });

  it('a bend rises by its amount and comes back at its release', () => {
    const b = { start: 2, bend: { amount: 2, at: 0.1, release: 0.8 } };
    expect(bendAt(b, 2)).toBe(0);
    expect(bendAt(b, 2.5)).toBeCloseTo(2, 9);
    expect(bendAt(b, 3.1)).toBeCloseTo(0, 9);
    expect(bendAt({ start: 2 }, 2.5)).toBe(0);
  });
});

describe('the camera path', () => {
  const riff = [...Array.from({ length: 16 }, (_, i) => n(i * 0.25, 5 + (i % 3))), ...Array.from({ length: 16 }, (_, i) => n(6 + i * 0.25, 14 + (i % 3)))];
  const p = new NeckPath(riff, 12);

  it('is over the hand, and moves to the next place before the notes there start', () => {
    expect(Math.abs(p.at(2).x - noteX(6))).toBeLessThan(2.5);
    expect(Math.abs(p.at(8).x - noteX(15))).toBeLessThan(2.5);
    expect(p.at(5.9).x).toBeGreaterThan((noteX(6) + noteX(15)) / 2);
  });

  it('never jumps', () => {
    for (let t = 0; t < 12; t += 1 / 60) expect(Math.abs(p.at(t + 1 / 60).x - p.at(t).x)).toBeLessThan(0.5);
  });

  it('stays put for open strings, counts from the capo, and has a place for an empty part or odd times', () => {
    const open = new NeckPath([n(0, 7), n(1, 0), n(2, 0), n(3, 7)], 5);
    expect(Math.abs(open.at(1.5).x - noteX(7))).toBeLessThan(0.6);
    expect(new NeckPath([n(0, 5)], 2, 2).at(0.5).x).toBeCloseTo(noteX(7), 3);
    for (const q of [new NeckPath([], 0), p]) for (const t of [-5, 0, 1e6]) expect(Number.isFinite(q.at(t).x)).toBe(true);
  });
});

describe('the layout', () => {
  it('fits every stage: the tab on it, the hand under the tab, tab lines apart enough to read', () => {
    for (const [w, h] of [[402, 590], [360, 420], [806, 244], [1032, 742], [1900, 1000], [320, 300]])
      for (const strings of [4, 6, 8]) {
        const L = neckLayout(w, h, strings);
        expect(L.tab.x).toBeGreaterThanOrEqual(0);
        expect(L.tab.x + L.tab.w).toBeLessThanOrEqual(w);
        expect(L.hitX).toBeGreaterThan(L.tab.x + 26);
        expect(L.lineGap).toBeGreaterThanOrEqual(12);
        expect(L.cy * h).toBeGreaterThan(L.tab.y + L.tab.h);
        expect(L.dist).toBeGreaterThan(15);
      }
  });
});

describe('now and next', () => {
  it('groups a chord and finds the one after it', () => {
    const c = clusterNotes([n(1, 5, 2), n(1.01, 7, 3), n(2, 5, 1)]);
    expect(c.map((x) => x.notes.length)).toEqual([2, 1]);
    expect(nowAndNext(c, 0.5)).toEqual({ now: null, next: c[0] });
    expect(nowAndNext(c, 1.2)).toEqual({ now: c[0], next: c[1] });
    expect(nowAndNext(c, 9)).toEqual({ now: null, next: null });
  });
});
