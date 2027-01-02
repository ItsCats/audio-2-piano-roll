// SPDX-License-Identifier: AGPL-3.0-only
// Staff lines that the segmentation joined into one blob. homr takes each piece of the staff-line mask for (a part of) one
// line. A thin speck down the edge of a thick final bar line joins all five into one tall piece, no staff is found there, and
// the whole last line of music is missing. Such a piece is cut where it runs straight down. Not in the Python version.
import { createRotatedBoundingBoxes, type RotatedBoundingBox } from './boxes';
import type { Img } from './cv';

/** A piece taller than this many units is more than one line (or a bent or tilted one, which has no long way down). */
const JOINED = 1;
/** A way down this long (units) is not a line: lines are about a quarter of a unit thick. */
const WAY_DOWN = 0.8;
const MAX_SIZE = [10000, 100];

/** homr's line fragments of the staff-line mask; `unit` (the height of a note head), when known, lets joined lines be cut. */
export function staffLineFragments(staff: Img, unit: number | null): RotatedBoundingBox[] {
  const boxes = createRotatedBoundingBoxes(staff, { skipMerging: true, minSize: [5, 1] });
  const fits = (l: RotatedBoundingBox[]) => l.filter((b) => b.size[0] <= MAX_SIZE[0] && b.size[1] <= MAX_SIZE[1]);
  const joined = unit ? boxes.filter((b) => b.size[1] > JOINED * unit) : [];
  if (!unit || !joined.length) return fits(boxes);
  const d = staff.d.slice();
  let cut = false;
  for (const b of joined) {
    let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity];
    for (let i = 0; i < b.contours.length; i += 2) {
      x0 = Math.min(x0, b.contours[i]);
      x1 = Math.max(x1, b.contours[i]);
      y0 = Math.min(y0, b.contours[i + 1]);
      y1 = Math.max(y1, b.contours[i + 1]);
    }
    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) {
        const top = y;
        while (y <= y1 && staff.d[y * staff.w + x]) y++;
        if (y - top < WAY_DOWN * unit) continue;
        for (let k = top; k < y; k++) d[k * staff.w + x] = 0;
        cut = true;
      }
    }
  }
  return fits(cut ? createRotatedBoundingBoxes({ ...staff, d }, { skipMerging: true, minSize: [5, 1] }) : boxes);
}
