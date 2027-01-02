/**
 * The tempo printed on a photo, a screenshot or a scanned PDF page, which have no text layer
 * (typeset PDFs: pageTempo.ts reads their text instead). The top of the page (title, tempo mark,
 * composer) is read with Tesseract OCR (tesseract.js, Apache-2.0) and the same rules as the text
 * layer: a metronome mark like "♩ = 105" first, else tempo words like "Andante" (a guess). If
 * nothing is found it is read again as sparse text (better on noisy scans and photos).
 *
 * Measured on 32 public-domain piano pages (Mutopia Project), each as a typeset PDF, a scanned PDF, a
 * scan, a phone photo and a screenshot: 159 of 160 right (the printed tempo found, or none where none
 * is printed; one photo's "Allegro moderato" read as "All moderato", so Moderato's guess), none made up.
 *
 * The note before "=" is a music symbol OCR can't read, so the number counts the meter's beat
 * (unit null), as for typeset PDFs whose note is a music-font glyph.
 *
 * Everything is served from this site (scripts/ocr-assets.ts puts the files under /ocr/, about 7 MB,
 * loaded only when a picture is read); nothing is uploaded.
 */
import type { Gray } from './image';
import { tempoSpots } from './homr/tempoSpots';
import type { TempoSpot } from './homr/protocol';
import { readSpotsWith } from './spotOcr';
import { tempoFromPageText, textPieces, type PageTempo, type PageTextItem } from '../score/pageTempo';

/** Part of the page height, from the top, that is read (as for the text layer). */
export const OCR_TOP_SHARE = 0.4;
/** The top part is scaled to about this width: tempo marks are small, OCR wants letters ~30 px tall. */
const OCR_WIDTH = 2000;
export const OCR_BASE = '/ocr';

/** WebAssembly SIMD (every current browser; iPhone Safari 16.4+): the faster OCR build. */
function wasmSimd(): boolean {
  try {
    const bytes = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]);
    return WebAssembly.validate(bytes);
  } catch {
    return false;
  }
}

/**
 * The size the top of the page is read at: from the top down to `srcH` (the first staff, else the top
 * share of the page), OCR_WIDTH wide. A small picture is enlarged up to 4x: in a 500 px screenshot a
 * tempo mark is about 7 px tall.
 */
export function ocrCropSize(w: number, h: number, srcH = Math.round(h * OCR_TOP_SHARE)): { srcH: number; scale: number; outW: number; outH: number } {
  srcH = Math.max(1, Math.min(h, srcH));
  const scale = Math.min(4, OCR_WIDTH / Math.max(1, w));
  return { srcH, scale, outW: Math.max(1, Math.round(w * scale)), outH: Math.max(1, Math.round(srcH * scale)) };
}

/**
 * The top of the first staff (its top line's row), or null when no staff is found in the top share of
 * the page (a tilted scan or photo: its lines don't fill a row). Above it are the title, the composer and
 * the tempo mark: reading only that part keeps staff lines and notes from drowning out a small mark.
 * A staff: five long dark lines, evenly spaced.
 */
export function firstStaffTop(g: Gray): number | null {
  return firstStaff(g)?.top ?? null;
}

/** That staff: its top line's row, and the distance between its lines. */
function firstStaff(g: Gray): { top: number; unit: number } | null {
  const maxY = Math.round(g.h * OCR_TOP_SHARE);
  const lines: { y0: number; y1: number }[] = [];
  for (let y = 0; y < maxY; y++) {
    let dark = 0;
    for (let x = 0, i = y * g.w; x < g.w; x++, i++) if (g.d[i] < 192) dark++; // gray too: thin lines in a small picture
    if (dark < g.w * 0.45) continue;
    const last = lines[lines.length - 1];
    if (last && y - last.y1 <= 1) last.y1 = y;
    else lines.push({ y0: y, y1: y });
  }
  const mid = (l: { y0: number; y1: number }) => (l.y0 + l.y1) / 2;
  for (let i = 0; i + 4 < lines.length; i++) {
    const gaps = [1, 2, 3, 4].map((k) => mid(lines[i + k]) - mid(lines[i + k - 1]));
    const avg = gaps.reduce((a, b) => a + b, 0) / 4;
    if (avg >= 3 && avg <= g.w * 0.04 && gaps.every((d) => Math.abs(d - avg) <= Math.max(1.5, avg * 0.25))) return { top: lines[i].y0, unit: avg };
  }
  return null;
}

function topOfPage(g: Gray): HTMLCanvasElement {
  const staff = firstStaffTop(g);
  const { srcH, outW, outH } = ocrCropSize(g.w, g.h, staff !== null && staff > g.h * 0.03 ? staff : undefined);
  const src = document.createElement('canvas');
  src.width = g.w;
  src.height = srcH;
  const img = new ImageData(g.w, srcH);
  for (let i = 0, n = g.w * srcH; i < n; i++) {
    const v = g.d[i];
    img.data[i * 4] = v;
    img.data[i * 4 + 1] = v;
    img.data[i * 4 + 2] = v;
    img.data[i * 4 + 3] = 255;
  }
  src.getContext('2d')!.putImageData(img, 0, 0);
  const out = document.createElement('canvas');
  out.width = outW;
  out.height = outH;
  const ctx = out.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, 0, 0, outW, outH);
  return out;
}

/**
 * The first metronome mark of the page: of the spots over the first staff that look like one, the leftmost. Where no
 * staff is found (a tilted photo), of the highest ones in the top share of the page, for staffs of the usual size.
 */
export function firstSpot(g: Gray): TempoSpot | null {
  const staff = firstStaff(g);
  const { top, unit } = staff ?? { top: Math.round(g.h * OCR_TOP_SHARE), unit: g.w / 120 };
  const spots = tempoSpots({ w: g.w, h: g.h, c: 1, d: g.d }, [{ top, bottom: top, left: 0, right: g.w - 1, unit, bars: [], first: 0, count: 1 }], staff ? undefined : Infinity);
  const highest = Math.min(...spots.map((s) => s.y));
  return spots.find((s) => staff || s.y - highest <= 7 * unit) ?? null;
}

type Tesseract = typeof import('tesseract.js');

/** Starts the OCR for `use` and ends it again; null when it can't run here. Never throws. */
export async function withOcr<T>(use: (worker: import('tesseract.js').Worker, lib: Pick<Tesseract, 'PSM'>) => Promise<T>): Promise<T | null> {
  let worker: import('tesseract.js').Worker | null = null;
  try {
    const { createWorker, OEM, PSM } = await import('tesseract.js');
    worker = await createWorker('eng', OEM.LSTM_ONLY, {
      workerPath: `${OCR_BASE}/worker.min.js`,
      corePath: `${OCR_BASE}/${wasmSimd() ? 'tesseract-core-simd-lstm.wasm.js' : 'tesseract-core-lstm.wasm.js'}`,
      langPath: OCR_BASE,
      workerBlobURL: false,
      cacheMethod: 'none',
      gzip: true,
    });
    return await use(worker, { PSM });
  } catch {
    return null;
  } finally {
    void worker?.terminate().catch(() => undefined);
  }
}

/** The words the OCR read, with their places, as the text of a PDF page (`y`: their line's bottom, up from the bottom of a picture `h` tall). */
export function ocrItems(blocks: import('tesseract.js').Block[] | null | undefined, h: number): PageTextItem[] {
  const lines = (blocks ?? []).flatMap((b) => b.paragraphs.flatMap((p) => p.lines));
  // (a word's own bottom is no baseline: an "=" ends above it, a "(" below)
  return lines.flatMap((l) => l.words.filter((w) => w.text.trim()).map((w) => ({ str: w.text, x: w.bbox.x0, y: h - l.bbox.y1, h: w.bbox.y1 - w.bbox.y0, w: w.bbox.x1 - w.bbox.x0 })));
}

/** Sparse-text OCR items, without the pieces starting with "=" (bits of staff, not a metronome mark). */
export function sparseItems(items: PageTextItem[]): PageTextItem[] {
  const bad = textPieces(items).filter((p) => p.text.startsWith('='));
  return items.filter((it) => !bad.some((p) => it.y === p.y && it.x >= p.x && it.x < p.x + 12 * p.h));
}

/**
 * The tempo printed at the top of this page picture, or null (none found, or OCR couldn't run).
 * Never throws: a missing tempo is set by hand as before.
 */
export async function tempoFromImage(g: Gray): Promise<PageTempo | null> {
  if (typeof document === 'undefined' || g.w < 50 || g.h < 50) return null;
  return withOcr(async (worker, { PSM }) => {
    // a metronome mark over the first staff, the way the later ones are found (tempoMarks.ts): the leftmost
    const spot = firstSpot(g);
    if (spot) {
      const [bpm] = await readSpotsWith(worker, PSM, [spot]);
      if (bpm) return { bpm, unit: null, text: `= ${bpm}`, guess: false };
      await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_BLOCK, tessedit_char_whitelist: '' });
    }
    const top = topOfPage(g);
    const read = async (sparse: boolean) => {
      const { data } = await worker.recognize(top, {}, { text: true, blocks: true });
      const items = ocrItems(data.blocks, top.height);
      const list = sparse ? sparseItems(items) : items;
      // (only the top of the page is in the picture)
      return tempoFromPageText(list, top.height, { ocr: true, share: 1 });
    };
    let found = await read(false);
    if (!found) {
      // again as sparse text: on noisy scans and photos the tempo words, a few words floating above
      // the staff, are often only found this way. It also reads bits of staff as "= 55": a printed
      // mark has its note before the "=", so a piece starting with "=" is left out
      await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT });
      found = await read(true);
    }
    // the note before "=" comes out as a letter ("J=105"): show only what was really read
    return found && !found.guess ? { ...found, text: found.text.replace(/^.*?=\s*/, '= ') } : found;
  });
}
