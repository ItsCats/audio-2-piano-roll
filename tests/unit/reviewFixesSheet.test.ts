/** Code review fixes in the sheet maker: triplets in x/2 and x/8 meters, a relabelled pickup. */
import { describe, expect, it } from 'vitest';
import { gridFromLock } from '../../src/lib/sheet/grid';
import { decompose } from '../../src/lib/sheet/rhythm';
import { DIV } from '../../src/lib/sheet/types';
import type { SheetGridLock } from '../../src/lib/music/types';

describe('review fixes: sheet', () => {
  it('a value in 2/2 stops at a triplet quarter instead of running part-way into it', () => {
    const pieces = decompose(9, 30, { measureStart: 0, measureLen: 48, beatLen: 24, compound: false, isTriplet: (q) => q === 1 });
    expect(pieces.reduce((a, p) => a + p.dur, 0)).toBe(21);
    // nothing starts or ends inside triplet quarter 1 unless it is a triplet piece
    for (const p of pieces) {
      if (p.triplet) continue;
      const inside = (x: number) => x > DIV && x < 2 * DIV;
      expect(inside(p.pos) || inside(p.pos + p.dur)).toBe(false);
    }
    // before the fix: a dotted 8th, then triplet pieces from the middle of quarter 1
    expect(pieces.some((p) => p.triplet && p.pos % DIV !== 0 && !pieces.some((q) => q.triplet && q.pos + q.dur === p.pos))).toBe(false);
  });

  it('a meter at the start shorter than the pickup keeps measure 0 shorter than a bar', () => {
    const beats = Array.from({ length: 64 }, (_, i) => i * 0.5);
    const lock: SheetGridLock = { beats, db: 0, bpm: 120, beatsPerBar: 4, beatUnit: 4, originQ: -3, pickup: 3 * DIV } as SheetGridLock;
    const t = gridFromLock(lock, 'audio', [{ pos: 0, beatsPerBar: 2, beatUnit: 4 }]);
    expect(t.measureLenAt(0)).toBeLessThanOrEqual(2 * DIV);
    // the bar lines after the pickup stay where they were
    expect(t.measureOf(3 * DIV)).toBe(t.measureOf(3 * DIV - 1) + 1);
    expect(t.measureLenAt(t.measureOf(3 * DIV))).toBe(2 * DIV);
  });
});
