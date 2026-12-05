/**
 * Video thumbnails (the Studio's "Thumbnail" export): one piano-roll frame as the background, the
 * song's title on top in a title page style (src/lib/render/titleCard), an optional picture on one
 * side and an optional name along the bottom.
 *
 * Pure apart from canvases: the piano-roll frame is drawn by the caller (PianoRollRenderer) and
 * passed in, so this works the same in the dialog's preview and for the saved file.
 */
import type { Note } from '../music/types';
import { makeCanvas, type AnyCanvas, type Ctx2D } from './color';
import { drawCover, type CardImages } from './titleCard/background';
import { TitleCardCache, drawTitleCard } from './titleCard/draw';
import { familyCss, nearestWeight, resolveLook, type ResolvedLook, type StudioLookHint } from './titleCard/presets';
import type { Rect } from './titleCard/layout';
import type { TitleLook, TitleText } from './titleCard/types';

/** YouTube's recommended thumbnail size. */
export const THUMB_W = 1280;
export const THUMB_H = 720;
/** YouTube takes thumbnails up to 2 MB. */
export const MAX_THUMB_BYTES = 2 * 1024 * 1024;

/** Where the title sits: in the middle of the notes, or near the top. */
export type ThumbPlace = 'center' | 'top';
/** The user's own picture on one side (e.g. album art or a character), or none. */
export type ThumbPicture = 'none' | 'left' | 'right';

export interface ThumbOptions {
  place: ThumbPlace;
  picture: ThumbPicture;
  /** title size compared with the style's own (0.6..1.8) */
  size: number;
  /** darkening behind the text, 0..0.8 */
  dim: number;
  /** stars over the notes (the style's sparkle field) */
  sparkles: boolean;
  /** a colored glow around the title (e.g. the note color), strength 0..1; null = none */
  glow?: { color: string; strength: number } | null;
}

export const MIN_SIZE = 0.6;
export const MAX_SIZE = 1.8;
/** the picture covers this share of the width; its inner edge fades into the notes */
export const PICTURE_SHARE = 0.42;
const PICTURE_FADE = 0.12;

/** The title page look used for a thumbnail: the notes are its background, nothing animates. */
export function thumbnailLook(look: TitleLook, sparkles: boolean, hint: StudioLookHint = {}): ResolvedLook {
  const r = resolveLook({ ...look, bg: 'video', dim: 0, streaks: false, zoom: false, shine: false }, hint);
  // a thumbnail is seen small: thin titles (Modern) are drawn bold
  const t = r.lines.title;
  const title = { ...t, weight: nearestWeight(t.font, Math.max(t.weight, 700)) };
  return { ...r, lines: { ...r.lines, title }, stars: sparkles, sparkles: false };
}

/**
 * The moment whose frame shows the most: many notes on the screen and a chord landing on the keys
 * (so the keys light up). `span` is how many seconds of notes fit above the keys.
 * Returns 0 for a song without notes.
 */
export function busiestMoment(notes: readonly Pick<Note, 'start' | 'dur'>[], span: number, duration = Infinity): number {
  if (!notes.length || !(span > 0)) return 0;
  const starts = notes.map((n) => n.start).sort((a, b) => a - b);
  const STRUCK = 0.06;
  let best = starts[0];
  let bestScore = -1;
  let hi = 0;
  let struck = 0;
  for (let lo = 0; lo < starts.length; lo++) {
    const t = starts[lo];
    if (lo > 0 && t === starts[lo - 1]) continue;
    if (t > duration) break;
    while (hi < starts.length && starts[hi] < t + span) hi++;
    struck = Math.max(struck, lo);
    while (struck < starts.length && starts[struck] < t + STRUCK) struck++;
    // notes on screen, plus the chord being played now counts extra (lit keys, hit effects)
    const score = hi - lo + 3 * (struck - lo);
    if (score > bestScore) {
      bestScore = score;
      best = t;
    }
  }
  // a hair after the onset, so the notes are touching the keys
  return best + 0.02;
}

/** The box the title is laid out in. `hitY` is where the notes meet the keys. */
export function textRegion(W: number, H: number, o: Pick<ThumbOptions, 'place' | 'picture'>, hitY: number): Rect {
  const x0 = o.picture === 'left' ? Math.round(W * (PICTURE_SHARE - PICTURE_FADE / 2)) : 0;
  const x1 = o.picture === 'right' ? Math.round(W * (1 - PICTURE_SHARE + PICTURE_FADE / 2)) : W;
  const bottom = Math.max(H * 0.5, Math.min(H, hitY));
  const y1 = o.place === 'top' ? Math.round(bottom * 0.56) : Math.round(bottom);
  return { x0, y0: 0, x1, y1 };
}

export interface ThumbLayers {
  /** the piano-roll frame, W×H */
  roll: CanvasImageSource;
  /** the user's picture (any size; it is cropped to fit) */
  picture?: CanvasImageSource | null;
  /** the user's image inside the letters (title page "Picture" fill) */
  fillImage?: CanvasImageSource | null;
}

/** Reused canvases and the title layout cache (one per preview / export). */
export class ThumbnailCache {
  readonly title = new TitleCardCache();
  private region: { c: AnyCanvas; ctx: Ctx2D } | null = null;
  private crop: { c: AnyCanvas; ctx: Ctx2D } | null = null;
  private pic: { c: AnyCanvas; ctx: Ctx2D } | null = null;
  private text: { c: AnyCanvas; ctx: Ctx2D } | null = null;

  private get(slot: 'region' | 'crop' | 'pic' | 'text', w: number, h: number): { c: AnyCanvas; ctx: Ctx2D } {
    let s = this[slot];
    if (!s) {
      const c = makeCanvas(w, h);
      s = { c, ctx: c.getContext('2d') as Ctx2D };
      this[slot] = s;
    }
    if (s.c.width !== w) s.c.width = w;
    if (s.c.height !== h) s.c.height = h;
    s.ctx.setTransform(1, 0, 0, 1, 0, 0);
    s.ctx.globalAlpha = 1;
    s.ctx.globalCompositeOperation = 'source-over';
    s.ctx.clearRect(0, 0, w, h);
    return s;
  }
  regionCanvas(w: number, h: number) {
    return this.get('region', w, h);
  }
  cropCanvas(w: number, h: number) {
    return this.get('crop', w, h);
  }
  pictureCanvas(w: number, h: number) {
    return this.get('pic', w, h);
  }
  textCanvas(w: number, h: number) {
    return this.get('text', w, h);
  }
  dispose(): void {
    this.title.dispose();
    for (const s of [this.region, this.crop, this.pic, this.text]) {
      if (s) {
        s.c.width = 1;
        s.c.height = 1;
      }
    }
    this.region = this.crop = this.pic = this.text = null;
  }
}

/** The user's picture on one side, its inner edge fading into the notes. */
function drawPicture(ctx: Ctx2D, W: number, H: number, src: CanvasImageSource, side: 'left' | 'right', cache: ThumbnailCache): void {
  const pw = Math.round(W * PICTURE_SHARE);
  const { c, ctx: pc } = cache.pictureCanvas(pw, H);
  drawCover(pc, src, 0, 0, pw, H);
  pc.globalCompositeOperation = 'destination-out';
  const fade = W * PICTURE_FADE;
  const g = side === 'left' ? pc.createLinearGradient(pw - fade, 0, pw, 0) : pc.createLinearGradient(fade, 0, 0, 0);
  g.addColorStop(0, 'rgba(0,0,0,0)');
  g.addColorStop(1, 'rgba(0,0,0,1)');
  pc.fillStyle = g;
  if (side === 'left') pc.fillRect(pw - fade, 0, fade, H);
  else pc.fillRect(0, 0, fade, H);
  pc.globalCompositeOperation = 'source-over';
  ctx.drawImage(c as CanvasImageSource, side === 'left' ? 0 : W - pw, 0);
}

/** Soft darkening behind the text (no hard edges). */
function drawShade(ctx: Ctx2D, H: number, r: Rect, place: ThumbPlace, dim: number): void {
  if (dim <= 0) return;
  ctx.save();
  if (place === 'top') {
    const g = ctx.createLinearGradient(0, 0, 0, r.y1 * 1.25);
    g.addColorStop(0, `rgba(0,0,0,${dim})`);
    g.addColorStop(0.7, `rgba(0,0,0,${dim * 0.75})`);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(r.x0, 0, r.x1 - r.x0, Math.min(H, r.y1 * 1.25));
  } else {
    const cx = (r.x0 + r.x1) / 2;
    const cy = (r.y0 + r.y1) / 2;
    const rx = (r.x1 - r.x0) * 0.62;
    const ry = (r.y1 - r.y0) * 0.5;
    ctx.translate(cx, cy);
    ctx.scale(1, ry / rx);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
    g.addColorStop(0, `rgba(0,0,0,${dim})`);
    g.addColorStop(0.55, `rgba(0,0,0,${dim * 0.7})`);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(-rx, -rx, rx * 2, rx * 2);
  }
  ctx.restore();
}

/** A name in wide-spaced capitals along the bottom of the notes (e.g. the channel name). */
function drawName(ctx: Ctx2D, H: number, name: string, look: ResolvedLook, hitY: number, r: Rect): void {
  const s = name.trim().toUpperCase();
  if (!s) return;
  const spec = look.lines.credit;
  const weight = nearestWeight(spec.font, 600);
  let px = Math.round(H * 0.026);
  const track = 0.6;
  const font = (p: number) => `${weight} ${p}px ${familyCss(spec.font)}`;
  const chars = [...s];
  const widthAt = (p: number) => {
    ctx.font = font(p);
    return chars.reduce((w, ch) => w + ctx.measureText(ch).width + p * track, -p * track);
  };
  const maxW = (r.x1 - r.x0) * 0.8;
  let w = widthAt(px);
  if (w > maxW) {
    px = Math.max(8, Math.floor((px * maxW) / w));
    w = widthAt(px);
  }
  const y = Math.min(hitY - px * 1.6, H - px * 1.6);
  ctx.save();
  ctx.font = font(px);
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = 'rgba(255,255,255,0.82)';
  ctx.shadowColor = 'rgba(0,0,0,0.85)';
  ctx.shadowBlur = px * 0.6;
  let x = (r.x0 + r.x1) / 2 - w / 2;
  for (const ch of chars) {
    ctx.fillText(ch, x, y);
    x += ctx.measureText(ch).width + px * track;
  }
  ctx.restore();
}

/**
 * A soft colored glow around the letters in `src` (transparent outside them): only the shadow of
 * the letters is drawn (the letters themselves are moved off the canvas), lightening what is below.
 */
function drawGlow(ctx: Ctx2D, src: CanvasImageSource, x: number, y: number, H: number, glow: { color: string; strength: number }): void {
  const s = Math.max(0, Math.min(1, glow.strength));
  const away = 100000;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.shadowColor = glow.color;
  ctx.shadowOffsetX = away;
  // a wide halo and a tighter, brighter one
  for (const [blur, alpha] of [
    [0.06, 0.55],
    [0.022, 0.9],
  ] as const) {
    ctx.shadowBlur = blur * H * (0.6 + 0.6 * s);
    ctx.globalAlpha = alpha * s;
    ctx.drawImage(src, x - away, y);
  }
  ctx.restore();
}

/**
 * Draws a thumbnail: the roll frame, the picture, soft shade, the title (in the text box) and the
 * name. `hitY` is where the notes meet the keys in the roll frame.
 */
export function drawThumbnail(
  ctx: Ctx2D,
  W: number,
  H: number,
  layers: ThumbLayers,
  look: ResolvedLook,
  text: TitleText,
  name: string,
  o: ThumbOptions,
  hitY: number,
  cache: ThumbnailCache,
): void {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.drawImage(layers.roll, 0, 0, W, H);
  if (o.picture !== 'none' && layers.picture) drawPicture(ctx, W, H, layers.picture, o.picture, cache);
  const r = textRegion(W, H, o, hitY);
  drawShade(ctx, H, r, o.place, Math.max(0, Math.min(0.8, o.dim)));

  const rw = Math.max(2, r.x1 - r.x0);
  const rh = Math.max(2, r.y1 - r.y0);
  if (Object.values(text).some((v) => v && v.trim())) {
    // the title page draws its own background: give it this part of the frame (already shaded)
    const crop = cache.cropCanvas(rw, rh);
    crop.ctx.drawImage(ctx.canvas as CanvasImageSource, r.x0, r.y0, rw, rh, 0, 0, rw, rh);
    const region = cache.regionCanvas(rw, rh);
    const images: CardImages = { backdrop: crop.c as CanvasImageSource, fillImage: layers.fillImage ?? null };
    const size = Math.max(MIN_SIZE, Math.min(MAX_SIZE, o.size));
    // the layout's sizes follow the box (titleCard/layout.ts base unit): keep them relative to the whole frame
    const k = Math.min(H, 0.8 * W) / Math.min(rh, 0.8 * rw);
    const layout = { sizeMul: { title: size * k, subtitle: k, composer: k, credit: k, small: k } };
    drawTitleCard(region.ctx, rw, rh, look, text, images, 3, cache.title, { duration: 4, reveal: true, layout });
    ctx.drawImage(region.c as CanvasImageSource, r.x0, r.y0);
    const glow = o.glow && o.glow.strength > 0 ? o.glow : null;
    if (glow) {
      // the letters alone, then their colored blur under a crisp copy
      const tl = cache.textCanvas(rw, rh);
      drawTitleCard(tl.ctx, rw, rh, look, text, images, 3, cache.title, { duration: 4, reveal: true, transparent: true, layout });
      drawGlow(ctx, tl.c as CanvasImageSource, r.x0, r.y0, H, glow);
      ctx.drawImage(tl.c as CanvasImageSource, r.x0, r.y0);
    }
  }
  drawName(ctx, H, name, look, hitY, r);
  ctx.restore();
}
