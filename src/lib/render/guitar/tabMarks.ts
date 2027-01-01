/**
 * Draws how notes are played between the numbers of a tab, as printed tab does: a bow over a hammer-on or
 * pull-off with its letter between the numbers, a slanted line for a slide, a wave after a note with vibrato.
 * Used by both tab views (cleanTab.ts, neckView.ts).
 */
import type { GuitarNote } from '../../guitar/types';
import { FROM_LETTER, type Reached } from '../../guitar/playing';

export interface MarkLook {
  /** between two string lines (px) */
  lineGap: number;
  /** the numbers' size (px) */
  size: number;
  ink: string;
  /** behind the letter, so the string's line doesn't run through it */
  paper: string;
  font: string;
}

/**
 * Between the number at x0 (its right edge a) and the one at x1 (its left edge b), both on the string at y.
 * `free`: no number stands over them on the next string, so the letter may go there.
 */
export function drawReached(ctx: CanvasRenderingContext2D, r: Reached<Pick<GuitarNote, 'fret'>>, n: Pick<GuitarNote, 'fret'>, x0: number, a: number, x1: number, b: number, y: number, free: boolean, look: MarkLook): void {
  if (!r.before || x1 - x0 < 6) return;
  const { lineGap, size } = look;
  const top = y - size * 0.5;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.strokeStyle = look.ink;
  if (r.how === 'slide') {
    const up = n.fret > r.before.fret ? 1 : -1;
    const h = Math.min(size * 0.3, lineGap * 0.28);
    ctx.lineWidth = Math.max(1.6, size * 0.085);
    ctx.beginPath();
    if (b - a >= 12) {
      ctx.moveTo(a + 2, y + up * h);
      ctx.lineTo(b - 2, y - up * h);
    } else {
      // too close for a line between them: over them
      const mid = top - lineGap * 0.12;
      ctx.moveTo(x0, mid + up * lineGap * 0.1);
      ctx.lineTo(x1, mid - up * lineGap * 0.1);
    }
    ctx.stroke();
    ctx.restore();
    return;
  }
  // the bow: from the middle of one number to the middle of the next, just over them
  const rise = Math.min(lineGap * 0.4, 5 + (x1 - x0) * 0.08);
  ctx.lineWidth = Math.max(1.3, size * 0.07);
  ctx.beginPath();
  ctx.moveTo(x0, top);
  ctx.quadraticCurveTo((x0 + x1) / 2, top - rise * 1.5, x1, top);
  ctx.stroke();
  const px = Math.max(9, Math.min(13, size * 0.45));
  const ly = top - rise * 0.75 - px * 0.72;
  // over the bow, unless that is where the next string's number is
  if (free || ly - px * 0.5 > y - lineGap + size * 0.5) {
    const letter = FROM_LETTER[r.how];
    ctx.font = `700 ${px}px ${look.font}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const w = ctx.measureText(letter).width;
    const x = (x0 + x1) / 2;
    ctx.fillStyle = look.paper;
    ctx.fillRect(x - w / 2 - 2, ly - px * 0.5, w + 4, px);
    ctx.fillStyle = look.ink;
    ctx.fillText(letter, x, ly + px * 0.04);
  }
  ctx.restore();
}

/** Whether no other note stands within `near` seconds between two joined ones on the string drawn over them. */
export function freeOver(notes: readonly GuitarNote[], n: GuitarNote, before: GuitarNote, lowOnTop: boolean, near: number): boolean {
  const s = n.string + (lowOnTop ? 1 : -1);
  return !notes.some((q) => q.string === s && q.start > before.start - near && q.start < n.start + near);
}

/** Vibrato: a wave along the string from x0 to x1. */
export function drawVibrato(ctx: CanvasRenderingContext2D, x0: number, x1: number, y: number, look: MarkLook): void {
  const amp = Math.max(1.6, look.lineGap * 0.1);
  const step = Math.max(5, look.lineGap * 0.3);
  const n = Math.floor((x1 - x0) / step);
  if (n < 2) return;
  ctx.save();
  ctx.fillStyle = look.paper;
  ctx.fillRect(x0, y - 1.5, n * step, 3);
  ctx.strokeStyle = look.ink;
  ctx.lineWidth = Math.max(1.5, look.size * 0.085);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x0, y);
  for (let i = 0; i < n; i++) ctx.quadraticCurveTo(x0 + (i + 0.5) * step, y + (i % 2 ? 2 : -2) * amp, x0 + (i + 1) * step, y);
  ctx.stroke();
  ctx.restore();
}
