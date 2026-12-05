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
import { tempoFromLines, type PageTempo } from '../score/pageTempo';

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

/** The size the top of the page is read at: the top share of the page, OCR_WIDTH wide (never above 2x). */
export function ocrCropSize(w: number, h: number): { srcH: number; scale: number; outW: number; outH: number } {
  const srcH = Math.max(1, Math.round(h * OCR_TOP_SHARE));
  const scale = Math.min(2, OCR_WIDTH / Math.max(1, w));
  return { srcH, scale, outW: Math.max(1, Math.round(w * scale)), outH: Math.max(1, Math.round(srcH * scale)) };
}

function topOfPage(g: Gray): HTMLCanvasElement {
  const { srcH, outW, outH } = ocrCropSize(g.w, g.h);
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

/** The OCR text as lines, top to bottom (blank lines dropped). */
export function ocrLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

/** Sparse-text OCR lines, without those starting with "=" (bits of staff, not a metronome mark). */
export function sparseLines(text: string): string[] {
  return ocrLines(text).filter((l) => !l.startsWith('='));
}

/**
 * The tempo printed at the top of this page picture, or null (none found, or OCR couldn't run).
 * Never throws: a missing tempo is set by hand as before.
 */
export async function tempoFromImage(g: Gray): Promise<PageTempo | null> {
  if (typeof document === 'undefined' || g.w < 50 || g.h < 50) return null;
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
    const top = topOfPage(g);
    const { data } = await worker.recognize(top);
    let found = tempoFromLines(ocrLines(data.text ?? ''), { ocr: true });
    if (!found) {
      // again as sparse text: on noisy scans and photos the tempo words, a few words floating above
      // the staff, are often only found this way. It also reads bits of staff as "= 55": a printed
      // mark has its note before the "=", so a line starting with "=" is left out
      await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT });
      const sparse = await worker.recognize(top);
      found = tempoFromLines(sparseLines(sparse.data.text ?? ''), { ocr: true });
    }
    // the note before "=" comes out as a letter ("J=105"): show only what was really read
    return found && !found.guess ? { ...found, text: found.text.replace(/^.*?=\s*/, '= ') } : found;
  } catch {
    return null;
  } finally {
    void worker?.terminate().catch(() => undefined);
  }
}
