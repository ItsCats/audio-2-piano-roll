import { describe, expect, it } from 'vitest';
import { staffLineFragments } from '../../../src/lib/omr/homr/joinedLines';
import type { Img } from '../../../src/lib/omr/homr/cv';

const UNIT = 16;
/** A staff-line mask with one staff: five lines 17 px apart, 4 px thick, from x = 20 to x = 500. */
function staff(slope = 0): Img & { rect: (x0: number, x1: number, y0: number, y1: number) => void } {
  const [w, h] = [600, 200];
  const d = new Uint8Array(w * h);
  const rect = (x0: number, x1: number, y0: number, y1: number) => {
    for (let y = y0; y < y1; y++) d.fill(1, y * w + x0, y * w + x1);
  };
  for (let i = 0; i < 5; i++) for (let x = 20; x < 500; x++) rect(x, x + 1, 50 + 17 * i + Math.round(slope * x), 54 + 17 * i + Math.round(slope * x));
  return { w, h, c: 1, d, rect };
}
const sizes = (m: Img) => staffLineFragments(m, UNIT).map((f) => f.size.map(Math.round));

describe('staff lines joined into one blob', () => {
  it('a thin speck down the edge of a thick final bar line no longer joins the five lines', () => {
    const m = staff();
    m.rect(491, 493, 50, 122);
    const s = sizes(m).filter(([w]) => w > 10); // (without the line ends past the speck)
    expect(s).toHaveLength(5);
    for (const [w, h] of s) {
      expect(w).toBeGreaterThan(465);
      expect(h).toBeLessThan(6);
    }
  });
  it('also when it joins only two of them, in the middle of the line', () => {
    const m = staff();
    m.rect(250, 253, 67, 88);
    expect(sizes(m)).toHaveLength(7);
  });
  it('also a blob taller than a fragment may be', () => {
    const m = staff();
    m.rect(491, 493, 20, 190);
    expect(sizes(m).filter(([w, h]) => w > 465 && h < 6)).toHaveLength(5);
  });
  it('lines that are not joined keep their exact boxes, also on a tilted page and with short specks', () => {
    for (const slope of [0, 0.02]) {
      const m = staff(slope);
      const plain = staffLineFragments(m, UNIT);
      expect(plain).toHaveLength(5);
      expect(plain.map((f) => f.box)).toEqual(staffLineFragments(m, null).map((f) => f.box));
    }
  });
});
