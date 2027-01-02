/**
 * The pages of sheet music as images: PDF pages (pdf.ts) and photos or pictures (loadPhoto), with the page's
 * corners found in a photo (page.ts). The sheet-music reader (homr/) takes them from here; what it writes
 * goes through the normal score import (src/lib/score importMusicXml → songFromScore).
 */
import { grayFromRGBA, resize, type Gray, type Quad } from './image';
import { detectPageQuad } from './page';

export type { Gray, Quad } from './image';
export { detectPageQuad, orderQuad } from './page';

/** A page that can't be opened, in plain words (shown as is; homr/index.ts knows it by its name). */
export class SheetReadError extends Error {
  override name = 'SheetReadError';
}

/** Longest side a photo is decoded at (phone photos are 4000+ px; the page is straightened to 1654 px). */
export const PHOTO_MAX_SIDE = 3000;

/** RGBA pixels → gray (canvas ImageData). */
export function grayFromImageData(img: { data: Uint8ClampedArray; width: number; height: number }): Gray {
  return grayFromRGBA(img.data, img.width, img.height);
}

function drawToGray(src: CanvasImageSource, w: number, h: number, outW: number, outH: number): Gray {
  const canvas: OffscreenCanvas | HTMLCanvasElement =
    typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(outW, outH) : Object.assign(document.createElement('canvas'), { width: outW, height: outH });
  const ctx = canvas.getContext('2d', { willReadFrequently: true }) as OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D | null;
  if (!ctx) throw new SheetReadError('This browser cannot read images.');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, outW, outH);
  ctx.drawImage(src, 0, 0, w, h, 0, 0, outW, outH);
  const data = ctx.getImageData(0, 0, outW, outH);
  return grayFromImageData(data);
}

export interface LoadedPhoto {
  /** decoded gray image (longest side ≤ PHOTO_MAX_SIDE), the coordinates corners refer to */
  image: Gray;
  /** suggested page corners (null: none found; use the whole image) */
  quad: Quad | null;
}

/** Size to decode a w × h picture at so its longest side is at most maxSide. */
export function fitSize(w: number, h: number, maxSide: number): { w: number; h: number } {
  const s = Math.min(1, maxSide / Math.max(w, h));
  return { w: Math.max(1, Math.round(w * s)), h: Math.max(1, Math.round(h * s)) };
}

/** Upright size of a picture without decoding all its pixels (<img> reads the header; EXIF applied). */
export async function pictureSize(file: Blob): Promise<{ w: number; h: number } | null> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') return null;
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = 'async';
    const ok = await new Promise<boolean>((res) => {
      img.onload = () => res(true);
      img.onerror = () => res(false);
      img.src = url;
    });
    return ok && img.naturalWidth > 0 ? { w: img.naturalWidth, h: img.naturalHeight } : null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Width an SVG page is drawn at: the width PDF pages are read at (pdf.ts), crisp at any size. */
const SVG_PAGE_WIDTH = 2000;

/** An SVG picture (sheet music saved from notation sites): by its type, or its text when the type is missing. */
async function isSvg(file: Blob): Promise<boolean> {
  if (file.type === 'image/svg+xml') return true;
  if (file.type && file.type !== 'text/xml' && file.type !== 'application/xml' && file.type !== 'text/plain') return false;
  if (typeof (file as File).name === 'string' && /\.svgz?$/i.test((file as File).name)) return true;
  const head = await file.slice(0, 2048).text().catch(() => '');
  return /<svg[\s>]/i.test(head);
}

/** The size an SVG asks for: its viewBox, else its width and height (any unit, for the shape), else a portrait page. */
export function svgSize(svg: Element): { w: number; h: number } {
  const vb = (svg.getAttribute('viewBox') ?? '').trim().split(/[\s,]+/).map(Number);
  if (vb.length === 4 && vb[2] > 0 && vb[3] > 0) return { w: vb[2], h: vb[3] };
  const w = parseFloat(svg.getAttribute('width') ?? '');
  const h = parseFloat(svg.getAttribute('height') ?? '');
  return w > 0 && h > 0 ? { w, h } : { w: 210, h: 297 };
}

/**
 * Draws an SVG picture as gray, SVG_PAGE_WIDTH wide (never above maxSide). Drawn through an <img>, so
 * nothing in the file runs and nothing it links to is fetched.
 */
async function svgToGray(file: Blob, maxSide: number): Promise<Gray> {
  const fail = () => new SheetReadError('This SVG picture could not be opened. Save the page as a PNG or PDF and try that.');
  if (typeof document === 'undefined' || typeof Image === 'undefined' || typeof DOMParser === 'undefined') throw fail();
  const doc = new DOMParser().parseFromString(await file.text(), 'image/svg+xml');
  const svg = doc.documentElement;
  if (!svg || svg.nodeName.toLowerCase() !== 'svg' || doc.getElementsByTagName('parsererror').length) throw fail();
  const size = svgSize(svg);
  const scale = Math.min(SVG_PAGE_WIDTH / size.w, maxSide / Math.max(size.w, size.h));
  const w = Math.max(1, Math.round(size.w * scale));
  const h = Math.max(1, Math.round(size.h * scale));
  // the picture's own size in pixels: drawn sharp at that size, the same in every browser
  if (!svg.getAttribute('viewBox')) svg.setAttribute('viewBox', `0 0 ${size.w} ${size.h}`);
  svg.setAttribute('width', String(w));
  svg.setAttribute('height', String(h));
  svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
  const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(doc)], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.decoding = 'async';
    const ok = await new Promise<boolean>((res) => {
      img.onload = () => res(true);
      img.onerror = () => res(false);
      img.src = url;
    });
    if (!ok) throw fail();
    return drawToGray(img, w, h, w, h);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Decodes a photo (JPEG / PNG / WebP / HEIC where the browser can, SVG), upright per its EXIF, as gray.
 * Very large photos (48 MP phone pictures are 8000 × 6000) are decoded straight at the reading size, so
 * the full-size picture (~190 MB of pixels) is never held; browsers without createImageBitmap's resize
 * options fall back to a full decode.
 */
export async function loadPhoto(file: Blob, maxSide = PHOTO_MAX_SIDE): Promise<LoadedPhoto> {
  if (await isSvg(file)) {
    const image = await svgToGray(file, maxSide);
    return { image, quad: detectPageQuad(image) };
  }
  const size = await pictureSize(file).catch(() => null);
  let bmp: ImageBitmap | null = null;
  // only very large pictures take the resize path: up to twice the reading size (12 MP phone photos)
  // the full decode is affordable and reads the same as it was measured
  if (size && Math.max(size.w, size.h) > 2 * maxSide) {
    const fit = fitSize(size.w, size.h, maxSide);
    try {
      bmp = await createImageBitmap(file, { imageOrientation: 'from-image', resizeWidth: fit.w, resizeHeight: fit.h, resizeQuality: 'high' });
      // a browser that ignored the resize options or the orientation: decode again the plain way
      if (Math.abs(bmp.width / bmp.height - fit.w / fit.h) > 0.02) {
        bmp.close();
        bmp = null;
      }
    } catch {
      bmp = null;
    }
  }
  if (!bmp) {
    try {
      bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch {
      throw new SheetReadError('This image could not be opened. Please use a JPEG or PNG photo.');
    }
  }
  try {
    const fit = fitSize(bmp.width, bmp.height, maxSide);
    const image = drawToGray(bmp, bmp.width, bmp.height, fit.w, fit.h);
    return { image, quad: detectPageQuad(image) };
  } finally {
    bmp.close();
  }
}

/** A gray image scaled to fit `maxSide` (previews). */
export function shrink(img: Gray, maxSide: number): Gray {
  const s = maxSide / Math.max(img.w, img.h);
  return s >= 1 ? img : resize(img, img.w * s, img.h * s);
}

export { openPdf, pdfPageCount, type PdfDocument } from './pdf';
export { tempoMarks } from './tempoMarks';
