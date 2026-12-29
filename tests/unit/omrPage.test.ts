/** Sheet-music photos (src/lib/omr): the page's corners and the size a photo is decoded at. */
import { describe, expect, it } from 'vitest';
import { gray, type Quad } from '../../src/lib/omr/image';
import { detectPageQuad } from '../../src/lib/omr/page';
import { fitSize } from '../../src/lib/omr';

/** paper (light) inside the quad on a dark table */
function photoOf(W: number, H: number, quad: Quad, shade: (x: number, y: number) => number) {
  const photo = gray(W, H, 60);
  const inside = (x: number, y: number) =>
    quad.every((a, i) => {
      const b = quad[(i + 1) % 4];
      return (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]) >= 0;
    });
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (inside(x, y)) photo.d[y * W + x] = shade(x, y);
  return photo;
}
const near = (q: Quad | null, want: Quad, px: number) => {
  expect(q).not.toBeNull();
  q!.forEach((p, i) => {
    expect(Math.abs(p[0] - want[i][0])).toBeLessThan(px);
    expect(Math.abs(p[1] - want[i][1])).toBeLessThan(px);
  });
};

describe('the page in a photo', () => {
  it('is found when it lies tilted on a dark table', () => {
    const quad: Quad = [
      [180, 150],
      [1010, 190],
      [1050, 1330],
      [140, 1290],
    ];
    // staff lines across the page
    near(detectPageQuad(photoOf(1200, 1500, quad, (x, y) => (y % 90 < 40 && y % 9 === 0 && x > 230 && x < 960 ? 20 : 240))), quad, 25);
  });
  it('is found with a corner lost in shadow', () => {
    const quad: Quad = [
      [120, 100],
      [880, 140],
      [900, 1200],
      [100, 1180],
    ];
    near(detectPageQuad(photoOf(1000, 1300, quad, (x, y) => (x + y > 1880 ? 70 : 235))), quad, 15);
  });
});

it('large photos are decoded straight at the reading size', () => {
  expect(fitSize(8000, 6000, 3000)).toEqual({ w: 3000, h: 2250 });
  expect(fitSize(6000, 8000, 3000)).toEqual({ w: 2250, h: 3000 });
  expect(fitSize(1200, 900, 3000)).toEqual({ w: 1200, h: 900 });
});
