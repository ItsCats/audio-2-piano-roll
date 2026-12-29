/**
 * The neck's measurements and the camera's path along it, as plain numbers (no 3D code): the "Midnight neck"
 * look (neckView.ts) draws them, the tests check them. Lengths are centimetres on a 64.8 cm scale; x runs
 * from the nut toward the body, z from the middle of the neck toward the low strings.
 */
import type { GuitarNote } from '../../guitar/types';

export const SCALE = 64.8;
export const FRETS = 24;

/** The fret wire's distance from the nut. */
export const fretX = (fret: number): number => SCALE * (1 - 2 ** (-fret / 12));

/** Where a finger goes for a fret: behind the wire (0, an open string: just behind the nut). Between frets for a slide. */
export function noteX(fret: number): number {
  if (fret <= 0) return -0.7;
  if (fret < 1) return -0.7 + fret * (noteX(1) + 0.7);
  return fretX(fret) - 0.38 * (fretX(fret) - fretX(fret - 1));
}

const spacing = (strings: number) => (strings <= 5 ? 0.92 : strings === 6 ? 0.72 : 0.7);

/** Half the neck's width at x. */
export const halfWidth = (x: number, strings = 6): number => ((strings - 1) * spacing(strings)) / 2 + 0.4 + (Math.max(0, x) / fretX(22)) * 0.65;

/** A string's place across the neck (string 1, the highest, on the far side). */
export const stringZ = (string: number, x: number, strings = 6): number => (strings <= 1 ? 0 : ((2 * (string - 1)) / (strings - 1) - 1) * (halfWidth(x, strings) - 0.42));

const smooth = (u: number) => {
  const v = Math.max(0, Math.min(1, u));
  return v * v * (3 - 2 * v);
};

/** How far a note is bent at time t (semitones): up over 0.18 s, back down at its release. */
export function bendAt(n: Pick<GuitarNote, 'start' | 'bend'>, t: number): number {
  if (!n.bend) return 0;
  const u = t - n.start;
  return n.bend.amount * (smooth((u - n.bend.at + 0.06) / 0.18) - (n.bend.release !== undefined ? smooth((u - n.bend.release) / 0.18) : 0));
}

/** One view of the neck: the point looked at, and how much of the neck is played around then (cm). */
export interface NeckAim {
  x: number;
  spread: number;
}

const STEP = 0.1;

/**
 * The camera's path for a part: every 0.1 s, the middle of what is played now and in the next seconds (soon
 * counts more), then smoothed forwards and backwards, so the camera starts moving before the hand does and
 * never jumps. It depends on the song time only: seeking, pausing and an export show the same picture.
 */
export class NeckPath {
  private readonly xs: Float32Array;
  private readonly spreads: Float32Array;

  constructor(notes: readonly Pick<GuitarNote, 'start' | 'dur' | 'fret'>[], duration: number, capo = 0) {
    const n = Math.max(1, Math.ceil(Math.max(0, duration) / STEP) + 2);
    this.xs = new Float32Array(n);
    this.spreads = new Float32Array(n);
    // open strings don't move the hand
    const fretted = notes.filter((m) => m.fret > 0).sort((a, b) => a.start - b.start);
    const home = noteX(capo + 5);
    let from = 0;
    let last = fretted.length ? noteX(capo + fretted[0].fret) : home;
    for (let i = 0; i < n; i++) {
      const t = i * STEP;
      while (from < fretted.length && fretted[from].start < t - 0.4) from++;
      let sum = 0;
      let weight = 0;
      let lo = Infinity;
      let hi = -Infinity;
      for (let k = from; k < fretted.length && fretted[k].start < t + 2.2; k++) {
        const x = noteX(capo + fretted[k].fret);
        const w = 1 / (1 + 1.6 * Math.max(0, fretted[k].start - t));
        sum += x * w;
        weight += w;
        if (fretted[k].start < t + 1.2) {
          lo = Math.min(lo, x);
          hi = Math.max(hi, x);
        }
      }
      if (weight) last = sum / weight;
      this.xs[i] = last;
      this.spreads[i] = hi > lo ? hi - lo : 0;
    }
    for (const a of [this.xs, this.spreads]) {
      const k = 1 - Math.exp(-STEP / 0.45);
      for (let i = 1; i < n; i++) a[i] = a[i - 1] + (a[i] - a[i - 1]) * k;
      for (let i = n - 2; i >= 0; i--) a[i] = a[i + 1] + (a[i] - a[i + 1]) * k;
    }
  }

  at(t: number): NeckAim {
    const p = Math.max(0, Math.min(this.xs.length - 1, t / STEP));
    const i = Math.min(this.xs.length - 2, Math.floor(p));
    if (i < 0) return { x: this.xs[0], spread: this.spreads[0] };
    const f = p - i;
    return { x: this.xs[i] + (this.xs[i + 1] - this.xs[i]) * f, spread: this.spreads[i] + (this.spreads[i + 1] - this.spreads[i]) * f };
  }
}

export interface NeckLayout {
  /** the slim tab on top */
  tab: { x: number; y: number; w: number; h: number };
  lineGap: number;
  hitX: number;
  pps: number;
  /** how far the neck runs downhill (radians) */
  tilt: number;
  /** camera distance (cm) */
  dist: number;
  /** where the hand sits on the stage (0..1) */
  cx: number;
  cy: number;
}

/** Where everything goes for a stage size: a tall stage gets a steep neck, a wide one an almost level one. */
export function neckLayout(w: number, h: number, strings: number, zoom = 1): NeckLayout {
  const mix = (a: number, b: number, k: number) => a + (b - a) * k;
  const wide = Math.max(0, Math.min(1, (w / Math.max(1, h) - 0.62) / 1.2));
  const lineGap = Math.max(12.5, Math.min(30, (h * mix(0.24, 0.22, wide)) / Math.max(1, strings - 1)));
  const tabW = Math.min(w - 16, mix(w - 16, Math.max(560, w * 0.72), wide));
  const tab = { x: (w - tabW) / 2, y: h < 330 ? 16 : 26, w: tabW, h: lineGap * (strings - 1) };
  // the part of the stage under the tab, where the neck is seen
  const top = (tab.y + tab.h) / Math.max(1, h);
  return {
    tab,
    lineGap,
    hitX: tab.x + 26 + (tabW - 26) * mix(0.2, 0.24, wide),
    pps: Math.max(105, Math.min(170, tabW / 6)) * zoom,
    tilt: (mix(51, 17, wide) * Math.PI) / 180,
    // (a very wide, low stage, a phone on its side, comes closer: at most about 15 frets in view)
    dist: Math.min(mix(50, 40, wide), 46 / (0.536 * (w / Math.max(1, h)))),
    cx: mix(0.5, 0.52, wide),
    cy: top + (1 - top) * mix(0.55, 0.52, wide),
  };
}
