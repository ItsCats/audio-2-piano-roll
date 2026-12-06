import { describe, expect, it } from 'vitest';
import { busiestMoment, textRegion, thumbnailLook, PICTURE_SHARE } from '../../src/lib/render/thumbnail';
import { DEFAULT_THUMBNAIL, sanitizeThumbnail } from '../../src/state/thumbnailStore';
import { DEFAULT_LOOK } from '../../src/lib/render/titleCard/types';

const n = (start: number, dur = 0.3) => ({ start, dur });

describe('thumbnail: busiest moment', () => {
  it('picks the start of the busiest stretch, a hair after a chord lands', () => {
    // sparse notes, then a dense run from 10 s
    const notes = [n(0), n(2), n(4), ...Array.from({ length: 30 }, (_, i) => n(10 + i * 0.1)), n(20)];
    const t = busiestMoment(notes, 3);
    expect(t).toBeGreaterThanOrEqual(10);
    expect(t).toBeLessThan(10.1);
  });
  it('counts a chord being played as extra', () => {
    // a 6-note chord at 5 s vs the same number of single notes spread over 1 s at 1 s
    const notes = [...Array.from({ length: 6 }, (_, i) => n(1 + i * 0.2)), ...Array.from({ length: 6 }, () => n(5))];
    expect(busiestMoment(notes, 0.5)).toBeCloseTo(5.02, 5);
  });
  it('has a safe answer for no notes and stays inside the song', () => {
    expect(busiestMoment([], 3)).toBe(0);
    expect(busiestMoment([n(1)], 0)).toBe(0);
    const t = busiestMoment([n(1), n(50), n(50.1), n(50.2)], 3, 10);
    expect(t).toBeLessThan(10);
  });
});

describe('thumbnail: text box', () => {
  const W = 1280;
  const H = 720;
  it('fills the space above the keys in the middle, the top part for "Top"', () => {
    expect(textRegion(W, H, { place: 'center', picture: 'none' }, 600)).toEqual({ x0: 0, y0: 0, x1: W, y1: 600 });
    const top = textRegion(W, H, { place: 'top', picture: 'none' }, 600);
    expect(top.y1).toBeLessThan(400);
    expect(top.y1).toBeGreaterThan(250);
  });
  it('moves beside a picture', () => {
    const left = textRegion(W, H, { place: 'center', picture: 'left' }, 600);
    expect(left.x0).toBeGreaterThan(W * (PICTURE_SHARE - 0.1));
    expect(left.x1).toBe(W);
    const right = textRegion(W, H, { place: 'center', picture: 'right' }, 600);
    expect(right.x0).toBe(0);
    expect(right.x1).toBeLessThan(W * (1 - PICTURE_SHARE + 0.1));
  });
  it('never gets too short when the keyboard is tall', () => {
    expect(textRegion(W, H, { place: 'center', picture: 'none' }, 100).y1).toBe(H * 0.5);
  });
});

describe('thumbnail: look', () => {
  it('uses the notes as the background and nothing that moves', () => {
    const r = thumbnailLook({ ...DEFAULT_LOOK, preset: 'gala', streaks: true, zoom: true, shine: true }, false);
    expect(r.bg.kind).toBe('video');
    expect(r.streaks).toBe(false);
    expect(r.zoom).toBe(false);
    expect(r.shine).toBe(false);
    expect(r.stars).toBe(false);
    expect(thumbnailLook(DEFAULT_LOOK, true).stars).toBe(true);
  });
});

describe('thumbnail settings', () => {
  it('falls back to the defaults for missing or broken values', () => {
    expect(sanitizeThumbnail(undefined)).toEqual(DEFAULT_THUMBNAIL);
    expect(sanitizeThumbnail({ place: 'side', picture: 7, size: 99, dim: -1, sparkles: 'yes', name: 5 })).toEqual({ ...DEFAULT_THUMBNAIL, size: 1.8, dim: 0 });
  });
  it('keeps per-song text and moments, drops bad ones', () => {
    const s = sanitizeThumbnail({ songs: { a: { title: 'X', line2: 'Piano Cover', time: 12.5, at: 3 }, b: { time: -4, at: 1 }, '': { at: 1 } } });
    expect(s.songs).toEqual({ a: { title: 'X', line2: 'Piano Cover', time: 12.5, at: 3 }, b: { at: 1 } });
  });
});

describe('thumbnail: bold titles', () => {
  it('draws a thin title bold', () => {
    for (const preset of ['modern', 'classic', 'gala'] as const) {
      const r = thumbnailLook({ ...DEFAULT_LOOK, preset }, false);
      expect(r.lines.title.weight === 700 || r.lines.title.weight > 700 || r.lines.title.font === 'vibes').toBe(true);
    }
  });
});

describe('thumbnail settings: glow and hands', () => {
  it('keeps good glow and hands settings', () => {
    const s = sanitizeThumbnail({ glow: 'custom', glowColor: '#12ABef', glowStrength: 0.3, hands: false });
    expect(s.glow).toBe('custom');
    expect(s.glowColor).toBe('#12ABef');
    expect(s.glowStrength).toBe(0.3);
    expect(s.hands).toBe(false);
    expect(sanitizeThumbnail({ glow: 'notes' }).glow).toBe('notes');
  });
  it('falls back for broken glow and hands settings', () => {
    const s = sanitizeThumbnail({ glow: 'rainbow', glowColor: 'red', glowStrength: 4, hands: 'yes' });
    expect(s.glow).toBe('off');
    expect(s.glowColor).toBe(DEFAULT_THUMBNAIL.glowColor);
    expect(s.glowStrength).toBe(1);
    expect(s.hands).toBe(false);
    expect(sanitizeThumbnail({}).hands).toBe(true);
    expect(sanitizeThumbnail({ glowStrength: -1 }).glowStrength).toBe(0);
  });
});

describe('thumbnail: Bold style', () => {
  it('uses the bold condensed font for a huge title', () => {
    const r = thumbnailLook({ ...DEFAULT_LOOK, preset: 'bold' }, false);
    expect(r.lines.title.font).toBe('oswald');
    expect(r.lines.title.weight).toBe(700);
    expect(r.bg.kind).toBe('video');
  });
});
